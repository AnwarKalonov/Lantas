"""The append-only spool between a training process and everything that reads it.

    training process (Monitor)                  CLI watcher / app server
    -------------------------                  -------------------------
    pulse.core.monitor  ---> <run dir>/events.jsonl ---> pulse.core.analysis

Why files and not sockets or shared memory:

* A file needs no connection, no handshake, no port. SSH, containers, Colab and
  Windows all behave the same.
* A reader can attach late, crash, or restart and still read from the start.
* The training process never blocks on a reader that is not there. Appending to a
  file does not fail when nobody is draining it.
* After the run the spool is the complete record: exactly what offline analysis
  and verification re-read.

The stream is lossy on purpose. The writer thread keeps a bounded queue. When the
disk falls behind, the oldest frames are dropped and the drop is recorded, so the
reader knows its view has a hole. Training speed wins over completeness.

A run directory::

    session.json     written once: script, pid, argv, cwd, start time, parent
    events.jsonl     append-only frames, one JSON object per line
    state.json       latest snapshot, atomically replaced (open in O(1))
    control.jsonl    the other direction: reader -> monitor requests
"""
from __future__ import annotations

import json
import os
import queue
import threading
import time
from typing import Any, Dict, Iterator, List, Optional, Tuple

from .util import (atomic_write_json, ensure_dir, new_session_id, pid_alive, read_json,
                   runs_dir)

FORMAT_VERSION = 3

KIND_HELLO = "hello"
KIND_SCALARS = "scalars"
KIND_TENSOR = "tensor"
KIND_EVENT = "event"
KIND_DROP = "drop"
KIND_BYE = "bye"

CONTROL_PAUSE = "pause"
CONTROL_RESUME = "resume"
CONTROL_STOP = "stop"
CONTROL_SET_INTERVAL = "set_interval"
CONTROL_PROBE = "probe"
CONTROL_TRACK = "track"
CONTROL_UNTRACK = "untrack"

_DEFAULT_QUEUE_FRAMES = 8192
_DEFAULT_FLUSH_SECONDS = 0.15


class _Flush:
    __slots__ = ("event",)

    def __init__(self) -> None:
        self.event = threading.Event()


class _Stop:
    __slots__ = ()


_STOP = _Stop()


# ----------------------------------------------------------------------------- writing


class StreamWriter:
    """The training-process end. Every public method is safe on the hot path.

    ``emit`` builds a small dict, puts it on a bounded queue and returns. JSON
    encoding and file IO happen on a daemon thread.
    """

    def __init__(self, directory: str, *, max_frames: int = _DEFAULT_QUEUE_FRAMES,
                 flush_seconds: float = _DEFAULT_FLUSH_SECONDS) -> None:
        self.directory = os.path.abspath(directory)
        ensure_dir(self.directory)
        self.path = os.path.join(self.directory, "events.jsonl")
        self.flush_seconds = flush_seconds
        self._queue: "queue.Queue[Any]" = queue.Queue(maxsize=max(16, int(max_frames)))
        self._dropped = 0
        self._closed = False
        self._lock = threading.Lock()
        self._thread = threading.Thread(target=self._run, name="pulse-stream-writer", daemon=True)
        self._thread.start()

    def emit(self, kind: str, payload: Optional[Dict[str, Any]] = None) -> bool:
        if self._closed:
            return False
        frame = dict(payload) if payload else {}
        frame["k"] = kind
        frame.setdefault("ts", time.time())
        try:
            self._queue.put_nowait(frame)
            return True
        except queue.Full:
            pass
        # Drop the oldest frame to make room. Never block the caller.
        try:
            self._queue.get_nowait()
            self._dropped += 1
        except queue.Empty:
            pass
        try:
            self._queue.put_nowait(frame)
            return True
        except queue.Full:
            self._dropped += 1
            return False

    def _write(self, handle: Any, frames: List[Dict[str, Any]]) -> None:
        if self._dropped:
            dropped, self._dropped = self._dropped, 0
            frames = [{"k": KIND_DROP, "dropped": dropped, "ts": time.time()}] + frames
        blob = "".join(json.dumps(f, ensure_ascii=False, default=str) + "\n" for f in frames)
        handle.write(blob)
        handle.flush()

    def _run(self) -> None:
        handle = None
        try:
            while True:
                try:
                    first = self._queue.get(timeout=self.flush_seconds)
                except queue.Empty:
                    if handle is not None and self._dropped:
                        try:
                            self._write(handle, [])
                        except Exception:
                            pass
                    continue
                if first is _STOP:
                    break
                if isinstance(first, _Flush):
                    self._flush_now(handle)
                    first.event.set()
                    continue
                batch: List[Dict[str, Any]] = [first]
                stop = False
                deadline = time.monotonic() + 0.05
                while len(batch) < 256 and time.monotonic() < deadline:
                    try:
                        nxt = self._queue.get_nowait()
                    except queue.Empty:
                        break
                    if nxt is _STOP:
                        stop = True
                        break
                    if isinstance(nxt, _Flush):
                        if handle is None:
                            try:
                                handle = self._open()
                            except OSError:
                                handle = None
                        if handle is not None:
                            try:
                                self._write(handle, batch)
                                batch = []
                            except Exception:
                                handle = None
                        nxt.event.set()
                        continue
                    batch.append(nxt)
                if batch:
                    if handle is None:
                        try:
                            handle = self._open()
                        except OSError:
                            handle = None
                    if handle is not None:
                        try:
                            self._write(handle, batch)
                        except Exception:
                            try:
                                handle.close()
                            except Exception:
                                pass
                            handle = None
                if stop:
                    break
        finally:
            if handle is not None:
                try:
                    self._flush_now(handle)
                    handle.close()
                except Exception:
                    pass
            # Release anyone still waiting on a flush.
            while True:
                try:
                    item = self._queue.get_nowait()
                except queue.Empty:
                    break
                if isinstance(item, _Flush):
                    item.event.set()

    def _open(self):
        return open(self.path, "a", encoding="utf-8")

    def _flush_now(self, handle: Any) -> None:
        if handle is None:
            return
        try:
            if self._dropped:
                self._write(handle, [])
            handle.flush()
            try:
                os.fsync(handle.fileno())
            except OSError:
                pass
        except Exception:
            pass

    def flush(self, timeout: float = 5.0) -> bool:
        if self._closed:
            return True
        marker = _Flush()
        try:
            self._queue.put_nowait(marker)
        except queue.Full:
            return False
        return marker.event.wait(timeout)

    def close(self, timeout: float = 10.0) -> None:
        if self._closed:
            return
        self.flush(timeout)
        self._closed = True
        try:
            self._queue.put(_STOP, timeout=1.0)
        except queue.Full:
            pass
        self._thread.join(timeout=timeout)


