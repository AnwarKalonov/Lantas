"""``python -m pulse.brain`` - a tiny headless observer.

Compatible with the old entry point: it reads the Pulse stream of a run (or
waits for the newest live one), runs the same detectors as the app, and prints
findings as they are raised, optionally with an explanation. No model key is
needed; with a key configured it can add an AI explanation per finding.

    python -m pulse.brain                 watch the newest run until it ends
    python -m pulse.brain --once          summarize the latest run and exit
    python -m pulse.brain --run ID        watch a specific run
    python -m pulse.brain --explain       print the offline diagnosis at the end
    python -m pulse.brain --follow        keep waiting for new runs
"""
from __future__ import annotations

import argparse
import os
import sys
import time
from typing import Any, Dict, List, Optional

from .core import agent, lint
from .core.analysis import SessionAnalysis, list_runs
from .core.runner import LiveWatcher, TerminalDisplay
from .core.stream import find_run
from .core.util import VERSION, fmt_time


def _lints_for(analysis: SessionAnalysis) -> List[Dict[str, Any]]:
    script = analysis.session.get("script")
    if not script or not os.path.isfile(script):
        return []
    try:
        return [f.to_dict() for f in lint.lint_file(script)]
    except Exception:
        return []


def _summarize(analysis: SessionAnalysis, explain: bool) -> None:
    analysis.finalize()
    snap = analysis.snapshot()
    lints = _lints_for(analysis)
    print(analysis.report_text(color=False, lints=lints))
    if explain:
        result = agent.explain(snap, lints, use_ai=False)
        print("  EXPLAIN")
        for line in str(result.get("reply") or "").splitlines():
            print("  " + line)
        print("")


def _watch(directory: str, explain: bool) -> int:
    analysis = SessionAnalysis(directory)
    print(f"[pulse.brain] watching {analysis.session_id}  ·  {os.path.basename(analysis.session.get('script') or '')}")
    watcher = LiveWatcher(directory, analysis=analysis)
    display = TerminalDisplay(watcher, enabled=False, quiet=False)
    watcher.on_raise = display.notify
    watcher.start()
    try:
        while watcher.is_alive():
            watcher.join(0.2)
    except KeyboardInterrupt:
        watcher.stop()
        try:
            watcher.join(1.0)
        except Exception:
            pass
        print("[pulse.brain] detached.")
        return 0
    final = watcher.finish()
    if final is not None:
        final.finalize()
        final._finalized = True
        snap = final.snapshot()
        lints = _lints_for(final)
        verdict = snap.get("verdict") or {}
        print(f"[pulse.brain] {final.session_id} ended: {verdict.get('title')}")
        if explain:
            result = agent.explain(snap, lints, use_ai=False)
            for line in str(result.get("reply") or "").splitlines():
                print("  " + line)
    return 0


def _newest_live() -> Optional[str]:
    for summary in list_runs(limit=10):
        if summary.get("status") in ("live", "starting"):
            return summary["id"]
    return None


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m pulse.brain", description="Headless Pulse observer")
    parser.add_argument("--run", default=None, help="run id, id prefix, or 'latest'")
    parser.add_argument("--once", action="store_true", help="summarize the latest run and exit")
    parser.add_argument("--explain", action="store_true", help="include the offline diagnosis")
    parser.add_argument("--follow", action="store_true", help="wait for a new run when none is live")
    parser.add_argument("--sensitivity", type=float, default=None)
    args = parser.parse_args(argv)

    if args.once:
        from .core.stream import find_run as _find

        directory = _find(args.run or "latest")
        if directory is None:
            print("[pulse.brain] no runs found. Start one with: pulse run <script.py>")
            return 1
        _summarize(SessionAnalysis(directory, sensitivity=args.sensitivity), args.explain)
        return 0

    waited = 0.0
    while True:
        directory = find_run(args.run) if args.run else None
        if directory is None and not args.run:
            live = _newest_live()
            directory = find_run(live) if live else None
            if directory is None and args.follow:
                if waited == 0.0:
                    print("[pulse.brain] waiting for a live run…")
                time.sleep(0.5)
                waited += 0.5
                continue
        if directory is None:
            print("[pulse.brain] no live run found. Start one with: pulse run <script.py>  (or pass --follow)")
            return 1
        analysis = SessionAnalysis(directory, sensitivity=args.sensitivity)
        if analysis.status() in ("live", "starting"):
            return _watch(directory, args.explain)
        _summarize(analysis, args.explain)
        return 0


if __name__ == "__main__":
    sys.exit(main())
