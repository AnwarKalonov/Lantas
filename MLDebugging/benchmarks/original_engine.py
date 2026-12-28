"""Run the original Pulse 2.0 DetectionEngine (from pulse-env) on benchmarks/cases.py.

Run with pulse-env's Python from /tmp so the project's own ``pulse`` package does not
shadow the original one:

    cd /tmp && /Users/anwarkalonov/Desktop/MLDebugging/pulse-env/bin/python \
        /Users/anwarkalonov/Desktop/MLDebugging/benchmarks/original_engine.py

Prints one JSON object: {"cases": {case_id: {"raised": [...], "error": null|str}}}.
"""
from __future__ import annotations

import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import cases  # noqa: E402  (benchmarks/cases.py, no pulse imports)

SEVERITY_ORDER = {"critical": 0, "warning": 1, "info": 2}


def feed_lengths(n):
    if n <= 0:
        return [0, 0, 0, 0]
    if n <= 6:
        points = list(range(1, n + 1))
    else:
        points = [max(1, n // 4), max(2, n // 2), max(3, (3 * n) // 4), max(4, n - 1), n]
    points = sorted({p for p in points if 1 <= p <= n})
    return points + [n]


def original_tensor_stats(case):
    """Our case entries carry {"stats": {...}}; the original engine wants the flat stats dict."""
    out = {}
    for name, entry in (case.get("tensor_stats") or {}).items():
        stats = dict(entry.get("stats") or {})
        for key in ("dtype", "device", "shape", "numel"):
            if key in entry and key not in stats:
                stats[key] = entry[key]
        out[name] = stats
    return out or None


def main():
    try:
        from pulse import pulse_detect  # the original package from pulse-env
    except Exception as exc:  # pragma: no cover
        print(json.dumps({"error": "could not import original pulse_detect: %s: %s" % (
            type(exc).__name__, exc), "cases": {}}))
        return 1
    if not getattr(pulse_detect, "__file__", "").startswith(
            os.path.realpath(os.path.join(os.path.dirname(HERE), "pulse-env"))):
        # make sure we are really running the original, not the local project package
        print(json.dumps({"error": "imported the wrong pulse package: %s" % pulse_detect.__file__,
                          "cases": {}}))
        return 2

    results = {}
    for case in cases.CASES:
        engine = pulse_detect.DetectionEngine(sensitivity=0.3, confirmations=2, rearm_after=3)
        raised = {}
        error = None
        lengths = feed_lengths(max((len(v) for v in case["histories"].values()), default=0))
        try:
            for index, length in enumerate(lengths):
                histories = {name: list(values)[:length] for name, values in case["histories"].items()}
                result = engine.update(histories, step=index,
                                       tensor_stats=original_tensor_stats(case))
                for finding in result.get("raised", []):
                    key = (finding.check, finding.variable)
                    entry = raised.setdefault(key, {"check": finding.check, "variable": finding.variable,
                                                    "severity": finding.severity, "message": finding.message})
                    if SEVERITY_ORDER.get(finding.severity, 9) < SEVERITY_ORDER.get(entry["severity"], 9):
                        entry["severity"] = finding.severity
        except Exception as exc:
            error = "%s: %s" % (type(exc).__name__, exc)
        results[case["id"]] = {
            "raised": sorted(raised.values(),
                             key=lambda f: (SEVERITY_ORDER.get(f["severity"], 9), f["check"], f["variable"])),
            "error": error,
        }
    print(json.dumps({"engine": "original", "version": getattr(pulse_detect, "__file__", ""),
                      "cases": results}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
