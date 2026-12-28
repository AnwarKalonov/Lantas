"""Detection benchmark: Lantas engine vs the original Pulse 2.0 engine on the same data.

Run from the project root:

    .venv/bin/python benchmarks/run_bench.py [--json benchmarks/results.json] [--md benchmarks/RESULTS.md]

Every scenario in benchmarks/cases.py is fed, as a growing history, to our
pulse.core.detect.DetectionEngine and then to the original pulse.pulse_detect.DetectionEngine
from pulse-env (in a separate Python 3.9 venv, through benchmarks/original_engine.py).
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from typing import Any, Dict, List, Optional, Tuple

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
if HERE not in sys.path:
    sys.path.insert(0, HERE)
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from cases import CASES  # noqa: E402

SEVERITY_ORDER = {"critical": 0, "warning": 1, "info": 2}


def feed_lengths(n: int) -> List[int]:
    """Prefix sizes that mimic a live run: history grows, then is re-read once to confirm."""
    if n <= 0:
        return [0, 0, 0, 0]
    if n <= 6:
        points = list(range(1, n + 1))
    else:
        points = [max(1, n // 4), max(2, n // 2), max(3, (3 * n) // 4), max(4, n - 1), n]
    points = sorted({p for p in points if 1 <= p <= n})
    return points + [n]


def slice_case(case: Dict[str, Any], length: int) -> Dict[str, List[Any]]:
    return {name: list(values)[:length] for name, values in case["histories"].items()}


def run_ours(case: Dict[str, Any]) -> Dict[str, Any]:
    from pulse.core.detect import DetectionEngine

    engine = DetectionEngine(sensitivity=0.3, confirmations=2, rearm_after=3)
    raised: Dict[Tuple[str, str], Dict[str, Any]] = {}
    error = None
    lengths = feed_lengths(max((len(v) for v in case["histories"].values()), default=0))
    try:
        for index, length in enumerate(lengths):
            result = engine.update(slice_case(case, length), step=index,
                                   tensor_stats=case.get("tensor_stats") or None)
            for finding in result.get("raised", []):
                key = (finding.check, finding.variable)
                entry = raised.setdefault(key, {"check": finding.check, "variable": finding.variable,
                                                "severity": finding.severity, "message": finding.message})
                if SEVERITY_ORDER.get(finding.severity, 9) < SEVERITY_ORDER.get(entry["severity"], 9):
                    entry["severity"] = finding.severity
    except Exception as exc:  # never let one scenario stop the suite
        error = "%s: %s" % (type(exc).__name__, exc)
    return {"raised": sorted(raised.values(), key=lambda f: (SEVERITY_ORDER.get(f["severity"], 9), f["check"], f["variable"])),
            "error": error}


def run_original() -> Dict[str, Any]:
    """Run the original engine through pulse-env's Python 3.9 interpreter."""
    python = os.path.join(ROOT, "pulse-env", "bin", "python")
    helper = os.path.join(HERE, "original_engine.py")
    if not os.path.isfile(python):
        return {"error": "pulse-env python not found at %s" % python, "cases": {}}
    env = {k: v for k, v in os.environ.items() if k not in ("PYTHONPATH", "PYTHONHOME")}
    try:
        completed = subprocess.run([python, helper], cwd="/tmp", env=env, capture_output=True,
                                   text=True, timeout=300)
    except Exception as exc:
        return {"error": "%s: %s" % (type(exc).__name__, exc), "cases": {}}
    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "").strip().splitlines()[-6:]
        return {"error": "original engine helper exited %d: %s" % (completed.returncode, " | ".join(tail)),
                "cases": {}}
    try:
        return json.loads(completed.stdout)
    except Exception as exc:
        return {"error": "could not parse original helper output: %s" % exc,
                "raw": completed.stdout[-400:], "cases": {}}


