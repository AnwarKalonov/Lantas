"""Headless auto-fix mode: Pulse debugs a run by itself, with no screen.

Like Pulse 2.0's headless supervisor, but offline and deterministic:

    pulse run --headless train.py [args...] [--rounds N]   # detached, logs to ~/.pulse/headless/
    pulse autofix train.py [args...] [--rounds N] [--dry-run]   # same loop, in this terminal
    pulse headless                                         # what is being fixed in the background
    pulse headless stop [id|script]                        # stop the supervisor (training stops too)

Each round runs the script under Pulse, reads the run's findings, and when there is a
critical or warning finding it applies a safe fix that mllint already knows how to make
(the same fixes `pulse fix --apply` applies, each with a backup), then runs the script
again and compares. No AI key, no network and no account are needed. It never edits code
it has no safe fix for: a finding without a proposed fix is reported and the loop stops.
"""
from __future__ import annotations

import json
import os
import signal
import subprocess
import sys
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import fixer, verify
from .analysis import SessionAnalysis
from .stream import run_dir_for
from .util import (VERSION, atomic_write_json, ensure_dir, new_session_id, pid_alive, pulse_home,
                   read_json)

GOOD_VERDICTS = ("RECOVERED", "CLEAR", "HEALTHY", "IMPROVED")
HELD_STATUS = ("finished", "crashed", "stopped", "ended")
_CW = ("critical", "warning")


class _Stopped(Exception):
    pass


def _package_parent() -> str:
    import pulse

    return os.path.dirname(os.path.dirname(os.path.abspath(pulse.__file__)))


def _child_env(session_id: str) -> Dict[str, str]:
    env = os.environ.copy()
    env["PULSE_SESSION_ID"] = session_id
    parent = _package_parent()
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = parent + (os.pathsep + existing if existing else "")
    env.pop("PULSE_DRY_RUN", None)
    return env


