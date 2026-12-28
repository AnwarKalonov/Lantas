"""Local HTTP server for the Pulse app (stdlib only).

Binds to 127.0.0.1. Read endpoints return JSON; POST endpoints require the
``X-Pulse: 1`` header (and a same-origin ``Origin`` when one is sent), so a
random web page cannot drive the API through the user's browser.
"""
from __future__ import annotations

import json
import mimetypes
import os
import posixpath
import shutil
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict, List, Optional
from urllib.parse import parse_qs, unquote, urlparse

from ..core import agent, fixer, lint, verify
from ..core.analysis import SessionAnalysis, list_runs
from ..core.stream import find_run, run_dir_for, runs_dir, send_control
from ..core.util import (VERSION, config_path, ensure_dir, load_config, new_session_id, pid_alive, pulse_home,
                         save_config)

STATIC_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
PACKAGE_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MAX_BODY = 2 * 1024 * 1024
_VERIFYING: Dict[str, Dict[str, Any]] = {}
_VERIFY_LOCK = threading.Lock()
_CHILDREN: List[subprocess.Popen] = []          # keeps Popen objects alive so running children do not warn


def _reap_children() -> None:
    """Collect exit codes of app-spawned runs that have ended (they stay zombies until reaped)."""
    _CHILDREN[:] = [child for child in _CHILDREN if child.poll() is None]


# ----------------------------------------------------------------------------- helpers


class ApiError(Exception):
    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


def _script_is(run_dir: str) -> Optional[str]:
    try:
        with open(os.path.join(run_dir, "session.json"), "r", encoding="utf-8") as handle:
            data = json.load(handle)
        script = data.get("script")
        return script if isinstance(script, str) else None
    except (OSError, ValueError):
        return None


def _lint_payload(analysis: SessionAnalysis, directory: str) -> Dict[str, Any]:
    script = analysis.session.get("script")
    findings: List[Dict[str, Any]] = []
    if script and os.path.isfile(script):
        try:
            findings = [f.to_dict() for f in lint.lint_file(script)]
        except Exception:
            findings = []
    try:
        records = fixer.sync_lint_fixes(directory, script)
    except Exception:
        records = fixer.load_records(directory)
    return {"run": analysis.session_id, "script": script, "findings": findings, "fixes": records}


