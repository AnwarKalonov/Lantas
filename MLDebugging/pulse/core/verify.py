"""Verify a fix: re-run the script and compare the before and after runs.

"Fixed" is not a claim, it is a measurement. The comparison checks whether the
findings that were present before are gone, whether new ones appeared, and which
way the primary loss and score moved.
"""
from __future__ import annotations

import os
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional

from .analysis import SessionAnalysis
from .detect import is_validation, looks_like_loss, looks_like_metric
from .util import atomic_write_json, env_float, new_session_id, read_json

_CRITICAL_WARNING = ("critical", "warning")


def _finding_key(finding: Dict[str, Any]):
    return (finding.get("check"), finding.get("variable"))


def _primary_series(snap: Dict[str, Any], kind: str) -> Optional[str]:
    series = snap.get("series") or {}
    candidates: List[str] = []
    for name, info in series.items():
        role = info.get("role") or {}
        if kind == "loss" and role.get("loss"):
            candidates.append(name)
        elif kind == "score" and role.get("metric") and not role.get("loss"):
            candidates.append(name)
    if not candidates:
        return None

    def rank(name: str):
        low = name.lower()
        is_val = bool(is_validation(name))
        if kind == "loss":
            return (0 if low in ("loss", "train_loss") else 1, 1 if is_val else 0, name)
        return (1 if is_val else 0, 0 if low in ("val_accuracy", "val_acc", "accuracy", "acc") else 1, name)

    return sorted(candidates, key=rank)[0]


def _moving_summary(snap: Dict[str, Any], kind: str) -> Optional[Dict[str, Any]]:
    name = _primary_series(snap, kind)
    if not name:
        return None
    info = snap["series"][name]
    return {"name": name, "first": info.get("first"), "last": info.get("last"), "n": info.get("n")}


def compare_snapshots(before: Dict[str, Any], after: Dict[str, Any]) -> Dict[str, Any]:
    """Compare two snapshots (or analyses' snapshots) and produce a verdict."""
    b_findings = before.get("findings") or []
    a_findings = after.get("findings") or []
    b_map = {_finding_key(f): f for f in b_findings}
    a_map = {_finding_key(f): f for f in a_findings}
    resolved = [b_map[k] for k in b_map if k not in a_map]
    persisted = [a_map[k] for k in b_map if k in a_map]
    new = [a_map[k] for k in a_map if k not in b_map]

    def cw(items):
        return [f for f in items if f.get("severity") in _CRITICAL_WARNING]

    resolved_cw, persisted_cw, new_cw = cw(resolved), cw(persisted), cw(new)
    before_cw = cw(b_findings)

    loss_before = _moving_summary(before, "loss")
    loss_after = _moving_summary(after, "loss")
    score_before = _moving_summary(before, "score")
    score_after = _moving_summary(after, "score")

    loss_improved = False
    loss_change = None
    if loss_before and loss_after and loss_before.get("first") is not None and loss_after.get("last") is not None:
        try:
            b0, b1 = float(loss_before["first"]), float(loss_before["last"])
            a0, a1 = float(loss_after["first"]), float(loss_after["last"])
            # Compare how far each run got from its own starting point (lower is better).
            b_drop = (b0 - b1) / abs(b0) if b0 else 0.0
            a_drop = (a0 - a1) / abs(a0) if a0 else 0.0
            loss_change = {"before_drop": round(b_drop, 4), "after_drop": round(a_drop, 4),
                           "before_last": b1, "after_last": a1}
            loss_improved = a_drop > max(b_drop, 0.0) + 0.05 and a_drop > 0.05
        except (TypeError, ValueError, ZeroDivisionError):
            pass

    after_status = after.get("status")
    after_crashed = after_status == "crashed"

    if not before_cw:
        verdict, headline = "HEALTHY", "Nothing needed fixing in the first run"
        detail = "The original run had no critical or warning findings."
    elif after_crashed and not (before.get("status") == "crashed"):
        verdict, headline = "REGRESSED", "The new run crashed"
        crash = after.get("verdict") or {}
        detail = crash.get("detail") or "The script crashed after the change."
    elif not persisted_cw and not new_cw and resolved_cw:
        verdict, headline = "RECOVERED", "The problem is fixed"
        detail = f"All {len(resolved_cw)} critical/warning finding(s) from the first run are gone."
    elif not persisted_cw and not new_cw:
        verdict, headline = "CLEAR", "No critical findings remain"
        detail = "The findings from the first run are resolved."
    elif not new_cw and (resolved_cw or loss_improved) and not after_crashed:
        verdict, headline = "IMPROVED", "Better, but not fully clean"
        detail = (f"{len(resolved_cw)} finding(s) resolved, {len(persisted_cw)} still present"
                  + (", loss improving faster." if loss_improved else "."))
    elif new_cw and len(new_cw) > len(resolved_cw):
        verdict, headline = "REGRESSED", "The change made things worse"
        detail = f"{len(new_cw)} new critical/warning finding(s) appeared."
    elif not resolved_cw and not loss_improved and not after_crashed:
        verdict, headline = "NOT FIXED", "The problem is still there"
        detail = f"{len(persisted_cw)} critical/warning finding(s) from the first run are unchanged."
    else:
        verdict, headline = "PARTIAL", "Mixed result"
        detail = f"{len(resolved_cw)} resolved, {len(persisted_cw)} still present, {len(new_cw)} new."

    return {
        "verdict": verdict, "headline": headline, "detail": detail,
        "computed": time.time(),
        "before": {"id": before.get("id"), "status": before.get("status"),
                   "verdict": before.get("verdict"), "findings": len(b_findings),
                   "duration": before.get("duration"), "step": before.get("step")},
        "after": {"id": after.get("id"), "status": after.get("status"),
                  "verdict": after.get("verdict"), "findings": len(a_findings),
                  "duration": after.get("duration"), "step": after.get("step")},
        "resolved": [{"check": f.get("check"), "variable": f.get("variable"),
                      "severity": f.get("severity"), "title": f.get("title"), "message": f.get("message")}
                     for f in resolved],
        "persisted": [{"check": f.get("check"), "variable": f.get("variable"),
                       "severity": f.get("severity"), "title": f.get("title"), "message": f.get("message")}
                      for f in persisted],
        "new": [{"check": f.get("check"), "variable": f.get("variable"),
                 "severity": f.get("severity"), "title": f.get("title"), "message": f.get("message")}
                for f in new],
        "metrics": {"loss_before": loss_before, "loss_after": loss_after,
                    "score_before": score_before, "score_after": score_after,
                    "loss_change": loss_change, "loss_improved": loss_improved},
    }


