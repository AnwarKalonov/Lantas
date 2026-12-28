"""Attach to a training process that was not started under Pulse.

`pulse run` puts Pulse inside the training process; `pulse attach --pid N` reads a
process that is already going from the outside. The only stdlib way to see a live
Python process's local variables is through `py-spy` (a separate program):

    pip install py-spy
    pulse attach --pid 12345

Limits, stated plainly:

* py-spy is a separate install (`pip install py-spy`); Pulse does not bundle it.
* Reading another process's memory needs ptrace. On Linux that usually means root
  (or `/proc/sys/kernel/yama/ptrace_scope` = 0); on macOS py-spy needs elevated
  rights too. When it is missing, this module says so and points at `sudo`.
* py-spy reads frame locals, so variables inside a function are visible; a loop at
  module level keeps its variables in globals, which py-spy does not read.
* It samples once per interval, not every step: a spike between two samples is
  not seen.

What it produces is an ordinary Pulse run directory (session.json, events.jsonl,
state.json), so `pulse watch <id>`, `pulse sessions`, `pulse analyze` and the app
treat an attached run like any other.
"""
from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import sysconfig
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import stream
from .util import VERSION, atomic_write_json, ensure_dir, pid_alive, read_json

DEFAULT_INTERVAL = 1.0
MIN_INTERVAL = 0.2
MAX_INTERVAL = 60.0
_SAMPLE_TIMEOUT = 20.0

_SKIP_PATH_MARKERS = ("<frozen", "<string>")
_LIBRARY_DIRS = frozenset({"site-packages", "dist-packages"})
_PULSE_DIR = os.path.dirname(os.path.abspath(__file__))
_SIBLING = os.path.dirname(_PULSE_DIR)


# ----------------------------------------------------------------------------- probing


def pyspy_path() -> Optional[str]:
    """Where py-spy is, including the user site that pip installs into but PATH may miss."""
    found = shutil.which("py-spy")
    if found:
        return found
    candidate = os.path.join(os.path.expanduser("~"), ".local", "bin", "py-spy")
    return candidate if os.path.isfile(candidate) and os.access(candidate, os.X_OK) else None


def ptrace_scope() -> Optional[int]:
    try:
        with open("/proc/sys/kernel/yama/ptrace_scope", "r", encoding="utf-8") as handle:
            return int(handle.read().strip())
    except (OSError, ValueError):
        return None


def needs_root() -> bool:
    """True when reading another process needs privileges we do not already have."""
    if os.name != "posix":
        return True
    if hasattr(os, "geteuid") and os.geteuid() == 0:
        return False
    scope = ptrace_scope()
    return scope is None or scope != 0


def _command(pid: int, pyspy: str, use_sudo: bool, non_interactive: bool) -> List[str]:
    command = [pyspy, "dump", "--pid", str(pid), "--locals", "--json"]
    if use_sudo:
        return ["sudo"] + (["-n"] if non_interactive else []) + command
    return command


def read_frames(pid: int, pyspy: Optional[str] = None, use_sudo: Optional[bool] = None,
                non_interactive: bool = True) -> Tuple[Optional[List[Dict[str, Any]]], str]:
    """One py-spy dump of `pid`. Returns (threads, error); exactly one is meaningful."""
    pyspy = pyspy or pyspy_path()
    if not pyspy:
        return None, "py-spy is not installed (pip install py-spy)"
    if use_sudo is None:
        use_sudo = needs_root()
    try:
        result = subprocess.run(_command(pid, pyspy, use_sudo, non_interactive),
                                capture_output=True, text=True, timeout=_SAMPLE_TIMEOUT)
    except subprocess.TimeoutExpired:
        return None, "py-spy did not answer in time"
    except OSError as exc:
        return None, "could not run py-spy: %s" % exc
    if result.returncode != 0:
        message = (result.stderr or result.stdout or "").strip().splitlines()
        detail = message[-1] if message else "exit status %d" % result.returncode
        if "password" in detail.lower() or "sudo:" in detail.lower():
            detail = "sudo refused without a password"
        return None, detail
    try:
        loaded = json.loads(result.stdout)
    except ValueError:
        return None, "py-spy returned something that is not JSON"
    return (loaded if isinstance(loaded, list) else []), ""


def _is_pulse_file(filename: str) -> bool:
    """A file of this package, not a user script that happens to live in a folder named pulse."""
    directory, base = os.path.split(os.path.abspath(filename)) if filename else ("", "")
    if not base.endswith(".py"):
        return False
    return directory in (_PULSE_DIR, _SIBLING) and os.path.isfile(os.path.join(directory, base))