def _run_script_subprocess(script: str, script_args: List[str], cwd: Optional[str],
                           stop_event: Optional[threading.Event], out: Callable[[str], None],
                           session_id: Optional[str] = None) -> Tuple[Optional[SessionAnalysis], str]:
    """Run the script under Pulse in a child process. Returns (analysis, error)."""
    after_id = session_id or new_session_id()
    command = [sys.executable, "-m", "pulse", "run", "--quiet", "--no-live", script, *script_args]
    popen_kwargs: Dict[str, Any] = {"cwd": cwd, "env": _child_env(after_id),
                                    "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "posix":
        popen_kwargs["start_new_session"] = True
    try:
        process = subprocess.Popen(command, **popen_kwargs)
    except OSError as exc:
        return None, "could not start the run: %s" % exc
    try:
        while process.poll() is None:
            if stop_event is not None and stop_event.is_set():
                _terminate(process)
                raise _Stopped()
            time.sleep(0.1)
    finally:
        if process.poll() is None:
            _terminate(process)
        try:
            process.wait(timeout=5)
        except Exception:
            pass
    directory = run_dir_for(after_id)
    if not os.path.isfile(os.path.join(directory, "session.json")):
        return None, "the script ended before Pulse recorded anything (exit code %s)" % process.returncode
    analysis = SessionAnalysis(directory)
    analysis.finalize()
    return analysis, ""


def _terminate(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    try:
        process.terminate()
    except OSError:
        return
    deadline = time.time() + 3.0
    while time.time() < deadline and process.poll() is None:
        time.sleep(0.05)
    if process.poll() is None:
        try:
            process.kill()
        except OSError:
            pass


def _summarise(findings: List[Dict[str, Any]]) -> str:
    cw = [f for f in findings if f.get("severity") in _CW]
    if not cw:
        return "no critical or warning findings"
    parts = []
    for finding in cw[:4]:
        title = finding.get("title") or finding.get("check")
        parts.append("%s [%s]" % (title, finding.get("variable")))
    more = "" if len(cw) <= 4 else " (+%d more)" % (len(cw) - 4)
    return "%d finding(s): %s%s" % (len(cw), ", ".join(parts), more)


def _safe_proposed(directory: str, script: str, already: List[str]) -> List[Dict[str, Any]]:
    records = fixer.sync_lint_fixes(directory, script)
    return [r for r in records if r.get("status") == "proposed" and r.get("id") not in already]


def autofix(script: str, script_args: Optional[List[str]] = None, *, cwd: Optional[str] = None,
            rounds: int = 3, dry_run: bool = False, out: Optional[Callable[[str], None]] = None,
            stop_event: Optional[threading.Event] = None, register_id: Optional[str] = None) -> int:
    """Run, fix with safe fixes, re-run, up to `rounds` times. Returns 0 if healthy/improved."""
    out = out or (lambda line: (sys.stdout.write(line + "\n"), sys.stdout.flush()))
    script_args = list(script_args or [])
    base = os.path.abspath(cwd) if cwd else os.getcwd()
    target = script if os.path.isabs(script) else os.path.join(base, script)
    if not os.path.isfile(target):
        out("[pulse] autofix: script not found: %s" % script)
        return 1
    rounds = max(1, int(rounds))
    first: Optional[SessionAnalysis] = None
    last: Optional[SessionAnalysis] = None
    applied: List[str] = []
    applied_in = ""
    first_id = ""
    try:
        for round_no in range(1, rounds + 1):
            out("[pulse] autofix round %d/%d: running %s" % (round_no, rounds, os.path.basename(target)))
            analysis, error = _run_script_subprocess(target, script_args, base, stop_event, out)
            if stop_event is not None and stop_event.is_set():
                raise _Stopped()
            if analysis is None:
                out("[pulse]   run produced no data: %s" % error)
                if first is None:
                    return 1
                break
            if first is None:
                first, first_id = analysis, analysis.session_id
            last = analysis
            findings = analysis.all_findings()
            out("[pulse]   run %s [%s]: %s" % (analysis.session_id, analysis.status(),
                                                _summarise(findings)))
            if not any(f.get("severity") in _CW for f in findings):
                if round_no == 1:
                    out("[pulse]   nothing needs fixing: the run is clean.")
                else:
                    out("[pulse]   clean after %d fix(es)." % len(applied))
                break
            directory = analysis.directory if hasattr(analysis, "directory") else run_dir_for(analysis.session_id)
            script_path = analysis.session.get("script") or target
            candidates = _safe_proposed(directory, script_path, applied)
            if not candidates:
                out("[pulse]   no safe automatic fix is proposed for this run "
                    "(offline autofix only applies mllint-safe fixes, never unverified edits).")
                break
            record = candidates[0]
            out("[pulse]   proposed fix %s: %s [%s] %s:%s"
                % (record["id"], record.get("title"), record.get("rule"),
                   os.path.basename(record.get("file") or ""), record.get("line", "?")))
            if dry_run:
                out("[pulse]   dry run: not applying the fix.")
                break
            try:
                fixer.apply_record(record, directory)
            except fixer.FixError as exc:
                out("[pulse]   could not apply %s: %s" % (record["id"], exc))
                break
            applied.append(record["id"])
            applied_in = analysis.session_id
            out("[pulse]   applied %s (backup: %s)" % (record["id"], record.get("backup")))
        if stop_event is not None and stop_event.is_set():
            raise _Stopped()
    except _Stopped:
        out("[pulse] autofix stopped by request%s."
            % ("; the script was interrupted" if applied else ""))
        return 130
    finally:
        if register_id:
            _unregister(register_id, os.getpid())

    if first is None or last is None:
        return 1
    try:
        result = verify.compare_runs(first, last)
    except Exception as exc:
        out("[pulse] autofix: could not compare runs: %s" % exc)
        return 2
    verdict = result.get("verdict") or "UNKNOWN"
    out("[pulse] autofix result: %s — %s" % (verdict, result.get("headline") or ""))
    if result.get("detail"):
        out("[pulse]   %s" % result["detail"])
    out("[pulse]   first run: %s   last run: %s   fixes applied: %d"
        % (first_id, last.session_id, len(applied)))
    if applied and applied_in:
        out("[pulse]   undo: pulse fix %s --revert all" % applied_in)
    return 0 if verdict in GOOD_VERDICTS else 2


# ----------------------------------------------------------------------------- background mode


def headless_dir() -> str:
    return os.path.join(pulse_home(), "headless")


def _registration_path(reg_id: str) -> str:
    return os.path.join(headless_dir(), reg_id + ".json")


def _log_path(reg_id: str) -> str:
    return os.path.join(headless_dir(), reg_id + ".log")


def _unregister(reg_id: str, pid: int) -> None:
    path = _registration_path(reg_id)
    try:
        data = read_json(path, {}) or {}
        if int(data.get("pid") or 0) == int(pid):
            os.unlink(path)
    except OSError:
        pass


def start(script: str, script_args: Optional[List[str]] = None, *, cwd: Optional[str] = None,
          rounds: int = 3) -> Tuple[int, str, str]:
    """Start the autofix loop detached from this terminal. Returns (pid, registration id, log path)."""
    script_args = list(script_args or [])
    base = os.path.abspath(cwd) if cwd else os.getcwd()
    target = script if os.path.isabs(script) else os.path.join(base, script)
    if not os.path.isfile(target):
        raise FileNotFoundError("script not found: %s" % script)
    ensure_dir(headless_dir())
    reg_id = new_session_id()
    log_path = _log_path(reg_id)
    command = [sys.executable, "-m", "pulse", "autofix", "--rounds", str(max(1, int(rounds))),
               "--cwd", base, "--headless-id", reg_id, target, *script_args]
    env = os.environ.copy()
    parent = _package_parent()
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = parent + (os.pathsep + existing if existing else "")
    env["PULSE_HEADLESS_ID"] = reg_id
    log = open(log_path, "ab", buffering=0)
    popen_kwargs: Dict[str, Any] = {"cwd": base, "env": env, "stdin": subprocess.DEVNULL,
                                    "stdout": log, "stderr": subprocess.STDOUT}
    if os.name == "posix":
        popen_kwargs["start_new_session"] = True
    try:
        process = subprocess.Popen(command, **popen_kwargs)
    finally:
        log.close()
    registration = {"id": reg_id, "pid": process.pid, "script": target, "args": script_args,
                    "cwd": base, "started": time.time(), "rounds": rounds, "log": log_path,
                    "pulse_version": VERSION}
    atomic_write_json(_registration_path(reg_id), registration)
    # The supervisor removes its own registration on exit. If it finished before the
    # file above was written, that removal was missed: clean up here instead of
    # leaving a dead entry in `pulse headless`.
    if not pid_alive(process.pid):
        _unregister(reg_id, process.pid)
    return process.pid, reg_id, log_path


def running() -> List[Dict[str, Any]]:
    entries: List[Dict[str, Any]] = []
    try:
        names = sorted(os.listdir(headless_dir()), reverse=True)
    except OSError:
        return []
    for name in names:
        if not name.endswith(".json"):
            continue
        data = read_json(os.path.join(headless_dir(), name), None)
        if not isinstance(data, dict) or not data.get("id"):
            continue
        data["alive"] = pid_alive(data.get("pid"))
        entries.append(data)
    return entries


def stop(target: Optional[str] = None) -> Tuple[bool, str]:
    """Stop the supervisor whose id, pid or script name matches `target` (default: all)."""
    entries = running()
    if target:
        wanted = str(target)
        entries = [e for e in entries if e.get("id") == wanted or str(e.get("pid")) == wanted
                   or os.path.basename(e.get("script") or "") == wanted
                   or os.path.basename(e.get("script") or "").startswith(wanted)]
    if not entries:
        return False, "no headless autofix matches %r" % target if target else "no headless autofix is registered"
    stopped = []
    for entry in entries:
        if entry.get("alive") and os.name == "posix":
            try:
                os.kill(int(entry["pid"]), signal.SIGTERM)
                stopped.append(entry["id"])
            except OSError:
                pass
        _unregister(entry["id"], int(entry.get("pid") or 0))
    if not stopped:
        return False, "nothing was running"
    return True, "stopped: " + ", ".join(stopped)


def _install_stop_handlers(stop_event: threading.Event) -> Callable[[], None]:
    previous: Dict[int, Any] = {}

    def handler(_signum: int, _frame: Any) -> None:
        stop_event.set()

    try:
        for sig in (signal.SIGTERM, signal.SIGINT):
            previous[sig] = signal.getsignal(sig)
            signal.signal(sig, handler)
    except (ValueError, OSError):
        pass

    def restore() -> None:
        for sig, old in previous.items():
            try:
                signal.signal(sig, old)
            except (ValueError, OSError):
                pass

    return restore