def compare_runs(before: SessionAnalysis, after: SessionAnalysis) -> Dict[str, Any]:
    before.finalize()
    after.finalize()
    result = compare_snapshots(before.snapshot(), after.snapshot())
    result["before"]["id"] = before.session_id
    result["after"]["id"] = after.session_id
    return result


# ----------------------------------------------------------------------------- re-run


def _package_parent() -> str:
    import pulse

    return os.path.dirname(os.path.dirname(os.path.abspath(pulse.__file__)))


def rerun_command(before: SessionAnalysis) -> List[str]:
    script = before.session.get("script")
    if not script:
        raise ValueError("this run has no script to re-run")
    if not os.path.isfile(script):
        raise ValueError(f"the script no longer exists: {script}")
    args = list(before.session.get("argv") or [])
    return [sys.executable, "-m", "pulse", "run", "--quiet", "--no-live", script, *args]


_RERUNS: List[subprocess.Popen] = []


def start_rerun(before: SessionAnalysis) -> Dict[str, Any]:
    """Start a re-run of the session's script in the background. Returns after_id, pid."""
    command = rerun_command(before)
    after_id = new_session_id()
    env = os.environ.copy()
    env["PULSE_PARENT"] = before.session_id
    env["PULSE_SESSION_ID"] = after_id
    parent = _package_parent()
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = parent + (os.pathsep + existing if existing else "")
    popen_kwargs: Dict[str, Any] = {"cwd": before.session.get("cwd") or None, "env": env,
                                    "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "posix":
        popen_kwargs["start_new_session"] = True
    process = subprocess.Popen(command, **popen_kwargs)
    _RERUNS[:] = [child for child in _RERUNS if child.poll() is None]
    _RERUNS.append(process)          # keep the Popen object alive while the child runs (no ResourceWarning)
    return {"after_id": after_id, "pid": process.pid, "before_id": before.session_id}


def verify_run(ref: str, timeout: float = 900.0, poll: float = 0.2) -> Dict[str, Any]:
    """Re-run the script synchronously, compare, and persist verify.json. Returns the result."""
    from .stream import find_run

    directory = find_run(ref)
    if directory is None:
        raise FileNotFoundError(f"no Pulse run matches {ref!r}")
    before = SessionAnalysis(directory)
    before.finalize()
    if not before.session.get("script"):
        raise ValueError("this run has no script to re-run")
    command = rerun_command(before)
    after_id = new_session_id()
    env = os.environ.copy()
    env["PULSE_PARENT"] = before.session_id
    env["PULSE_SESSION_ID"] = after_id
    parent = _package_parent()
    existing = env.get("PYTHONPATH", "")
    env["PYTHONPATH"] = parent + (os.pathsep + existing if existing else "")
    process = subprocess.Popen(command, cwd=before.session.get("cwd") or None, env=env,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    _RERUNS[:] = [child for child in _RERUNS if child.poll() is None]
    _RERUNS.append(process)
    result = wait_and_compare(before.session_id, after_id, timeout=timeout, poll=poll,
                              process=process)
    return result


def wait_and_compare(before_id: str, after_id: str, timeout: float = 900.0, poll: float = 0.2,
                     process: Any = None) -> Dict[str, Any]:
    from .stream import find_run, run_dir_for

    before_dir = find_run(before_id)
    after_dir = run_dir_for(after_id)
    deadline = time.time() + max(1.0, timeout)
    after: Optional[SessionAnalysis] = None
    while time.time() < deadline:
        if os.path.isfile(os.path.join(after_dir, "session.json")):
            after = SessionAnalysis(after_dir)
            status = after.status()
            if status in ("finished", "crashed", "stopped", "ended"):
                break
        if process is not None and process.poll() is not None:
            # process ended: one last read
            if os.path.isfile(os.path.join(after_dir, "session.json")):
                after = SessionAnalysis(after_dir)
            break
        time.sleep(poll)
    if after is None:
        raise TimeoutError("the re-run did not start; check that the script still exists and runs")
    after.finalize()
    before = SessionAnalysis(before_dir)
    before.finalize()
    result = compare_runs(before, after)
    result["after"]["id"] = after.session_id
    result["timeout"] = after.status() == "live"
    try:
        atomic_write_json(os.path.join(before_dir, "verify.json"), result)
    except OSError:
        pass
    return result


def load_verify(run_dir: str) -> Optional[Dict[str, Any]]:
    data = read_json(os.path.join(run_dir, "verify.json"), None)
    return data if isinstance(data, dict) else None