def is_library_path(filename: str) -> bool:
    """A file of an installed package or the standard library, not the user's own."""
    if not filename:
        return True
    if any(marker in filename for marker in _SKIP_PATH_MARKERS):
        return True
    normalised = os.path.normcase(filename)
    stdlib = sysconfig.get_paths().get("stdlib") or ""
    if stdlib and normalised.startswith(os.path.normcase(os.path.abspath(stdlib)) + os.sep):
        return True
    parts = [p.lower() for p in filename.replace("\\", "/").split("/")][:-1]
    if _LIBRARY_DIRS.intersection(parts):
        return True
    for parent, part in zip(parts, parts[1:]):
        if parent in ("lib", "lib64") and part.startswith("python"):
            return True
    if parts[:1] == ["lib"]:                      # macOS framework layout: .../lib/python3.x/...
        return True
    return False


def _is_user_frame(frame: Dict[str, Any]) -> bool:
    filename = frame.get("filename") or ""
    return (bool(filename) and not is_library_path(filename)
            and not _is_pulse_file(filename))


def _as_number(text: Any) -> Optional[float]:
    if isinstance(text, bool) or text is None:
        return None
    if isinstance(text, (int, float)):
        return float(text)
    text = str(text).strip()
    if text in ("True", "False", "None"):
        return None
    try:
        return float(text)
    except (TypeError, ValueError):
        return None


def values_from(threads: List[Dict[str, Any]]) -> Dict[str, float]:
    """Numbers the training loop is holding, innermost frame winning a name clash."""
    values: Dict[str, float] = {}
    for thread in threads or []:
        if not isinstance(thread, dict):
            continue
        frames = [f for f in thread.get("frames") or [] if isinstance(f, dict) and _is_user_frame(f)]
        for frame in reversed(frames):
            for local in frame.get("locals") or []:
                if not isinstance(local, dict):
                    continue
                number = _as_number(local.get("repr"))
                if number is not None:
                    values[str(local.get("name"))] = number
    return values


def script_of(threads: List[Dict[str, Any]]) -> Optional[str]:
    """The outermost user file in the stack: the script being run."""
    for thread in threads or []:
        if not isinstance(thread, dict):
            continue
        user = [f for f in thread.get("frames") or [] if isinstance(f, dict) and _is_user_frame(f)]
        if user:
            return user[-1].get("filename")
    return None


def has_user_frames(threads: List[Dict[str, Any]]) -> bool:
    return any(isinstance(t, dict) and any(isinstance(f, dict) and _is_user_frame(f)
                                           for f in t.get("frames") or []) for t in threads or [])


# ----------------------------------------------------------------------------- monitor


