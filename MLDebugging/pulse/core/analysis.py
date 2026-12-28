"""Session analysis: folds spool frames into histories, findings, tensors and reports.

One class, ``SessionAnalysis``, reads a run directory incrementally. It is used
by the CLI live watcher, the offline ``pulse analyze`` command, verification and
the app server, so every surface sees the same numbers.

It keeps:

* histories per scalar variable (values, step, timestamp), deduplicated with the
  monitor's ``repeats`` rule (a value read again as the same object is not a new
  reading, unless it is a counter/LR/constant sampled at a new step);
* a ``DetectionEngine`` fed on a throttle (at most every 0.15 s live, so a burst
  of frames costs one detection pass);
* tensor metadata and statistics time series (locals probed on CPU, explicit
  probes, and torch layer hook act/grad streams);
* events: crash, non-finite tripwires, "where the time goes" profile, lifecycle.
"""
from __future__ import annotations

import bisect
import math
import os
import re
import threading
import time
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

from .detect import (CRITICAL, INFO, WARNING, _SEVERITY_ORDER, DetectionEngine, enrich_finding,
                     is_validation, looks_like_loss, looks_like_lr, looks_like_metric,
                     looks_like_norm, looks_like_score)
from .stream import StreamReader, find_run, list_run_dirs, run_dir_for
from .util import (VERSION, color_enabled, fmt_clock, fmt_duration, fmt_num, fmt_time, paint,
                   pid_alive, read_json, resolve_sensitivity, style_severity)

MAX_HISTORY = 4000
MAX_TENSOR_PROBES = 300
MAX_STORED_EVENTS = 300
MAX_POINTS = 420

# "Where the time goes" profile: the last few `where` events (about the last two
# minutes) are what the time-sink check reads, as in Pulse 2.0's brain.
WHERE_WINDOWS = 4
TIME_SINK_SHARE = 0.5
TIME_SINK_MIN_SECONDS = 60.0
# What a stack sampled while waiting is inside: the library function at the top of the
# stack, or a sleep called from the user's line (a C call leaves no Python frame).
_WAIT_FUNCTIONS = frozenset({
    "wait", "get", "select", "poll", "recv", "recv_bytes", "_recv", "_recv_bytes", "_poll", "acquire",
    "sleep", "readinto", "read", "accept", "join", "_wait_for_tstate_lock", "_try_get_data", "_get_data",
})
_SLEEP_CALL_RE = re.compile(r"\bsleep\s*\(")


def _as_number(value: Any) -> Optional[float]:
    if isinstance(value, bool) or isinstance(value, (str, bytes, bytearray)):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(value)
    except Exception:
        return None


def series_role(name: str) -> Dict[str, bool]:
    return {
        "loss": bool(looks_like_loss(name)),
        "metric": bool(looks_like_metric(name)),
        "score": bool(looks_like_score(name)),
        "norm": bool(looks_like_norm(name)),
        "lr": bool(looks_like_lr(name)),
        "validation": bool(is_validation(name)),
    }