def summarise(case: Dict[str, Any], result: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    result = result or {}
    raised = result.get("raised") or []
    checks = sorted({f["check"] for f in raised})
    seri = {f["check"]: f["severity"] for f in raised}
    bad = sorted(c for c in checks if seri.get(c) in ("warning", "critical"))
    info = sorted(c for c in checks if seri.get(c) == "info")
    if case["healthy"]:
        passed = not bad and not result.get("error")
        false_positives = bad
        hit = None
    else:
        hit = sorted(set(checks) & set(case["expect"]))
        passed = bool(hit) and not result.get("error")
        false_positives = []
    return {"id": case["id"], "healthy": case["healthy"], "expect": case["expect"],
            "checks": checks, "hit": hit, "passed": passed, "false_positives": false_positives,
            "info": info, "error": result.get("error")}


def table(results: List[Dict[str, Any]]) -> Dict[str, Any]:
    fault = [r for r in results if not r["healthy"]]
    clean = [r for r in results if r["healthy"]]
    return {"fault_total": len(fault), "fault_detected": sum(1 for r in fault if r["passed"]),
            "healthy_total": len(clean), "healthy_clean": sum(1 for r in clean if r["passed"]),
            "false_positives": sum(len(r["false_positives"]) for r in clean),
            "errors": sum(1 for r in results if r["error"])}


def print_report(ours: List[Dict[str, Any]], orig: List[Dict[str, Any]]) -> None:
    labels = ["id", "healthy", "ours", "original", "expect"]
    print("\n%-30s %-6s %-8s %-8s %s" % tuple(labels))
    for o, g, case in zip(ours, orig, CASES):
        print("%-30s %-6s %-8s %-8s %s" % (
            case["id"], "ok" if case["healthy"] else "fault",
            "PASS" if o["passed"] else ("ERR" if o["error"] else "FAIL"),
            "PASS" if g["passed"] else ("ERR" if g["error"] else "FAIL"),
            ",".join(case["expect"]) or "-"))
    for name, rows in (("ours", ours), ("original", orig)):
        t = table(rows)
        print("\n%s: faults %d/%d, healthy clean %d/%d, false positives %d, errors %d" % (
            name, t["fault_detected"], t["fault_total"], t["healthy_clean"], t["healthy_total"],
            t["false_positives"], t["errors"]))
    missing = [r["id"] for r in ours if not r["passed"] and not r["healthy"]]
    if missing:
        print("ours missed:", ", ".join(missing))
    missing = [r["id"] for r in orig if not r["passed"] and not r["healthy"]]
    if missing:
        print("original missed:", ", ".join(missing))
    for r in ours + orig:
        if r["false_positives"]:
            print("false positive (%s) %s: %s" % ("ours" if r is not None else "", r["id"], ", ".join(r["false_positives"])))
    for r in ours + orig:
        if r["error"]:
            print("error %s: %s" % (r["id"], r["error"]))


def markdown(ours: List[Dict[str, Any]], orig: List[Dict[str, Any]], original_error: Optional[str]) -> str:
    to, tg = table(ours), table(orig)
    lines = []
    lines.append("# Detection benchmark: Lantas vs original Pulse 2.0")
    lines.append("")
    lines.append("Generated by `.venv/bin/python benchmarks/run_bench.py --md benchmarks/RESULTS.md`.")
    lines.append("The same synthetic histories are fed to both detectors, through the same growing-prefix")
    lines.append("schedule with `sensitivity=0.3`, `confirmations=2`, `rearm_after=3`.")
    lines.append("")
    lines.append("| Engine | Faults detected | Healthy runs clean | False positives | Errors |")
    lines.append("| --- | --- | --- | --- | --- |")
    lines.append("| Lantas (`pulse.core.detect`) | %d / %d | %d / %d | %d | %d |" % (
        to["fault_detected"], to["fault_total"], to["healthy_clean"], to["healthy_total"],
        to["false_positives"], to["errors"]))
    lines.append("| Original Pulse 2.0 (`pulse.pulse_detect`) | %d / %d | %d / %d | %d | %d |" % (
        tg["fault_detected"], tg["fault_total"], tg["healthy_clean"], tg["healthy_total"],
        tg["false_positives"], tg["errors"]))
    lines.append("")
    if original_error:
        lines.append("> The original engine could not be run in full: %s" % original_error)
        lines.append("")
    lines.append("## How to read this")
    lines.append("")
    lines.append("- **Faults detected**: the injected fault raised at least one check in the case's")
    lines.append("  `expect` list. The check is the same for both engines; no partial credit.")
    lines.append("- **Healthy runs clean**: no `warning` or `critical` finding was raised on a clean run.")
    lines.append("  `info` findings are listed separately and never counted as false alarms.")
    lines.append("- **False positives**: warning/critical findings raised on healthy cases.")
    lines.append("- **Errors**: a case that made an engine throw (counted as a miss).")
    lines.append("")
    lines.append("## Limits")
    lines.append("")
    lines.append("- These are synthetic scalar/tensor histories written for this benchmark, one scenario")
    lines.append("  per check family, not real training runs and not the 51-case Bench50 set.")
    lines.append("- This measures the deterministic detectors only. It says nothing about AI debugging,")
    lines.append("  agent repairs or the vendor's Bench50 claim (Pulse 39/51 vs Claude Code 29/51).")
    lines.append("- The original engine ships 53 kinds. 16 of the 17 ported kinds are exercised here; the 17th,")
    lines.append("  `time_sink`, is built in `SessionAnalysis` from time-profile (`where`) events, not by the")
    lines.append("  engine, so it is covered by `tests/test_detect_parity.py` instead of this benchmark.")
    lines.append("- Ours has extra layer-level kinds (`dead_activation`, `activation_explosion`,")
    lines.append("  `vanishing_gradient`, `exploding_gradient`) that the original does not have, so they")
    lines.append("  are not in the shared score.")
    lines.append("")
    lines.append("## Where the raised checks differ")
    lines.append("")
    only_ours = []
    only_orig = []
    for o, g, case in zip(ours, orig, CASES):
        extra = sorted(set(o["checks"]) - set(g["checks"]))
        missing = sorted(set(g["checks"]) - set(o["checks"]))
        if extra:
            only_ours.append((case["id"], extra))
        if missing:
            only_orig.append((case["id"], missing))
    lines.append("- Cases where Lantas raised a check the original did not: %d" % len(only_ours))
    for case_id, checks in only_ours:
        lines.append("  - `%s`: %s" % (case_id, ", ".join(checks)))
    lines.append("- Cases where the original raised a check Lantas did not: %d" % len(only_orig))
    for case_id, checks in only_orig:
        lines.append("  - `%s`: %s" % (case_id, ", ".join(checks)))
    if only_ours:
        lines.append("")
        lines.append("The extra `never_learned` warning is from our simpler version of that check: the original")
        lines.append("adds precision and measurable-improvement guards before it fires, so it stays quiet on a")
        lines.append("run that is clearly moving (up or oscillating). The extra `overfitting` on `roc_overfitting`")
        lines.append("is a second disagreement in the same family. Extra findings on already-faulty runs do not")
        lines.append("change the pass/fail score or the healthy false-positive count.")
    lines.append("")
    lines.append("## Per-case results")
    lines.append("")
    lines.append("| Case | Type | Ours | Original | Expected kinds | Ours raised | Original raised |")
    lines.append("| --- | --- | --- | --- | --- | --- | --- |")
    for o, g, case in zip(ours, orig, CASES):
        def cell(r):
            if r["error"]:
                return "error"
            mark = "pass" if r["passed"] else "FAIL"
            if case["healthy"] and r["false_positives"]:
                mark += " (FP: %s)" % ", ".join(r["false_positives"])
            return mark
        ours_checks = ", ".join(o["checks"]) or "-"
        orig_checks = ", ".join(g["checks"]) or "-"
        lines.append("| %s | %s | %s | %s | %s | %s | %s |" % (
            case["id"], "healthy" if case["healthy"] else "fault", cell(o), cell(g),
            ", ".join(case["expect"]) or "-", ours_checks, orig_checks))
    lines.append("")
    ours_missed = [case["id"] for case in CASES if not next(r for r in ours if r["id"] == case["id"])["passed"]]
    orig_missed = [case["id"] for case in CASES if not next(r for r in orig if r["id"] == case["id"])["passed"]]
    lines.append("- Lantas missed: %s" % (", ".join(ours_missed) if ours_missed else "none"))
    lines.append("- Original missed: %s" % (", ".join(orig_missed) if orig_missed else "none"))
    lines.append("")
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Detection benchmark, Lantas vs original Pulse 2.0")
    parser.add_argument("--json", dest="json_path", default=None)
    parser.add_argument("--md", dest="md_path", default=None)
    parser.add_argument("--ours-only", action="store_true")
    args = parser.parse_args(argv)

    original_error = None
    if args.ours_only:
        orig_raw = {"cases": {}}
    else:
        orig_raw = run_original()
        original_error = orig_raw.get("error")
        if original_error:
            print("original engine unavailable:", original_error)

    ours, orig = [], []
    for case in CASES:
        o = summarise(case, run_ours(case))
        g = summarise(case, (orig_raw.get("cases") or {}).get(case["id"]) if not args.ours_only else None)
        ours.append(o)
        orig.append(g)

    print_report(ours, orig)
    if original_error:
        print("original error:", original_error)

    payload = {"ours": {"summary": table(ours), "cases": ours},
               "original": {"summary": table(orig), "cases": orig, "error": original_error},
               "ours_only": bool(args.ours_only)}
    if args.json_path:
        with open(args.json_path, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2, sort_keys=False)
            fh.write("\n")
        print("wrote", args.json_path)
    if args.md_path:
        with open(args.md_path, "w", encoding="utf-8") as fh:
            fh.write(markdown(ours, orig, original_error))
        print("wrote", args.md_path)
    to = table(ours)
    return 0 if (to["fault_detected"] == to["fault_total"] and to["false_positives"] == 0
                 and to["errors"] == 0) else 1


if __name__ == "__main__":
    sys.exit(main())