def _clean_json(value: Any) -> Any:
    """Replace NaN/Infinity with None so the output is strict JSON (browsers reject NaN literals)."""
    if isinstance(value, float):
        return value if value == value and value not in (float("inf"), float("-inf")) else None
    if isinstance(value, dict):
        return {key: _clean_json(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_clean_json(item) for item in value]
    return value


def _dumps(payload: Any) -> str:
    return json.dumps(_clean_json(payload), default=str, allow_nan=False)


def _config_view() -> Dict[str, Any]:
    config = load_config()
    settings = agent.ai_settings()
    return {
        "sensitivity": config.get("sensitivity"),
        "interval": config.get("interval"),
        "tensor_interval": config.get("tensor_interval"),
        "layer_hooks": config.get("layer_hooks"),
        "ai": {"configured": settings["configured"], "model": settings["model"],
               "base_url": settings["base_url"], "source": settings["source"],
               "key_from_config": bool((config.get("ai") or {}).get("api_key"))},
        "home": pulse_home(), "config_path": config_path(),
        "version": VERSION,
    }


def _demo_dir() -> str:
    return os.path.join(pulse_home(), "demos")


def _demo_path(name: str, create: bool = True, refresh: bool = False) -> Optional[str]:
    name = name[:-3] if name.endswith(".py") else name
    source = os.path.join(PACKAGE_DIR, "pulse", "demos", name + ".py")
    if not os.path.isfile(source):
        return None
    target_dir = _demo_dir()
    target = os.path.join(target_dir, name + ".py")
    if create:
        os.makedirs(target_dir, exist_ok=True)
        # refresh=True: a new demo run always starts from the original buggy script, so a fix applied
        # to an earlier run of the demo does not silently turn the next demo run into a healthy one.
        if refresh or not os.path.isfile(target):
            shutil.copyfile(source, target)
    return target


def _package_parent() -> str:
    return PACKAGE_DIR


def _child_env(session_id: str) -> Dict[str, str]:
    env = os.environ.copy()
    env["PULSE_SESSION_ID"] = session_id
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = PACKAGE_DIR + (os.pathsep + existing if existing else "")
    return env


def _spawn_run(script: str, args: List[str], cwd: Optional[str], parent: Optional[str] = None) -> Dict[str, Any]:
    session_id = new_session_id()
    run_dir = run_dir_for(session_id)
    ensure_dir(run_dir)
    env = _child_env(session_id)
    command = [sys.executable, "-m", "pulse", "run", "--quiet", "--no-live", script, *args]
    log_path = os.path.join(run_dir, "output.log")
    log = open(log_path, "wb")
    kwargs: Dict[str, Any] = {"cwd": cwd or None, "env": env, "stdout": log, "stderr": subprocess.STDOUT,
                              "stdin": subprocess.DEVNULL}
    if os.name == "posix":
        kwargs["start_new_session"] = True
    try:
        process = subprocess.Popen(command, **kwargs)
    finally:
        log.close()
    try:
        with open(os.path.join(run_dir, "spawn.json"), "w", encoding="utf-8") as handle:
            json.dump({"id": session_id, "pid": process.pid, "script": script, "args": list(args),
                       "cwd": cwd or None, "parent": parent, "started": time.time()}, handle)
    except OSError:
        pass
    _reap_children()
    _CHILDREN.append(process)
    return {"id": session_id, "pid": process.pid, "script": script}


def _pending_dir(run_id: str) -> Optional[str]:
    """A run directory that exists but has no session.json yet (the child is still starting)."""
    if not run_id or os.path.basename(run_id) != run_id or run_id in (".", ".."):
        return None
    candidate = os.path.join(runs_dir(), run_id)
    if os.path.isdir(candidate) and not os.path.isfile(os.path.join(candidate, "session.json")):
        return candidate
    return None


def _starting_snapshot(directory: str) -> Dict[str, Any]:
    info: Dict[str, Any] = {}
    try:
        with open(os.path.join(directory, "spawn.json"), "r", encoding="utf-8") as handle:
            info = json.load(handle) or {}
    except (OSError, ValueError):
        info = {}
    script = info.get("script")
    return {
        "id": os.path.basename(directory), "status": "starting", "script": script,
        "script_name": os.path.basename(script) if script else os.path.basename(directory),
        "argv": info.get("args") or [], "cwd": info.get("cwd"), "pid": info.get("pid"),
        "parent": info.get("parent"), "started": info.get("started") or time.time(),
        "duration": 0.0, "step": None, "frames": 0, "dropped": 0, "findings": [],
        "cleared_findings": [], "findings_total": 0,
        "severity_counts": {"critical": 0, "warning": 0, "info": 0}, "series": {}, "tensors": [],
        "events": [], "where": [], "timeline": [], "latest": {}, "crash": None, "cost": {},
        "verdict": {"level": "info", "title": "Starting…", "detail": "Pulse is attaching to the new process."},
        "version": VERSION, "sensitivity": None, "interval": None,
    }


def _tail_output(run_dir: str, limit: int = 40000) -> str:
    path = os.path.join(run_dir, "output.log")
    try:
        with open(path, "rb") as handle:
            handle.seek(0, os.SEEK_END)
            size = handle.tell()
            handle.seek(max(0, size - limit))
            return handle.read().decode("utf-8", "replace")
    except OSError:
        return ""


def _verify_thread(before_id: str, after_id: str, timeout: float) -> None:
    try:
        result = verify.wait_and_compare(before_id, after_id, timeout=timeout, poll=0.25, process=None)
        with _VERIFY_LOCK:
            _VERIFYING[before_id] = {"status": "done", "after_id": after_id, "result": result}
    except Exception as exc:
        with _VERIFY_LOCK:
            _VERIFYING[before_id] = {"status": "error", "after_id": after_id, "error": str(exc)}


# ----------------------------------------------------------------------------- handler


class PulseHandler(BaseHTTPRequestHandler):
    server_version = "Pulse/" + VERSION
    protocol_version = "HTTP/1.1"

    # -- low-level writers ---------------------------------------------------

    def log_message(self, fmt: str, *args: Any) -> None:  # noqa: A003
        if getattr(self.server, "verbose", False):
            sys.stderr.write("[pulse app] " + (fmt % args) + "\n")

    def _send_bytes(self, status: int, body: bytes, content_type: str, extra: Optional[Dict[str, str]] = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, status: int, payload: Any) -> None:
        self._send_bytes(status, _dumps(payload).encode("utf-8"), "application/json; charset=utf-8")

    def _error(self, status: int, message: str) -> None:
        self._json(status, {"error": message})

    def _body(self) -> Dict[str, Any]:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ApiError("request body is too large", 413)
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8", "replace"))
        except ValueError:
            raise ApiError("request body must be JSON")
        if not isinstance(data, dict):
            raise ApiError("request body must be a JSON object")
        return data

    def _check_post(self) -> None:
        if self.headers.get("X-Pulse") != "1":
            raise ApiError("missing X-Pulse header", 403)
        origin = self.headers.get("Origin")
        if origin:
            host = urlparse(origin).hostname or ""
            if host not in ("127.0.0.1", "localhost", "::1"):
                raise ApiError("cross-origin requests are not allowed", 403)

    def _serve_static(self, rel: str) -> None:
        rel = posixpath.normpath("/" + rel).lstrip("/")
        if rel.startswith("..") or "/../" in "/" + rel:
            self._error(404, "not found")
            return
        target = os.path.realpath(os.path.join(STATIC_DIR, rel))
        if not target.startswith(os.path.realpath(STATIC_DIR) + os.sep) or not os.path.isfile(target):
            self._error(404, "not found")
            return
        with open(target, "rb") as handle:
            body = handle.read()
        content_type = mimetypes.guess_type(target)[0] or "application/octet-stream"
        if content_type.startswith(("text/", "application/javascript")):
            content_type += "; charset=utf-8"
        self._send_bytes(200, body, content_type)

    # -- routing ---------------------------------------------------------------

    def do_GET(self) -> None:  # noqa: N802
        try:
            self._route_get()
        except ApiError as exc:
            self._error(exc.status, str(exc))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            traceback.print_exc()
            try:
                self._error(500, f"{type(exc).__name__}: {exc}")
            except Exception:
                pass

    def do_POST(self) -> None:  # noqa: N802
        try:
            self._check_post()
            self._route_post()
        except ApiError as exc:
            self._error(exc.status, str(exc))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            traceback.print_exc()
            try:
                self._error(500, f"{type(exc).__name__}: {exc}")
            except Exception:
                pass

    def _route_get(self) -> None:
        parsed = urlparse(self.path)
        path = unquote(parsed.path)
        query = parse_qs(parsed.query)
        if path in ("/", "/index.html"):
            self._serve_static("index.html")
            return
        if path.startswith("/static/"):
            self._serve_static(path[len("/static/"):])
            return
        if path == "/favicon.ico":
            self._serve_static("favicon.svg")
            return
        if not path.startswith("/api/"):
            self._serve_static("index.html")   # SPA fallback
            return
        parts = [p for p in path.split("/") if p]   # ["api", ...]
        if parts == ["api", "overview"]:
            self._json(200, self._overview())
            return
        if parts == ["api", "runs"]:
            try:
                limit = int((query.get("limit") or ["80"])[0])
            except ValueError:
                limit = 80
            self._json(200, {"runs": list_runs(limit=max(1, min(500, limit)))})
            return
        if parts == ["api", "config"]:
            self._json(200, _config_view())
            return
        if parts == ["api", "demos"]:
            self._json(200, {"demos": [{"name": name, "blurb": blurb, "path": _demo_path(name, create=False)}
                                       for name, blurb in _DEMOS]})
            return
        if parts == ["api", "browse"]:
            self._json(200, self._browse((query.get("path") or [""])[0]))
            return
        if len(parts) >= 3 and parts[:2] == ["api", "runs"]:
            self._route_run_get(parts[2], parts[3:], query)
            return
        self._error(404, "no such endpoint")

    def _route_run_get(self, run_id: str, tail: List[str], query: Dict[str, List[str]]) -> None:
        directory = find_run(run_id)
        if directory is None:
            pending = _pending_dir(run_id)
            if pending is not None:
                if not tail:
                    self._json(200, _starting_snapshot(pending))
                    return
                if tail[0] == "stream":
                    try:
                        pid = int((query.get("pid") or [""])[0])
                    except ValueError:
                        pid = None
                    self._stream_run(pending, pid)
                    return
            raise ApiError(f"run {run_id!r} not found", 404)
        if not tail:
            analysis = SessionAnalysis(directory)
            if analysis.status() in ("finished", "crashed", "stopped", "ended"):
                analysis.finalize()
            self._json(200, analysis.snapshot())
            return
        action = tail[0]
        if action == "stream":
            try:
                pid = int((query.get("pid") or [""])[0])
            except ValueError:
                pid = None
            self._stream_run(directory, pid)
            return
        if action == "lint":
            analysis = SessionAnalysis(directory)
            analysis.finalize()
            self._json(200, _lint_payload(analysis, directory))
            return
        if action == "verify":
            # An in-flight or just-finished verification in this server process wins over the
            # verify.json on disk, which may still hold the result of an earlier verification.
            with _VERIFY_LOCK:
                state = dict(_VERIFYING.get(os.path.basename(directory)) or {})
            status = state.get("status")
            if status == "running":
                self._json(200, {"status": "running", "after_id": state.get("after_id")})
                return
            if status == "done" and state.get("result"):
                self._json(200, {"status": "done", "result": state["result"]})
                return
            if status == "error":
                self._json(200, {"status": "error", "after_id": state.get("after_id"), "error": state.get("error")})
                return
            result = verify.load_verify(directory)
            if result:
                self._json(200, {"status": "done", "result": result})
            else:
                self._json(200, {"status": "none"})
            return
        if action == "output":
            self._json(200, {"text": _tail_output(directory)})
            return
        self._error(404, "no such endpoint")

    def _route_post(self) -> None:
        parsed = urlparse(self.path)
        parts = [p for p in unquote(parsed.path).split("/") if p]
        body = self._body()
        if parts == ["api", "run"]:
            self._json(200, self._post_run(body))
            return
        if parts == ["api", "lint"]:
            self._json(200, self._post_lint(body))
            return
        if parts == ["api", "config"]:
            self._json(200, self._post_config(body))
            return
        if parts == ["api", "verify"]:
            self._json(200, self._post_verify(body))
            return
        if parts == ["api", "chat"]:
            self._json(200, self._post_chat(body))
            return
        if parts == ["api", "explain"]:
            self._json(200, self._post_explain(body))
            return
        if len(parts) == 4 and parts[:2] == ["api", "runs"] and parts[3] == "control":
            directory = find_run(parts[2])
            if directory is None:
                raise ApiError("run not found", 404)
            self._json(200, self._post_control(directory, body))
            return
        if parts[:3] == ["api", "fixes", "apply"]:
            self._json(200, self._post_apply(body))
            return
        if parts[:3] == ["api", "fixes", "revert"]:
            self._json(200, self._post_revert(body))
            return
        if parts[:3] == ["api", "fixes", "propose"]:
            self._json(200, self._post_propose(body))
            return
        if parts[:3] == ["api", "fixes", "sync"]:
            directory = find_run(str(body.get("run") or ""))
            if directory is None:
                raise ApiError("run not found", 404)
            analysis = SessionAnalysis(directory)
            analysis.finalize()
            self._json(200, _lint_payload(analysis, directory))
            return
        self._error(404, "no such endpoint")

    # -- GET payloads ------------------------------------------------------------

    def _overview(self) -> Dict[str, Any]:
        runs = list_runs(limit=80)
        settings = agent.ai_settings()
        config = _config_view()
        demos = [{"name": name, "blurb": blurb} for name, blurb in _DEMOS]
        return {
            "version": VERSION, "home": pulse_home(), "runs": runs, "demos": demos,
            "ai": {"configured": settings["configured"],
                   "model": settings["model"] if settings["configured"] else None,
                   "source": settings["source"]},
            "config": {"sensitivity": config["sensitivity"], "interval": config["interval"],
                       "tensor_interval": config["tensor_interval"], "layer_hooks": config["layer_hooks"]},
            "live": sum(1 for r in runs if r.get("status") in ("live", "starting")),
            "default_dir": self._default_dir(runs),
        }

    @staticmethod
    def _default_dir(runs: Optional[List[Dict[str, Any]]] = None) -> str:
        for summary in runs if runs is not None else list_runs(limit=5):
            script = summary.get("script")
            if script and os.path.isdir(os.path.dirname(script)):
                return os.path.dirname(script)
        cwd = os.getcwd()
        return cwd if os.path.isdir(cwd) else pulse_home()

    def _browse(self, raw_path: str) -> Dict[str, Any]:
        path = os.path.abspath(os.path.expanduser(raw_path.strip() or self._default_dir()))
        if os.path.isfile(path):
            path = os.path.dirname(path)
        if not os.path.isdir(path):
            path = os.path.expanduser("~")
        entries: List[Dict[str, Any]] = []
        try:
            names = sorted(os.listdir(path), key=lambda n: (not os.path.isdir(os.path.join(path, n)), n.lower()))
        except OSError:
            names = []
        for name in names:
            if name.startswith(".") or name == "__pycache__" or name == "node_modules" or name.endswith(".egg-info"):
                continue
            full = os.path.join(path, name)
            try:
                if os.path.isdir(full):
                    entries.append({"name": name, "path": full, "is_dir": True})
                elif name.endswith(".py"):
                    entries.append({"name": name, "path": full, "is_dir": False,
                                    "size": os.path.getsize(full)})
            except OSError:
                continue
            if len(entries) >= 400:
                break
        parent = os.path.dirname(path)
        return {"path": path, "parent": parent if parent != path else None, "entries": entries,
                "home": os.path.expanduser("~")}

    # -- POST payloads -----------------------------------------------------------

    def _post_run(self, body: Dict[str, Any]) -> Dict[str, Any]:
        cwd = body.get("cwd") or None
        args_raw = body.get("args") or []
        if isinstance(args_raw, str):
            import shlex
            args = shlex.split(args_raw)
        elif isinstance(args_raw, list):
            args = [str(a) for a in args_raw]
        else:
            args = []
        demo = body.get("demo")
        if demo:
            script = _demo_path(str(demo), refresh=True)
            if not script:
                raise ApiError(f"unknown demo {demo!r}")
        else:
            script = str(body.get("script") or "").strip()
            if not script:
                raise ApiError("choose a training script first")
            script = os.path.abspath(os.path.expanduser(script))
            if not os.path.isfile(script):
                raise ApiError(f"script not found: {script}")
        return _spawn_run(script, args, cwd)

    def _post_lint(self, body: Dict[str, Any]) -> Dict[str, Any]:
        paths_raw = body.get("paths") or []
        if isinstance(paths_raw, str):
            paths_raw = [p.strip() for p in paths_raw.splitlines() if p.strip()]
        paths = [os.path.abspath(os.path.expanduser(str(p))) for p in paths_raw if str(p).strip()] or [os.getcwd()]
        for path in paths:
            if not os.path.exists(path):
                raise ApiError(f"path not found: {path}")
        applied: List[Dict[str, Any]] = []
        skipped: List[Dict[str, Any]] = []
        if body.get("apply"):
            files = lint.collect_python_files(paths, limit=200, include_tests=True)
            for file in files:
                # Regenerate proposals after each apply: the next edit's base hash must match the current file.
                for _round in range(25):
                    try:
                        records = fixer.lint_fix_records(file)
                    except Exception as exc:
                        skipped.append({"file": file, "error": str(exc)})
                        break
                    if not records:
                        break
                    record = records[0]
                    try:
                        fixer.apply_record(record, None)
                        applied.append({"file": file, "line": record.get("line"), "title": record["title"],
                                        "rule": record["rule"]})
                    except fixer.FixError as exc:
                        skipped.append({"file": file, "title": record["title"], "error": str(exc)})
                        break
        findings = [f.to_dict() for f in lint.lint_paths(paths, limit=200, include_tests=bool(body.get("apply")))]
        return {"paths": paths, "findings": findings, "applied": applied, "skipped": skipped}

    def _post_config(self, body: Dict[str, Any]) -> Dict[str, Any]:
        config = load_config()

        def number(name: str, low: float, high: float) -> Optional[float]:
            if name not in body or body[name] in (None, ""):
                return None
            try:
                value = float(body[name])
            except (TypeError, ValueError):
                raise ApiError(f"{name} must be a number")
            if not low <= value <= high:
                raise ApiError(f"{name} must be between {low} and {high}")
            return value

        value = number("sensitivity", 0.05, 0.95)
        if value is not None:
            config["sensitivity"] = round(value, 2)
        value = number("interval", 0.005, 30)
        if value is not None:
            config["interval"] = value
        value = number("tensor_interval", 0.1, 3600)
        if value is not None:
            config["tensor_interval"] = value
        if "layer_hooks" in body:
            config["layer_hooks"] = bool(body["layer_hooks"])
        ai = dict(config.get("ai") or {})
        ai_in = body.get("ai") or {}
        if isinstance(ai_in, dict):
            if "base_url" in ai_in:
                ai["base_url"] = str(ai_in.get("base_url") or "").strip()
            if "model" in ai_in:
                ai["model"] = str(ai_in.get("model") or "").strip()
            key = str(ai_in.get("api_key") or "").strip()
            if key:
                ai["api_key"] = key
            if ai_in.get("clear_api_key"):
                ai["api_key"] = ""
        config["ai"] = ai
        save_config(config)
        return _config_view()

    def _post_control(self, directory: str, body: Dict[str, Any]) -> Dict[str, Any]:
        if SessionAnalysis(directory).status() != "live":
            raise ApiError("this run is not live; it cannot accept commands")
        action = str(body.get("action") or "")
        message: Dict[str, Any] = {"action": action}
        if action == "set_interval":
            try:
                message["interval"] = float(body.get("interval"))
            except (TypeError, ValueError):
                raise ApiError("interval must be a number")
        elif action == "probe":
            names = body.get("names") or []
            if isinstance(names, str):
                names = [n.strip() for n in names.split(",") if n.strip()]
            message["names"] = [str(n) for n in names]
            message["auto"] = bool(body.get("auto", True))
        elif action in ("pause", "resume", "stop"):
            pass
        else:
            raise ApiError(f"unknown control action {action!r}")
        ok = send_control(directory, message)
        if not ok:
            raise ApiError("this run is not live; it cannot accept commands")
        if action == "stop":                # the script exits on the interrupt; reap it a moment later
            timer = threading.Timer(1.0, _reap_children)
            timer.daemon = True
            timer.start()
        return {"ok": True, "action": action}

    def _post_apply(self, body: Dict[str, Any]) -> Dict[str, Any]:
        directory = find_run(str(body.get("run") or ""))
        if directory is None:
            raise ApiError("run not found", 404)
        analysis = SessionAnalysis(directory)
        analysis.finalize()
        script = analysis.session.get("script")
        wanted_id = body.get("id")
        applied: List[str] = []
        errors: List[str] = []
        # Re-sync after every apply: each edit changes the file, so the next proposal must be
        # built against the new hash. Without an id this applies every proposed fix, one by one.
        for _round in range(25):
            records = fixer.sync_lint_fixes(directory, script)
            candidates = [r for r in records if r.get("status") == "proposed"
                          and (not wanted_id or r["id"] == wanted_id)]
            if not candidates:
                break
            record = candidates[0]
            try:
                fixer.apply_record(record, directory)
                applied.append(record["id"])
            except fixer.FixError as exc:
                errors.append(f"{record['title']}: {exc}")
                break
        if not applied:
            raise ApiError(errors[0] if errors else "there is no proposed fix to apply")
        return {"applied": applied, "errors": errors, "fixes": fixer.load_records(directory),
                "findings": [f.to_dict() for f in lint.lint_file(analysis.session["script"])]
                if analysis.session.get("script") and os.path.isfile(analysis.session["script"]) else []}

    def _post_revert(self, body: Dict[str, Any]) -> Dict[str, Any]:
        directory = find_run(str(body.get("run") or ""))
        if directory is None:
            raise ApiError("run not found", 404)
        records = fixer.load_records(directory)
        wanted = str(body.get("id") or "all")
        targets = [r for r in records if r.get("status") == "applied" and (wanted in ("all", "") or r["id"] == wanted)]
        if not targets:
            raise ApiError("there is no applied fix to revert")
        reverted: List[str] = []
        for record in reversed(targets):
            try:
                fixer.revert_record(record, directory)
                reverted.append(record["id"])
            except fixer.FixError as exc:
                raise ApiError(str(exc))
        analysis = SessionAnalysis(directory)
        analysis.finalize()
        payload = _lint_payload(analysis, directory)
        payload["reverted"] = reverted
        return payload

    def _post_verify(self, body: Dict[str, Any]) -> Dict[str, Any]:
        directory = find_run(str(body.get("run") or ""))
        if directory is None:
            raise ApiError("run not found", 404)
        before_id = os.path.basename(directory)
        with _VERIFY_LOCK:
            state = _VERIFYING.get(before_id)
            if state and state.get("status") == "running":
                return {"status": "running", "after_id": state.get("after_id")}
        existing = verify.load_verify(directory)
        if existing and not body.get("force"):
            return {"status": "done", "after_id": existing.get("after", {}).get("id"), "result": existing}
        before = SessionAnalysis(directory)
        before.finalize()
        try:
            timeout = float(body.get("timeout") or 900.0)
        except (TypeError, ValueError):
            timeout = 900.0
        try:
            info = verify.start_rerun(before)
        except ValueError as exc:
            raise ApiError(str(exc))
        after_id = info["after_id"]
        with _VERIFY_LOCK:
            _VERIFYING[before_id] = {"status": "running", "after_id": after_id, "started": time.time()}
        thread = threading.Thread(target=_verify_thread, args=(before_id, after_id, timeout),
                                  name="pulse-verify", daemon=True)
        thread.start()
        return {"status": "running", "after_id": after_id}

    def _snapshot_and_lints(self, run_ref: str):
        directory = find_run(run_ref)
        if directory is None:
            raise ApiError("run not found", 404)
        analysis = SessionAnalysis(directory)
        analysis.finalize()
        return directory, analysis, analysis.snapshot(), _lint_payload(analysis, directory)

    def _post_chat(self, body: Dict[str, Any]) -> Dict[str, Any]:
        directory, analysis, snap, lint_payload = self._snapshot_and_lints(str(body.get("run") or "latest"))
        question = str(body.get("question") or "").strip()
        if not question:
            raise ApiError("ask a question first")
        if len(question) > 4000:
            raise ApiError("question is too long (4000 characters max)")
        history = body.get("history") if isinstance(body.get("history"), list) else []
        result = agent.answer(question, snap, lint_payload["findings"], history=history)
        result["run"] = analysis.session_id
        return result

    def _post_explain(self, body: Dict[str, Any]) -> Dict[str, Any]:
        directory, analysis, snap, lint_payload = self._snapshot_and_lints(str(body.get("run") or "latest"))
        result = agent.explain(snap, lint_payload["findings"], use_ai=bool(body.get("ai")))
        result["run"] = analysis.session_id
        return result

    def _post_propose(self, body: Dict[str, Any]) -> Dict[str, Any]:
        directory, analysis, snap, lint_payload = self._snapshot_and_lints(str(body.get("run") or "latest"))
        script = analysis.session.get("script")
        if not script or not os.path.isfile(script):
            raise ApiError("this run has no script file to patch")
        instruction = str(body.get("instruction") or "").strip()
        try:
            patch = agent.propose_patch(instruction, snap, lint_payload["findings"], script)
        except agent.AIError as exc:
            raise ApiError(str(exc))
        try:
            record = fixer.build_record(file=script, edits=patch["edits"], title=patch["title"],
                                        rationale=patch["rationale"] or "Proposed by the configured model.",
                                        rule="ai_patch", severity="info", source="ai")
        except (fixer.FixError, ValueError) as exc:
            raise ApiError(f"the proposed patch does not apply cleanly: {exc}")
        record["confidence"] = patch.get("confidence")
        record = fixer.add_record(directory, record)
        return {"fix": record, "fixes": fixer.load_records(directory)}

    # -- live stream ---------------------------------------------------------------

    def _stream_run(self, directory: str, pid: Optional[int]) -> None:
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()
        self.close_connection = True
        stop = getattr(self.server, "stop_event", threading.Event())
        run_stop = getattr(self.server, "shutdown_event", None)

        def send(event: str, payload: Any) -> None:
            data = _dumps(payload)
            self.wfile.write(f"event: {event}\ndata: {data}\n\n".encode("utf-8"))
            self.wfile.flush()

        try:
            started = time.time()
            while not stop.is_set():
                if os.path.isfile(os.path.join(directory, "session.json")):
                    break
                if run_stop is not None and run_stop.is_set():
                    return
                if pid is not None and time.time() - started > 0.6 and not pid_alive(pid):
                    send("failed", {"message": "the run ended before it started",
                                    "output": _tail_output(directory, 4000)})
                    return
                if time.time() - started > 20:
                    send("failed", {"message": "the run did not start within 20 seconds",
                                    "output": _tail_output(directory, 4000)})
                    return
                time.sleep(0.1)
            analysis = SessionAnalysis(directory)
            last_sig = None
            idle = 0
            while not stop.is_set():
                if run_stop is not None and run_stop.is_set():
                    return
                changed = analysis.refresh()
                if changed or analysis._dirty:
                    analysis.maybe_detect()
                snap = analysis.snapshot(target=600)
                sig = (snap["frames"], snap["status"], len(snap["findings"]), len(snap["cleared_findings"]),
                       snap["step"], snap.get("raised_total"))
                if sig != last_sig:
                    send("snapshot", snap)
                    last_sig = sig
                    idle = 0
                if snap["status"] not in ("live", "starting"):
                    analysis.finalize()
                    snap = analysis.snapshot(target=600)
                    payload = _lint_payload(analysis, directory)
                    send("done", {"snapshot": snap, "lints": payload["findings"], "fixes": payload["fixes"],
                                  "verify": verify.load_verify(directory), "output": _tail_output(directory, 8000)})
                    return
                idle += 1
                if idle % 25 == 0:
                    self.wfile.write(b": ping\n\n")
                    self.wfile.flush()
                time.sleep(0.3)
        except (BrokenPipeError, ConnectionResetError, OSError):
            return


_DEMOS = [
    ("healthy", "A correct run: zero findings"),
    ("diverging", "lr too high: spikes, exploding gradients, NaN - then fix and verify"),
    ("silent_bug", "zeroed labels + copied val_loss: perfect metrics hide the bug"),
]


class PulseServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def __init__(self, address, handler):
        super().__init__(address, handler)
        self.stop_event = threading.Event()
        self.shutdown_event = threading.Event()
        self.verbose = False


def _make_server(host: str, port: int) -> PulseServer:
    last_error: Optional[OSError] = None
    for candidate in [port] + ([port + offset for offset in range(1, 21)] if port else []):
        try:
            server = PulseServer((host, candidate), PulseHandler)
            if candidate != port:
                print(f"[pulse] port {port} is busy; using {candidate} instead")
            return server
        except OSError as exc:
            last_error = exc
    raise last_error or OSError("could not bind a port")


def serve(host: str = "127.0.0.1", port: int = 8765, open_browser: bool = True,
          run: Optional[str] = None, quiet: bool = False) -> None:
    server = _make_server(host, port)
    actual_port = server.server_address[1]
    url = f"http://{host}:{actual_port}/"
    target = url
    if run:
        directory = find_run(run)
        if directory:
            target = f"{url}#/runs/{os.path.basename(directory)}"
        else:
            print(f"[pulse] no run matches {run!r}; opening the overview instead")
    if not quiet:
        settings = agent.ai_settings()
        runs = list_runs(limit=80)
        print("")
        print(f"  pulse app {VERSION}   ·   local and private")
        print(f"  url      {url}")
        print(f"  runs     {pulse_home()}/runs  ({len(runs)} run{'s' if len(runs) != 1 else ''})")
        print(f"  ai       " + (f"configured · {settings['model']}" if settings["configured"]
                               else "offline diagnostician (no model key needed)"))
        print("  Ctrl+C to stop")
        print("")
    if open_browser:
        timer = threading.Timer(0.35, lambda: webbrowser.open(target))
        timer.daemon = True
        timer.start()
    try:
        server.serve_forever(poll_interval=0.25)
    finally:
        server.stop_event.set()
        server.shutdown_event.set()
        server.server_close()