def downsample_points(xs: Sequence[Any], ys: Sequence[float], target: int = MAX_POINTS) -> List[List[Any]]:
    """Downsample (x, y) pairs, preserving the first/last and every bucket's extremes."""
    n = len(ys)
    if n == 0:
        return []
    if n <= target:
        return [[xs[i], ys[i]] for i in range(n)]
    buckets = max(1, target // 4)
    size = n / float(buckets)
    picked = {0, n - 1}
    for b in range(buckets):
        lo = int(b * size)
        hi = min(n, max(lo + 1, int((b + 1) * size)))
        if lo >= n:
            break
        lo_idx, hi_idx = lo, hi - 1
        low_i, high_i = lo_idx, lo_idx
        for i in range(lo_idx, hi_idx + 1):
            value = ys[i]
            if value < ys[low_i] or (value != value and ys[low_i] == ys[low_i]):
                low_i = i
            if value > ys[high_i] or (value != value and ys[high_i] == ys[high_i]):
                high_i = i
        picked.update((lo_idx, hi_idx, low_i, high_i))
    return [[xs[i], ys[i]] for i in sorted(picked)]


class SessionAnalysis:
    """Incremental analysis of one run directory."""

    def __init__(self, directory: Optional[str] = None, *, session_id: Optional[str] = None,
                 sensitivity: Any = None, autoload: bool = True) -> None:
        if directory is None and session_id:
            directory = run_dir_for(session_id)
        if directory is not None and not os.path.isdir(directory):
            resolved = find_run(directory)
            if resolved:
                directory = resolved
        self.directory = os.path.abspath(directory) if directory else None
        if self.directory is None or not os.path.isdir(self.directory):
            raise FileNotFoundError(f"no Pulse run found at {directory!r}")
        self.session_id = os.path.basename(self.directory)
        self.reader = StreamReader(self.directory)
        self.session: Dict[str, Any] = self.reader.session()
        self.state: Dict[str, Any] = self.reader.state()
        self.sensitivity = resolve_sensitivity(sensitivity)
        self.engine = DetectionEngine(sensitivity=self.sensitivity)
        self.histories: Dict[str, List[float]] = {}
        self.steps: Dict[str, List[Any]] = {}
        self.times: Dict[str, List[float]] = {}
        self.latest: Dict[str, float] = {}
        self.counts: Dict[str, int] = {}
        self.tensor_meta: Dict[str, Dict[str, Any]] = {}
        self.tensor_stats: Dict[str, List[Tuple[Any, Dict[str, Any], float]]] = {}
        self.events: List[Dict[str, Any]] = []
        self.crash: Optional[Dict[str, Any]] = None
        self.findings: Dict[Tuple[str, str], Dict[str, Any]] = {}
        self.cleared: Dict[Tuple[str, str], Dict[str, Any]] = {}
        self.timeline: List[Dict[str, Any]] = []
        self.raised_total = 0
        self.cleared_total = 0
        self.where: Dict[Tuple[str, int, str], Dict[str, Any]] = {}
        self.cost: Dict[str, Any] = dict(self.state.get("cost") or {})
        self.frames_read = 0
        self.dropped = 0
        self.first_ts: Optional[float] = None
        self.last_ts: Optional[float] = None
        self.finished = bool(self.state.get("finished"))
        self.stop_requested = bool(self.state.get("stop_requested"))
        self.crashed_flag = bool(self.state.get("crashed"))
        self.ended_at: Optional[float] = None
        self.last_step: Any = self.state.get("step", 0)
        self._last_detect_ts = 0.0
        self._new_readings = 0
        self._dirty = False
        self._lock = threading.RLock()
        self._finalized = False
        if autoload:
            self.refresh()

    # ------------------------------------------------------------------ reading

    def refresh(self) -> bool:
        """Read new frames. Returns True when anything changed."""
        with self._lock:
            new_frames = self.reader.poll()
            state = self.reader.state()
            if state:
                changed = (state.get("finished") != self.finished
                           or state.get("crashed") != self.crashed_flag
                           or state.get("stop_requested") != self.stop_requested)
                self.state = state
                if state.get("finished"):
                    self.finished = True
                if state.get("crashed"):
                    self.crashed_flag = True
                if state.get("stop_requested"):
                    self.stop_requested = True
                if state.get("cost"):
                    self.cost = dict(state["cost"])
                if new_frames or changed:
                    self._dirty = True
            if new_frames:
                self.ingest(new_frames)
            return bool(new_frames)

    def ingest(self, frames: Iterable[Dict[str, Any]]) -> None:
        with self._lock:
            for frame in frames:
                self.frames_read += 1
                try:
                    ts = float(frame.get("ts") or time.time())
                except (TypeError, ValueError):
                    ts = time.time()
                if self.first_ts is None:
                    self.first_ts = ts
                self.last_ts = ts if self.last_ts is None else max(self.last_ts, ts)
                kind = frame.get("k")
                if kind == "scalars":
                    self._ingest_scalars(frame, ts)
                elif kind == "tensor":
                    self._ingest_tensor(frame, ts)
                elif kind == "event":
                    self._ingest_event(frame, ts)
                elif kind == "drop":
                    try:
                        self.dropped += int(frame.get("dropped") or 0)
                    except (TypeError, ValueError):
                        pass
                elif kind == "hello":
                    if not self.session.get("started") and frame.get("started"):
                        self.session["started"] = frame["started"]

    def _ingest_scalars(self, frame: Dict[str, Any], ts: float) -> None:
        step = frame.get("step")
        if isinstance(step, (int, float)) and not isinstance(step, bool):
            self.last_step = step
        values = frame.get("values") or {}
        repeats = set(frame.get("repeats") or [])
        for name, raw in values.items():
            number = _as_number(raw)
            if number is None:
                continue
            self.latest[name] = number
            if name in repeats and name in self.histories:
                continue
            history = self.histories.setdefault(name, [])
            history.append(number)
            self.steps.setdefault(name, []).append(step if isinstance(step, (int, float)) else len(history) - 1)
            self.times.setdefault(name, []).append(ts)
            if len(history) > MAX_HISTORY:
                del history[: len(history) - MAX_HISTORY]
                del self.steps[name][: len(self.steps[name]) - MAX_HISTORY]
                del self.times[name][: len(self.times[name]) - MAX_HISTORY]
            self.counts[name] = self.counts.get(name, 0) + 1
            self._new_readings += 1
            self._dirty = True
        self.maybe_detect(ts)

    def _ingest_tensor(self, frame: Dict[str, Any], ts: float) -> None:
        name = frame.get("name")
        if not name:
            return
        meta = self.tensor_meta.setdefault(name, {})
        for key in ("shape", "dtype", "device", "numel", "backend", "requires_grad"):
            if frame.get(key) is not None:
                meta[key] = frame[key]
        stats = frame.get("stats")
        if isinstance(stats, dict) and stats:
            clean = {k: v for k, v in stats.items() if isinstance(v, (int, float, bool))}
            probes = self.tensor_stats.setdefault(name, [])
            probes.append((frame.get("step"), clean, ts))
            if len(probes) > MAX_TENSOR_PROBES:
                del probes[: len(probes) - MAX_TENSOR_PROBES]
            self._dirty = True
            self.maybe_detect(ts)

    def _ingest_event(self, frame: Dict[str, Any], ts: float) -> None:
        event = frame.get("event")
        if event == "crash":
            self.crash = {
                "type": frame.get("type"), "message": frame.get("message"),
                "file": frame.get("file"), "line": frame.get("line"),
                "function": frame.get("function"), "code": frame.get("code"),
                "traceback": frame.get("traceback"), "values": frame.get("values") or {},
                "step": frame.get("step"), "ts": ts,
            }
            self.crashed_flag = True
            self._dirty = True
        elif event == "where":
            seconds = float(frame.get("seconds") or 0.0)
            total = int(frame.get("samples") or 0)
            for line in frame.get("lines") or []:
                filename = line.get("file") or ""
                try:
                    lineno = int(line.get("line") or 0)
                except (TypeError, ValueError):
                    lineno = 0
                inside = line.get("inside") or ""
                key = (filename, lineno, inside)
                entry = self.where.setdefault(key, {
                    "file": filename, "line": lineno, "inside": inside,
                    "code": line.get("code") or "", "count": 0, "samples": 0, "seconds": 0.0,
                })
                count = int(line.get("count") or 0)
                entry["count"] += count
                entry["samples"] += total
                if total:
                    entry["seconds"] += seconds * (count / float(total))
        elif event == "finished":
            self.finished = True
            self.ended_at = self.ended_at or ts
            if isinstance(frame.get("cost"), dict):
                self.cost = dict(frame["cost"])
        elif event == "stop_requested":
            self.stop_requested = True
        stored = {k: v for k, v in frame.items() if k not in ("traceback",)}
        if event == "crash" and isinstance(frame.get("traceback"), str):
            stored["traceback"] = frame["traceback"][-1200:]
        self.events.append(stored)
        if len(self.events) > MAX_STORED_EVENTS:
            # keep lifecycle events, drop the oldest chatter
            self.events = self.events[-MAX_STORED_EVENTS:]

    # ------------------------------------------------------------------ detection

    def _tensor_inputs(self) -> Dict[str, Dict[str, Any]]:
        out: Dict[str, Dict[str, Any]] = {}
        for name, probes in self.tensor_stats.items():
            if not probes:
                continue
            meta = self.tensor_meta.get(name, {})
            latest_stats = probes[-1][1]
            out[name] = {
                "shape": meta.get("shape"), "dtype": meta.get("dtype"), "device": meta.get("device"),
                "numel": meta.get("numel"), "stats": latest_stats,
                "history": [p[1] for p in probes[-12:]], "probes": len(probes),
            }
        return out

    def maybe_detect(self, ts: Optional[float] = None, force: bool = False) -> None:
        if not self._dirty and not force:
            return
        now = ts if ts is not None else time.time()
        if not force and (now - self._last_detect_ts) < 0.15 and self._new_readings < 25:
            return
        with self._lock:
            if not self._dirty and not force:
                return
            self._dirty = False
            self._last_detect_ts = now
            self._new_readings = 0
            try:
                result = self.engine.update(self.histories, step=self.last_step,
                                            tensor_stats=self._tensor_inputs(), counts=self.counts)
            except Exception as exc:
                self.engine.last_error = f"update: {type(exc).__name__}: {exc}"
                return
            stamp = time.time()
            for finding in result.get("raised", []):
                data = finding.to_dict()
                data["active"] = True
                self.findings[finding.key] = data
                self.cleared.pop(finding.key, None)
                self.raised_total += 1
                self.timeline.append({"t": stamp, "action": "raised", "check": finding.check,
                                      "variable": finding.variable, "severity": finding.severity,
                                      "message": finding.message})
            for finding in result.get("cleared", []):
                self.findings.pop(finding.key, None)
                # A finding that stops firing is kept: a spike that happened mid-run is
                # evidence about the run even after the condition no longer holds.
                data = finding.to_dict()
                data["active"] = False
                data["cleared_at"] = stamp
                data["cleared_step"] = self.last_step
                self.cleared[finding.key] = data
                self.cleared_total += 1
                self.timeline.append({"t": stamp, "action": "cleared", "check": finding.check,
                                      "variable": finding.variable, "severity": finding.severity,
                                      "message": finding.message})
            for key, finding in self.engine.active.items():
                self.findings[key] = finding.to_dict()
            for key in list(self.findings):
                if key not in self.engine.active:
                    self.findings.pop(key, None)
            if len(self.timeline) > 200:
                self.timeline = self.timeline[-200:]

    def finalize(self) -> None:
        if self._finalized:
            return
        self.refresh()
        self.maybe_detect(force=True)
        self._finalized = True

    # ------------------------------------------------------------------ status

    def status(self) -> str:
        if self.crash or self.crashed_flag:
            return "crashed"
        if self.finished:
            return "stopped" if (self.stop_requested or self.state.get("stop_requested")) else "finished"
        pid = self.session.get("pid")
        if pid and not pid_alive(pid):
            return "ended"
        if not self.frames_read and not self.session:
            return "starting"
        return "live"

    def duration(self) -> float:
        started = float(self.session.get("started") or self.first_ts or 0.0)
        if not started:
            return 0.0
        current = self.status()
        if current in ("finished", "crashed", "stopped", "ended"):
            end = self.ended_at or self.last_ts or time.time()
        else:
            end = time.time()
        return max(0.0, end - started)

    def effective_step(self) -> Any:
        if isinstance(self.last_step, (int, float)) and not isinstance(self.last_step, bool) and self.last_step:
            return self.last_step
        counts = [len(h) for h in self.histories.values()]
        return max(counts) if counts else 0

    # ------------------------------------------------------------------ findings & verdict

    def _supplementary_findings(self) -> List[Dict[str, Any]]:
        """Findings that need step-aligned access to two series (the engine sees values only).

        A validation loss that equals the training loss at the same step is not a
        coincidence: it is the training value copied into the validation variable.
        """
        extra: List[Dict[str, Any]] = []
        trains = [n for n in self.histories if looks_like_loss(n) and not is_validation(n)]
        vals = [n for n in self.histories if looks_like_loss(n) and is_validation(n)]
        strip = ("val", "valid", "validation", "eval", "evaluation", "test", "dev", "train", "training")
        for val in vals:
            vstem = "_".join(t for t in val.lower().replace("/", "_").split("_") if t and t not in strip)
            train = None
            for cand in sorted(trains):
                cstem = "_".join(t for t in cand.lower().replace("/", "_").split("_") if t and t not in strip)
                if cstem == vstem or (cstem in ("", "loss") and vstem in ("", "loss")) or cand in ("loss", "train_loss"):
                    train = cand
                    break
            if not train:
                continue
            # Compare the last validation readings with the training curve at the same step.
            # Sampling is asynchronous, so the training value is interpolated between the two
            # readings that bracket the validation step.
            train_steps: List[float] = []
            train_vals: List[float] = []
            for step, value in zip(self.steps.get(train) or [], self.histories.get(train) or []):
                if isinstance(step, (int, float)):
                    train_steps.append(float(step))
                    train_vals.append(value)
            pairs = [(float(step), value) for step, value in
                     zip(self.steps.get(val) or [], self.histories.get(val) or [])
                     if isinstance(step, (int, float))][-24:]
            if len(pairs) < 5 or len(train_steps) < 3:
                continue
            errors: List[float] = []
            for step, value in pairs:
                if step < train_steps[0] - 1 or step > train_steps[-1] + 1:
                    continue
                j = bisect.bisect_left(train_steps, step)
                if j < len(train_steps) and abs(train_steps[j] - step) < 1e-9:
                    expected = train_vals[j]
                elif j <= 0:
                    expected = train_vals[0]
                elif j >= len(train_steps):
                    expected = train_vals[-1]
                else:
                    x0, x1 = train_steps[j - 1], train_steps[j]
                    v0, v1 = train_vals[j - 1], train_vals[j]
                    weight = (step - x0) / (x1 - x0) if x1 > x0 else 0.0
                    expected = v0 + (v1 - v0) * weight
                errors.append(abs(value - expected) / max(abs(value), abs(expected), 1e-12))
            if len(errors) >= 5:
                errors.sort()
                median_error = errors[len(errors) // 2]
                matches = sum(1 for error in errors if error <= 0.02)
                if matches / float(len(errors)) >= 0.8 and median_error <= 0.01:
                    checked = len(errors)
                    variable = f"{val} vs {train}"
                    extra.append(enrich_finding({
                        "check": "mirrored_metric", "variable": variable, "severity": WARNING,
                        "message": f"{val} tracks {train} within {100 * median_error:.1f}% (median) on "
                                   f"{matches} of the last {checked} evaluations: the validation value looks like "
                                   f"a copy of the training value, not a measurement on validation data",
                        "step": self.last_step, "values": {"close": matches, "checked": checked,
                                                          "median_error": median_error},
                        "confidence": 0.85, "first_seen": self.times.get(val, [time.time()])[0],
                        "last_seen": self.times.get(val, [time.time()])[-1], "count": matches,
                    }))
        extra.extend(self._time_sink_findings())
        return extra

    @staticmethod
    def _is_wait(line: Dict[str, Any]) -> bool:
        inside = str(line.get("inside") or "")
        if inside and inside.rsplit(":", 1)[-1] in _WAIT_FUNCTIONS:
            return True
        return not inside and bool(_SLEEP_CALL_RE.search(str(line.get("code") or "")))

    def _time_sink_findings(self) -> List[Dict[str, Any]]:
        """One line of the training loop holds most of the sampled wait time.

        Built from the monitor's `where` profile, the same way Pulse 2.0's brain did:
        a wait (a sleep, a lock, a queue, a socket) in the user's own loop is a warning;
        the same wait inside a library is the run being input-bound, so it is only info.
        """
        windows = [e for e in self.events if isinstance(e, dict) and e.get("event") == "where"]
        windows = windows[-WHERE_WINDOWS:]
        if not windows:
            return []
        recent_seconds = sum(float(w.get("seconds") or 0.0) for w in windows)
        recent_samples = sum(int(w.get("samples") or 0) for w in windows)
        if recent_seconds < TIME_SINK_MIN_SECONDS or recent_samples < 40:
            return []
        merged: Dict[Tuple[str, int, str], Dict[str, Any]] = {}
        for window in windows:
            for line in window.get("lines") or []:
                if not isinstance(line, dict):
                    continue
                try:
                    lineno = int(line.get("line") or 0)
                except (TypeError, ValueError):
                    lineno = 0
                key = (str(line.get("file") or ""), lineno, str(line.get("inside") or ""))
                entry = merged.setdefault(key, dict(line, count=0))
                entry["count"] += int(line.get("count") or 0)
                if line.get("code"):
                    entry["code"] = line.get("code")
        top = max(merged.values(), key=lambda line: int(line.get("count") or 0), default=None)
        if top is None:
            return []
        count = int(top.get("count") or 0)
        if not self._is_wait(top) or count < TIME_SINK_SHARE * recent_samples:
            return []
        share = count / float(recent_samples) if recent_samples else 0.0
        where = f"{os.path.basename(str(top.get('file') or ''))}:{int(top.get('line') or 0)}"
        code = f"`{top.get('code') or '?'}`"
        if top.get("inside"):
            message = (f"the training thread spent {share:.0%} of the last {recent_seconds / 60:.0f} min "
                       f"waiting at {where} {code}, inside {top['inside']} (I/O or a queue, not "
                       f"computation): that line sets the run's pace")
        else:
            message = (f"the training thread spent {share:.0%} of the last {recent_seconds / 60:.0f} min "
                       f"sleeping at {where} {code}: that line sets the run's pace")
        severity = INFO if top.get("inside") else WARNING
        stamp = time.time()
        return [enrich_finding({
            "check": "time_sink", "variable": where, "severity": severity, "message": message,
            "step": self.last_step,
            "values": {"share": round(share, 3), "code": top.get("code"),
                       "inside": top.get("inside"), "seconds": round(recent_seconds, 1)},
            "confidence": round(min(0.95, share), 2), "first_seen": stamp, "last_seen": stamp,
            "count": len(windows),
        })]

    def all_findings(self) -> List[Dict[str, Any]]:
        items = [dict(f) for f in self.findings.values()]
        items.extend(self._supplementary_findings())
        if self.crash:
            crash = self.crash
            location = ""
            if crash.get("file"):
                location = f" at {os.path.basename(crash['file'])}:{crash.get('line')}"
            message = f"{crash.get('type')}: {crash.get('message')}{location}"
            items.append(enrich_finding({
                "check": "crash", "variable": crash.get("type") or "exception",
                "severity": CRITICAL, "message": message, "step": crash.get("step"),
                "values": {"type": crash.get("type"), "file": crash.get("file"),
                           "line": crash.get("line"), "code": crash.get("code"),
                           **(crash.get("values") or {})},
                "confidence": 1.0, "first_seen": crash.get("ts"), "last_seen": crash.get("ts"),
                "count": 1,
            }))
        items.sort(key=lambda f: (_SEVERITY_ORDER.get(f.get("severity"), 9), -float(f.get("confidence") or 0)))
        return items

    def severity_counts(self, findings: Optional[List[Dict[str, Any]]] = None) -> Dict[str, int]:
        counts = {"critical": 0, "warning": 0, "info": 0}
        for finding in findings if findings is not None else self.all_findings():
            severity = finding.get("severity")
            if severity in counts:
                counts[severity] += 1
        return counts

    def verdict(self) -> Dict[str, str]:
        status = self.status()
        findings = self.all_findings()
        counts = self.severity_counts(findings)
        if status == "crashed" and self.crash:
            location = ""
            if self.crash.get("file"):
                location = f" ({os.path.basename(self.crash['file'])}:{self.crash.get('line')})"
            return {"level": "crashed", "title": f"Run crashed: {self.crash.get('type')}",
                    "detail": f"{self.crash.get('message')}{location}"}
        if counts["critical"]:
            top = next(f for f in findings if f["severity"] == CRITICAL)
            return {"level": "critical", "title": f"{counts['critical']} critical issue"
                    + ("s" if counts["critical"] != 1 else "") + " found",
                    "detail": top["message"]}
        if counts["warning"]:
            top = next(f for f in findings if f["severity"] == WARNING)
            return {"level": "warning", "title": f"{counts['warning']} warning"
                    + ("s" if counts["warning"] != 1 else "") + " found",
                    "detail": top["message"]}
        if counts["info"]:
            top = findings[0]
            return {"level": "info", "title": f"{counts['info']} note"
                    + ("s" if counts["info"] != 1 else ""), "detail": top["message"]}
        if status in ("finished", "stopped", "ended"):
            if self.frames_read == 0:
                return {"level": "info", "title": "No readings were recorded",
                        "detail": "Pulse started but saw no numeric values. Check that the script ran a training loop."}
            return {"level": "ok", "title": "Healthy run",
                    "detail": f"No anomalies across {len(self.histories)} tracked series and {self.frames_read} frames."}
        return {"level": "ok", "title": "Training looks healthy so far",
                "detail": f"Watching {len(self.histories)} series" + (f", step {self.effective_step()}" if self.effective_step() else "") + "."}

    # ------------------------------------------------------------------ snapshot

    def _series_points(self, name: str, target: int = MAX_POINTS) -> List[List[Any]]:
        values = self.histories.get(name) or []
        steps = self.steps.get(name) or []
        if not values:
            return []
        monotonic = all(isinstance(s, (int, float)) for s in steps) and all(
            steps[i] <= steps[i + 1] for i in range(len(steps) - 1))
        xs = list(steps) if monotonic and len(steps) == len(values) else list(range(len(values)))
        return downsample_points(xs, values, target)

    def snapshot(self, target: int = MAX_POINTS) -> Dict[str, Any]:
        self.refresh()
        status = self.status()
        findings = self.all_findings()
        counts = self.severity_counts(findings)
        started = float(self.session.get("started") or self.first_ts or 0.0)
        series: Dict[str, Any] = {}
        for name, values in self.histories.items():
            if not values:
                continue
            finite = [v for v in values if v == v]
            series[name] = {
                "role": series_role(name),
                "points": self._series_points(name, target),
                "first": values[0], "last": values[-1],
                "min": min(finite) if finite else None, "max": max(finite) if finite else None,
                "n": len(values),
            }
        tensors: List[Dict[str, Any]] = []
        for name, meta in self.tensor_meta.items():
            probes = self.tensor_stats.get(name) or []
            latest_stats = probes[-1][1] if probes else {}
            metric_series: Dict[str, List[List[Any]]] = {}
            if probes:
                xs = [p[0] if isinstance(p[0], (int, float)) else i for i, p in enumerate(probes)]
                for metric in ("l2", "std", "zero_frac", "abs_mean", "mean", "max"):
                    if all(metric in p[1] for p in probes[-MAX_TENSOR_PROBES:]):
                        ys: List[float] = []
                        for p in probes:
                            value = p[1].get(metric)
                            ys.append(float(value) if isinstance(value, (int, float)) else float("nan"))
                        metric_series[metric] = downsample_points(xs, ys, 240)
            tokens = name.replace("/", ".").split(".")
            if "grad" in tokens or name.endswith((".grad", "_grad")):
                role = "grad"
            elif "act" in tokens or "activation" in tokens or name.endswith((".act", "_act")):
                role = "act"
            else:
                role = "tensor"
            tensors.append({
                "name": name, "shape": meta.get("shape"), "dtype": meta.get("dtype"),
                "device": meta.get("device"), "numel": meta.get("numel"), "role": role,
                "stats": latest_stats, "probes": len(probes), "series": metric_series,
            })
        tensors.sort(key=lambda t: (0 if t["name"].startswith("layers.") else 1, t["name"]))
        total_where = sum(entry["count"] for entry in self.where.values()) or 1
        where_list = []
        for entry in sorted(self.where.values(), key=lambda e: -e["count"])[:10]:
            where_list.append({
                "file": entry["file"], "line": entry["line"], "code": entry["code"],
                "inside": entry["inside"], "count": entry["count"],
                "share": round(entry["count"] / float(total_where), 3),
                "seconds": round(entry["seconds"], 2),
            })
        events = self.events[-80:]
        script = self.session.get("script")
        snapshot = {
            "id": self.session_id,
            "script": script,
            "script_name": os.path.basename(script) if script else (self.session.get("argv") or ["-"])[0],
            "project": os.path.dirname(script) if script else self.session.get("cwd"),
            "cwd": self.session.get("cwd"),
            "argv": self.session.get("argv") or [],
            "pid": self.session.get("pid"),
            "parent": self.session.get("parent"),
            "started": started,
            "duration": round(self.duration(), 3),
            "updated": time.time(),
            "status": status,
            "step": self.effective_step(),
            "frames": self.frames_read,
            "dropped": self.dropped,
            "cost": self.cost,
            "interval": self.session.get("interval") or self.state.get("interval"),
            "sensitivity": self.sensitivity,
            "latest": dict(self.latest),
            "series": series,
            "findings": findings,
            "findings_total": len(findings),
            "cleared_findings": sorted(self.cleared.values(), key=lambda f: (
                _SEVERITY_ORDER.get(f.get("severity"), 9), -float(f.get("confidence") or 0))),
            "severity_counts": counts,
            "timeline": self.timeline[-40:],
            "tensors": tensors,
            "events": events,
            "where": where_list,
            "crash": self.crash,
            "verdict": self.verdict(),
            "raised_total": self.raised_total,
            "engine_error": self.engine.last_error,
            "version": VERSION,
        }
        return snapshot

    # ------------------------------------------------------------------ reports

    def report_text(self, color: Optional[bool] = None, lints: Optional[List[Dict[str, Any]]] = None) -> str:
        snap = self.snapshot()
        enabled = color_enabled() if color is None else color
        lines: List[str] = []
        status = snap["status"]
        status_color = {"finished": "green", "live": "cyan", "crashed": "bright_red",
                        "stopped": "yellow", "ended": "yellow"}.get(status, "white")
        lines.append("")
        lines.append(paint(f"  PULSE REPORT", "bold", "orange", enabled=enabled)
                     + paint(f"  {snap['id']}", "dim", enabled=enabled)
                     + "   " + paint(status.upper(), status_color, "bold", enabled=enabled)
                     + paint(f"  {fmt_duration(snap['duration'])}", "dim", enabled=enabled))
        lines.append(paint(f"  script  {snap['script'] or snap['script_name']}", "dim", enabled=enabled))
        step_text = f"step {fmt_num(snap['step'])}" if snap["step"] else "no steps yet"
        cost = snap.get("cost") or {}
        cost_text = ""
        if cost.get("percent_of_run") is not None:
            cost_text = f"  ·  overhead {cost['percent_of_run']:.2f}% ({cost.get('samples', 0)} samples)"
        lines.append(paint(f"  {step_text}  ·  {len(snap['series'])} series  ·  {snap['frames']} frames{cost_text}",
                           "dim", enabled=enabled))
        lines.append("")

        verdict = snap["verdict"]
        level = verdict["level"]
        mark = {"ok": "✓", "info": "•", "warning": "!", "critical": "✕", "crashed": "✕"}.get(level, "•")
        vcolor = {"ok": "green", "info": "cyan", "warning": "yellow", "critical": "bright_red",
                  "crashed": "bright_red"}.get(level, "white")
        lines.append(f"  {paint(mark, vcolor, 'bold', enabled=enabled)} {paint(verdict['title'], vcolor, 'bold', enabled=enabled)}")
        if verdict.get("detail"):
            lines.append(f"    {paint(verdict['detail'], 'dim', enabled=enabled)}")
        lines.append("")

        findings = snap["findings"]
        if findings:
            lines.append(paint("  FINDINGS", "bold", enabled=enabled))
            for finding in findings[:12]:
                sev = finding["severity"]
                tag = style_severity(sev, enabled=enabled)
                step = f"step {finding.get('step')}" if finding.get("step") is not None else ""
                title = finding.get("title") or finding.get("check")
                lines.append(f"  {tag} {paint(title, 'bold', enabled=enabled)}"
                             + paint(f"  [{finding.get('variable')}]" + (f"  {step}" if step else ""), "dim", enabled=enabled))
                lines.append(f"     {finding.get('message')}")
                values = finding.get("values") or {}
                if values:
                    evidence = ", ".join(f"{k}={fmt_num(v) if isinstance(v, (int, float)) else v}"
                                         for k, v in list(values.items())[:6])
                    lines.append(paint(f"     evidence: {evidence}", "dim", enabled=enabled))
                fixes = finding.get("fixes") or []
                if fixes:
                    lines.append(paint(f"     try: {fixes[0]}", "green", enabled=enabled))
            if len(findings) > 12:
                lines.append(paint(f"  ... and {len(findings) - 12} more (pulse analyze {snap['id']})", "dim", enabled=enabled))
            lines.append("")

        earlier = snap.get("cleared_findings") or []
        if earlier:
            lines.append(paint("  EARLIER IN THIS RUN", "bold", enabled=enabled)
                         + paint("  (raised, then no longer detected)", "dim", enabled=enabled))
            for finding in earlier[:8]:
                sev = finding.get("severity", "info")
                title = finding.get("title") or finding.get("check")
                at = f" step {finding.get('step')}" if finding.get("step") is not None else ""
                lines.append(f"  {style_severity(sev, enabled=enabled)} {paint(str(title), 'dim', enabled=enabled)}"
                             + paint(f"  [{finding.get('variable')}]{at}", "dim", enabled=enabled))
            if len(earlier) > 8:
                lines.append(paint(f"  ... and {len(earlier) - 8} more", "dim", enabled=enabled))
            lines.append("")

        if snap["series"]:
            lines.append(paint("  SERIES", "bold", enabled=enabled))
            for name, info in sorted(snap["series"].items(), key=lambda kv: (not kv[1]["role"]["loss"], not kv[1]["role"]["metric"], kv[0]))[:10]:
                values = self.histories.get(name) or []
                delta = info["last"] - info["first"]
                role = "loss" if info["role"]["loss"] else ("metric" if info["role"]["metric"] else
                                                              "lr" if info["role"]["lr"] else
                                                              "norm" if info["role"]["norm"] else "")
                arrow = ""
                if len(values) >= 2:
                    arrow = "↓" if delta < 0 else ("↑" if delta > 0 else "→")
                lines.append(f"   {paint(name.ljust(14), 'bold', enabled=enabled)} "
                             f"{fmt_num(info['first'])} → {fmt_num(info['last'])} {arrow}"
                             + paint(f"  ({info['n']} readings{', ' + role if role else ''})", "dim", enabled=enabled))
            lines.append("")

        if snap["tensors"]:
            shown = [t for t in snap["tensors"] if t["probes"]][:6]
            if shown:
                lines.append(paint("  TENSORS", "bold", enabled=enabled))
                for tensor in shown:
                    stats = tensor["stats"]
                    bits = []
                    if "l2" in stats:
                        bits.append(f"l2={fmt_num(stats['l2'])}")
                    if "abs_mean" in stats:
                        bits.append(f"|x|={fmt_num(stats['abs_mean'])}")
                    if "zero_frac" in stats:
                        bits.append(f"zeros={100 * stats['zero_frac']:.0f}%")
                    if stats.get("nan"):
                        bits.append(f"nan={int(stats['nan'])}")
                    shape = tuple(tensor.get("shape") or ())
                    lines.append(f"   {paint(tensor['name'].ljust(18), 'bold', enabled=enabled)} "
                                 f"{str(shape):<16} " + ", ".join(bits))
                lines.append("")

        crash = snap.get("crash")
        if crash and crash.get("traceback"):
            lines.append(paint("  TRACEBACK", "bold", enabled=enabled))
            for line in crash["traceback"].rstrip().splitlines()[-8:]:
                lines.append(paint("   " + line, "dim", enabled=enabled))
            lines.append("")

        if lints:
            lines.append(paint("  LINT", "bold", enabled=enabled)
                         + paint(f"  ({len(lints)} in {snap['script_name']})", "dim", enabled=enabled))
            for lint in lints[:8]:
                sev = lint.get("severity", "info")
                location = f"line {lint.get('line')}" if lint.get("line") else ""
                lines.append(f"  {style_severity(sev, enabled=enabled)} {paint(lint.get('rule', ''), 'bold', enabled=enabled)}"
                             + paint(f"  {location}", "dim", enabled=enabled))
                lines.append(f"     {lint.get('message')}")
            if len(lints) > 8:
                lines.append(paint(f"  ... and {len(lints) - 8} more (pulse lint)", "dim", enabled=enabled))
            lines.append("")

        lines.append(paint("  NEXT", "bold", enabled=enabled))
        lines.append(paint(f"   pulse app --run {snap['id']}        open this run in the app", "dim", enabled=enabled))
        if findings:
            lines.append(paint(f"   pulse explain {snap['id']}            root cause and suggested fixes", "dim", enabled=enabled))
        if lints and any(l.get("fix") for l in lints):
            lines.append(paint(f"   pulse fix {snap['id']} --apply      apply safe automatic fixes", "dim", enabled=enabled))
        lines.append("")
        return "\n".join(lines)

    def report_markdown(self, lints: Optional[List[Dict[str, Any]]] = None) -> str:
        snap = self.snapshot()
        out: List[str] = []
        out.append(f"# Pulse report — `{snap['id']}`")
        out.append("")
        out.append(f"- **Script:** `{snap['script'] or snap['script_name']}`")
        out.append(f"- **Status:** {snap['status']} · {fmt_duration(snap['duration'])} · step {fmt_num(snap['step'])}")
        out.append(f"- **Verdict:** {snap['verdict']['title']} — {snap['verdict']['detail']}")
        cost = snap.get("cost") or {}
        if cost:
            out.append(f"- **Monitor overhead:** {cost.get('percent_of_run', 0):.2f}% of run time "
                       f"({cost.get('samples', 0)} samples)")
        out.append("")
        if snap["findings"]:
            out.append("## Findings")
            out.append("")
            for finding in snap["findings"]:
                step = f" · step {finding.get('step')}" if finding.get("step") is not None else ""
                out.append(f"### {finding.get('severity', '').upper()} · {finding.get('title')} · `{finding.get('variable')}`{step}")
                out.append("")
                out.append(finding["message"])
                out.append("")
                values = finding.get("values") or {}
                if values:
                    out.append("Evidence: " + ", ".join(f"`{k}={fmt_num(v) if isinstance(v, (int, float)) else v}`"
                                                        for k, v in values.items()))
                    out.append("")
                if finding.get("causes"):
                    out.append("Likely causes: " + "; ".join(finding["causes"]))
                    out.append("")
                if finding.get("fixes"):
                    out.append("Suggested fixes:")
                    for fix in finding["fixes"]:
                        out.append(f"- {fix}")
                    out.append("")
        if snap["series"]:
            out.append("## Series")
            out.append("")
            out.append("| series | first | last | min | max | readings |")
            out.append("| --- | --- | --- | --- | --- | --- |")
            for name, info in snap["series"].items():
                out.append(f"| `{name}` | {fmt_num(info['first'])} | {fmt_num(info['last'])} | "
                           f"{fmt_num(info['min'])} | {fmt_num(info['max'])} | {info['n']} |")
            out.append("")
        if snap["tensors"]:
            out.append("## Tensors")
            out.append("")
            out.append("| tensor | shape | dtype | stats |")
            out.append("| --- | --- | --- | --- |")
            for tensor in snap["tensors"][:20]:
                stats = ", ".join(f"{k}={fmt_num(v)}" for k, v in (tensor.get("stats") or {}).items()
                                  if k in ("l2", "abs_mean", "std", "zero_frac", "nan", "inf"))
                out.append(f"| `{tensor['name']}` | {tuple(tensor.get('shape') or ())} | {tensor.get('dtype') or '-'} | {stats or '-'} |")
            out.append("")
        if lints:
            out.append("## Lint")
            out.append("")
            for lint in lints:
                location = f"`{lint.get('file', '')}:{lint.get('line')}`" if lint.get("line") else ""
                out.append(f"- **{str(lint.get('severity', 'info')).upper()}** `{lint.get('rule')}` {location} — {lint.get('message')}")
            out.append("")
        crash = snap.get("crash")
        if crash and crash.get("traceback"):
            out.append("## Traceback")
            out.append("")
            out.append("```")
            out.append(crash["traceback"].rstrip())
            out.append("```")
            out.append("")
        return "\n".join(out) + "\n"


# ----------------------------------------------------------------------------- summaries & cache


_SUMMARY_CACHE: Dict[str, Tuple[Tuple[int, float], Dict[str, Any]]] = {}


def summarize(directory: str, sensitivity: Any = None) -> Dict[str, Any]:
    """Compact summary of a run for lists. Cached by spool size and state mtime."""
    events = os.path.join(directory, "events.jsonl")
    state = os.path.join(directory, "state.json")
    try:
        key = (os.path.getsize(events), os.path.getmtime(state))
    except OSError:
        key = (-1, -1.0)
    cached = _SUMMARY_CACHE.get(directory)
    if cached is not None and cached[0] == key:
        return dict(cached[1])
    try:
        analysis = SessionAnalysis(directory, sensitivity=sensitivity)
        analysis.finalize()
        snap = analysis.snapshot(target=40)
    except Exception:
        return {"id": os.path.basename(directory), "status": "unknown", "script": None,
                "script_name": os.path.basename(directory), "verdict": {"level": "info", "title": "Unreadable run", "detail": ""},
                "findings_total": 0, "severity_counts": {"critical": 0, "warning": 0, "info": 0}, "top_finding": None}
    findings = snap["findings"]
    summary = {
        "id": snap["id"], "script": snap["script"], "script_name": snap["script_name"],
        "project": snap["project"], "status": snap["status"], "started": snap["started"],
        "duration": snap["duration"], "step": snap["step"], "parent": snap["parent"],
        "findings_total": snap["findings_total"], "severity_counts": snap["severity_counts"],
        "top_finding": ({"severity": findings[0]["severity"], "check": findings[0]["check"],
                         "variable": findings[0]["variable"], "title": findings[0].get("title"),
                         "message": findings[0]["message"]} if findings else None),
        "verdict": snap["verdict"], "latest": {k: v for k, v in snap["latest"].items()},
        "has_crash": bool(snap["crash"]), "series_count": len(snap["series"]),
        "cost": snap.get("cost") or {},
    }
    summary["spark"] = _spark_points(snap["series"])
    _SUMMARY_CACHE[directory] = (key, summary)
    return dict(summary)


def _spark_points(series: Dict[str, Any], limit: int = 40) -> List[List[float]]:
    """Small down-sampled series of the primary loss (or first metric) for run-list sparklines."""
    items = list(series.items())

    def role(info: Dict[str, Any]) -> Dict[str, Any]:
        return info.get("role") or {}

    pick = None
    for name, info in items:
        if role(info).get("loss") and not role(info).get("validation"):
            pick = info
            break
    if pick is None:
        for name, info in items:
            if role(info).get("loss"):
                pick = info
                break
    if pick is None:
        for name, info in items:
            if role(info).get("metric"):
                pick = info
                break
    if pick is None:
        return []
    points = [p for p in (pick.get("points") or []) if isinstance(p, (list, tuple)) and len(p) >= 2]
    if len(points) > limit:
        stride = (len(points) - 1) / float(limit - 1)
        points = [points[int(round(i * stride))] for i in range(limit)]
    out: List[List[float]] = []
    for p in points:
        try:
            x, y = float(p[0]), float(p[1])
        except (TypeError, ValueError):
            continue
        if x == x and y == y and abs(y) != float("inf"):
            out.append([x, y])
    return out


def list_runs(limit: Optional[int] = None, sensitivity: Any = None) -> List[Dict[str, Any]]:
    """Summaries of every run on this machine, newest first."""
    dirs = list_run_dirs()
    if limit:
        dirs = dirs[:limit]
    out = []
    for directory in dirs:
        out.append(summarize(directory, sensitivity=sensitivity))
    return out