# ----------------------------------------------------------------------------- reading


class StreamReader:
    """Incremental reader for a run's ``events.jsonl``. Returns only new frames."""

    def __init__(self, directory: str) -> None:
        self.directory = os.path.abspath(directory)
        self.path = os.path.join(self.directory, "events.jsonl")
        self._offset = 0
        self._partial = b""

    def reset(self) -> None:
        self._offset = 0
        self._partial = b""

    def poll(self) -> List[Dict[str, Any]]:
        try:
            size = os.path.getsize(self.path)
        except OSError:
            return []
        if size < self._offset + len(self._partial):
            # The spool was truncated or replaced: start over.
            self._offset = 0
            self._partial = b""
        try:
            with open(self.path, "rb") as handle:
                handle.seek(self._offset)
                data = handle.read()
        except OSError:
            return []
        if not data:
            return []
        self._offset += len(data)
        buffer = self._partial + data
        lines = buffer.split(b"\n")
        self._partial = lines.pop()
        frames: List[Dict[str, Any]] = []
        for raw in lines:
            raw = raw.strip()
            if not raw:
                continue
            try:
                frame = json.loads(raw.decode("utf-8", "replace"))
            except ValueError:
                continue
            if isinstance(frame, dict):
                frames.append(frame)
        return frames

    def follow(self, interval: float = 0.25) -> Iterator[List[Dict[str, Any]]]:
        while True:
            frames = self.poll()
            if frames:
                yield frames
            time.sleep(interval)

    def session(self) -> Dict[str, Any]:
        data = read_json(os.path.join(self.directory, "session.json"), {})
        return data if isinstance(data, dict) else {}

    def state(self) -> Dict[str, Any]:
        data = read_json(os.path.join(self.directory, "state.json"), {})
        return data if isinstance(data, dict) else {}


def send_control(directory: str, message: Dict[str, Any]) -> bool:
    """Append a control request to the run's control.jsonl. Best effort."""
    try:
        ensure_dir(directory)
        path = os.path.join(directory, "control.jsonl")
        line = json.dumps(dict(message, ts=time.time()), ensure_ascii=False) + "\n"
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(line)
        return True
    except OSError:
        return False


# ----------------------------------------------------------------------------- run registry (filesystem)


def run_dir_for(session_id: str) -> str:
    return os.path.join(runs_dir(), session_id)


def list_run_dirs() -> List[str]:
    """Every run directory under PULSE_HOME/runs, newest first."""
    base = runs_dir()
    try:
        names = os.listdir(base)
    except OSError:
        return []
    found: List[Tuple[float, str]] = []
    for name in names:
        directory = os.path.join(base, name)
        if not os.path.isdir(directory):
            continue
        session = read_json(os.path.join(directory, "session.json"), None)
        if not isinstance(session, dict):
            continue
        found.append((float(session.get("started") or 0.0), directory))
    found.sort(reverse=True)
    return [directory for _started, directory in found]


def find_run(ref: Optional[str]) -> Optional[str]:
    """Resolve a run reference: full id, unique id prefix, 'latest', or a directory path."""
    ref = (ref or "").strip()
    if ref and os.path.isdir(ref) and os.path.isfile(os.path.join(ref, "session.json")):
        return os.path.abspath(ref)
    dirs = list_run_dirs()
    if not dirs:
        return None
    if ref in ("", "latest", "last"):
        return dirs[0]
    base = runs_dir()
    candidate = os.path.join(base, ref)
    if os.path.isdir(candidate) and os.path.isfile(os.path.join(candidate, "session.json")):
        return candidate
    matches = [d for d in dirs if os.path.basename(d).startswith(ref)]
    if len(matches) == 1:
        return matches[0]
    if len(matches) > 1:
        # Prefer an exact suffix/contains match to break ties deterministically.
        exact = [d for d in matches if os.path.basename(d) == ref]
        return exact[0] if exact else matches[0]
    return None


def resolve_session_id(ref: Optional[str]) -> Optional[str]:
    directory = find_run(ref)
    if directory is None:
        return None
    return os.path.basename(directory)


def prune_runs(keep_days: int = 30) -> int:
    """Delete finished runs older than keep_days. Returns how many were removed."""
    import shutil

    cutoff = time.time() - keep_days * 86400
    removed = 0
    for directory in list_run_dirs():
        session = read_json(os.path.join(directory, "session.json"), {}) or {}
        state = read_json(os.path.join(directory, "state.json"), {}) or {}
        started = float(session.get("started") or 0.0)
        live = bool(session.get("pid")) and pid_alive(session.get("pid")) and not state.get("finished")
        if live or started >= cutoff:
            continue
        try:
            shutil.rmtree(directory, ignore_errors=True)
            removed += 1
        except OSError:
            continue
    return removed