class AttachedMonitor:
    """Samples another process and writes an ordinary Pulse stream for it."""

    def __init__(self, pid: int, *, script: Optional[str] = None,
                 interval: float = DEFAULT_INTERVAL, directory: Optional[str] = None,
                 session_id: Optional[str] = None,
                 reader: Optional[Callable[[], Tuple[Optional[List[Dict[str, Any]]], str]]] = None,
                 frames: Optional[List[Dict[str, Any]]] = None) -> None:
        self.pid = int(pid)
        self.interval = min(MAX_INTERVAL, max(MIN_INTERVAL, float(interval)))
        self._reader = reader or (lambda: read_frames(self.pid))
        self.script = script
        if self.script is None and frames:
            self.script = script_of(frames)
        self.session_id = session_id or (time.strftime("%Y%m%d-%H%M%S") + "-pid%d" % self.pid)
        self.directory = directory or stream.run_dir_for(self.session_id)
        ensure_dir(self.directory)
        self.writer = stream.StreamWriter(self.directory)
        self.samples = 0
        self.errors = 0
        self.last_error = ""
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._last: Dict[str, float] = {}
        self._step = 0
        self._finished = False
        self._control_offset = 0
        self.started = time.time()
        self._info = {
            "format": stream.FORMAT_VERSION, "session_id": self.session_id,
            "pulse_version": VERSION, "script": self.script, "pid": self.pid,
            "started": self.started, "interval": self.interval, "argv": [],
            "cwd": os.getcwd(), "parent": None, "attached": True,
            "sampler": "py-spy", "sampler_pid": os.getpid(),
        }
        self._write_session()
        self.writer.emit(stream.KIND_HELLO, {
            "session_id": self.session_id, "script": self.script, "pid": self.pid,
            "started": self.started, "version": VERSION,
        })
        self.snapshot()

    # ------------------------------------------------------------------ sampling

    def _write_session(self) -> None:
        try:
            atomic_write_json(os.path.join(self.directory, "session.json"), self._info)
        except OSError:
            pass

    def snapshot(self, extra: Optional[Dict[str, Any]] = None) -> None:
        extra = dict(extra or {})
        if extra.get("finished"):
            self._finished = True
        elif self._finished:
            extra["finished"] = True
        state = {
            "session_id": self.session_id, "script": self.script, "step": self._step,
            "updated": time.time(), "scalars": dict(self._last), "attached": True,
            "samples": self.samples, "sample_errors": self.errors,
            "interval": self.interval, **extra,
        }
        try:
            atomic_write_json(os.path.join(self.directory, "state.json"), state)
        except OSError:
            pass

    def sample_once(self, frames: Optional[List[Dict[str, Any]]] = None) -> Dict[str, float]:
        """Read one py-spy dump (unless `frames` is given) and emit its scalar locals."""
        if frames is None:
            frames, error = self._reader()
            if not frames:
                self.errors += 1
                self.last_error = error or "no frames"
                self.snapshot()
                return {}
        if self.script is None:
            found = script_of(frames)
            if found:
                self.script = found
                self._info["script"] = found
                self._write_session()
        values = values_from(frames)
        self._step += 1
        self.samples += 1
        self._last = values
        self.writer.emit(stream.KIND_SCALARS, {"step": self._step, "values": values})
        self.snapshot()
        return values

    def _alive(self) -> bool:
        return pid_alive(self.pid)

    def _handle_control(self) -> None:
        path = os.path.join(self.directory, "control.jsonl")
        try:
            with open(path, "rb") as handle:
                handle.seek(self._control_offset)
                data = handle.read()
        except OSError:
            return
        if not data:
            return
        self._control_offset += len(data)
        for raw in data.split(b"\n"):
            raw = raw.strip()
            if not raw:
                continue
            try:
                message = json.loads(raw.decode("utf-8", "replace"))
            except ValueError:
                continue
            if not isinstance(message, dict):
                continue
            action = message.get("action")
            if action == stream.CONTROL_SET_INTERVAL:
                try:
                    wanted = float(message.get("interval", self.interval))
                except (TypeError, ValueError):
                    continue
                if wanted == wanted:
                    self.interval = min(MAX_INTERVAL, max(MIN_INTERVAL, wanted))
            elif action == stream.CONTROL_STOP:
                self._request_stop()

    def _request_stop(self) -> None:
        """What Ctrl-C in the target's terminal would do: SIGINT, so it unwinds normally."""
        if os.name != "posix":
            self.writer.emit(stream.KIND_EVENT, {"event": "stop_unsupported",
                                                 "error": "cannot interrupt another process here"})
            return
        if self.pid == os.getpid():
            self.writer.emit(stream.KIND_EVENT, {"event": "stop_failed", "error": "that is this process"})
            return
        try:
            os.kill(self.pid, signal.SIGINT)
        except OSError as exc:
            self.writer.emit(stream.KIND_EVENT, {"event": "stop_failed",
                                                 "error": "%s: %s" % (type(exc).__name__, exc)})
            return
        self.writer.emit(stream.KIND_EVENT, {"event": "stop_requested"})
        self.snapshot({"stop_requested": True})

    # ------------------------------------------------------------------ lifecycle

    def start(self) -> None:
        self._thread = threading.Thread(target=self._run, name="pulse-attach", daemon=True)
        self._thread.start()

    def _run(self) -> None:
        while not self._stop.wait(self.interval):
            try:
                self._handle_control()
            except Exception as exc:
                self.last_error = "%s: %s" % (type(exc).__name__, exc)
            if not self._alive():
                self.writer.emit(stream.KIND_EVENT, {"event": "finished", "reason": "process exited"})
                self.snapshot({"finished": True})
                return
            try:
                self.sample_once()
            except Exception as exc:
                self.errors += 1
                self.last_error = "%s: %s" % (type(exc).__name__, exc)

    def stop(self) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join(timeout=2.0)
        self.writer.emit(stream.KIND_EVENT, {"event": "finished", "step": self._step, "reason": "detached"})
        self.writer.emit(stream.KIND_BYE, {})
        self.snapshot({"finished": True})
        try:
            self.writer.close()
        except Exception:
            pass


# ----------------------------------------------------------------------------- CLI


_USAGE = """\
usage: pulse attach --pid N [--interval S]

Attach to a Python training process that is already running, without restarting it.
Reads the process's local variables through py-spy (pip install py-spy) and writes
an ordinary Pulse run you can watch with `pulse watch`.

Options:
  --pid N        process id to attach to (required)
  --interval S   seconds between samples (default 1.0, min 0.2, max 60)
"""


def _fail(message: str) -> int:
    sys.stdout.write("[pulse] " + message + "\n")
    return 1


def attach_command(args: List[str]) -> int:
    """`pulse attach --pid N [--interval S]`."""
    pid: Optional[int] = None
    interval = DEFAULT_INTERVAL
    index = 0
    while index < len(args):
        token = args[index]
        if token in ("-h", "--help"):
            sys.stdout.write(_USAGE)
            return 0
        if token == "--pid" or token.startswith("--pid="):
            if "=" in token:
                raw = token.split("=", 1)[1]
            else:
                if index + 1 >= len(args):
                    return _fail("attach: --pid needs a process id")
                index += 1
                raw = args[index]
            try:
                pid = int(raw)
                if pid <= 0:
                    raise ValueError
            except ValueError:
                return _fail("attach: --pid needs a positive integer, got %r" % raw)
        elif token == "--interval" or token.startswith("--interval="):
            if "=" in token:
                raw = token.split("=", 1)[1]
            else:
                if index + 1 >= len(args):
                    return _fail("attach: --interval needs seconds")
                index += 1
                raw = args[index]
            try:
                interval = float(raw)
                if not (interval == interval) or interval <= 0:
                    raise ValueError
            except ValueError:
                return _fail("attach: --interval needs a positive number of seconds")
        else:
            return _fail("attach: unknown option %s (try `pulse attach --help`)" % token)
        index += 1
    if pid is None:
        sys.stdout.write(_USAGE)
        return 1
    if not pid_alive(pid):
        return _fail("attach: no running process with pid %d" % pid)
    pyspy = pyspy_path()
    if not pyspy:
        return _fail("attach needs py-spy to read another process's variables.\n"
                     "  Install it:  pip install py-spy\n"
                     "  Then run:    pulse attach --pid %d" % pid)
    threads, error = read_frames(pid, pyspy, non_interactive=True)
    if threads is None:
        low = (error or "").lower()
        if "sudo" in low or "password" in low or "permission" in low or "operation not permitted" in low:
            return _fail("attach cannot read pid %d without elevated rights (%s).\n"
                         "  Run:  sudo %s attach --pid %d" % (pid, error, os.path.basename(sys.argv[0] or "pulse"), pid))
        return _fail("attach could not read pid %d: %s" % (pid, error))
    if not has_user_frames(threads):
        return _fail("attach: pid %d has no Python function frame to read. py-spy only sees variables "
                     "inside functions; a training loop at module level keeps them in globals." % pid)
    values = values_from(threads)
    if not values:
        return _fail("attach: pid %d has no numeric local variables to record (only scalars are tracked "
                     "by attach)." % pid)
    script = script_of(threads)
    monitor = AttachedMonitor(pid, script=script, interval=interval, frames=threads)
    monitor.sample_once(threads)
    name = os.path.basename(script) if script else "pid %d" % pid
    sys.stdout.write("[pulse] attached to %s (pid %d)  ·  run %s  ·  %d value(s)\n"
                     % (name, pid, monitor.session_id, len(values)))
    sys.stdout.write("[pulse] sampling every %gs; Ctrl+C detaches (training keeps running).\n"
                     "        watch it: pulse watch %s\n" % (monitor.interval, monitor.session_id))
    sys.stdout.flush()
    monitor.start()
    try:
        while monitor._thread is not None and monitor._thread.is_alive():
            monitor._thread.join(0.2)
            if not monitor._alive() and not monitor._stop.is_set():
                # the sampler writes the final state when the target exits
                monitor._stop.wait(0.1)
    except KeyboardInterrupt:
        sys.stdout.write("\n[pulse] detached. Run %s stays on record: pulse watch %s\n"
                         % (monitor.session_id, monitor.session_id))
    finally:
        monitor.stop()
    return 0


# ----------------------------------------------------------------------------- quick helpers


def describe_readiness(pid: int) -> Dict[str, Any]:
    """Can this process be read, and if not, what is missing."""
    return {
        "pid": pid,
        "alive": pid_alive(pid),
        "pyspy": pyspy_path(),
        "needs_root": needs_root(),
        "ptrace_scope": ptrace_scope(),
        "platform": sys.platform,
    }


def latest_attached() -> Optional[str]:
    """The newest attached run's directory, if any."""
    base = os.path.join(os.path.dirname(stream.run_dir_for("x")), "")
    try:
        names = sorted(os.listdir(base), reverse=True)
    except OSError:
        return None
    for name in names:
        directory = os.path.join(base, name)
        session = read_json(os.path.join(directory, "session.json"), {}) or {}
        if session.get("attached"):
            return directory
    return None
