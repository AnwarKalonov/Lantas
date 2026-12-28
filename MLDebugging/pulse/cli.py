"""Lantas command line: ``pulse <command> ...`` or ``lantas <command> ...``.

Run ``pulse help`` for the command list. Bare ``pulse`` opens the app.
"""
from __future__ import annotations

import json
import os
import stat
import sys
import time
from typing import Any, Dict, List, Optional, Tuple

from .core import agent, fixer, lint, verify
from .core.analysis import SessionAnalysis, list_runs
from .core.runner import run_script, watch_run
from .core.stream import find_run, list_run_dirs, run_dir_for, send_control
from .core.util import (VERSION, backups_dir, color_enabled, config_path, fmt_clock, fmt_duration, fmt_num,
                        fmt_time, load_config, paint, pulse_home, read_json, runs_dir, save_config, style_severity)

USAGE = """\
lantas {version} - a debugger for ML training runs

USAGE
  pulse                                open the app in your browser
  pulse app [--port N] [--no-browser] [--run ID]
                                       start the local app server
  pulse run <script.py> [args...] [--cwd DIR] [--quiet] [--no-live]
             [--headless] [--rounds N]    run a training script under Lantas, live
                                       (--headless: detached run/fix/re-run loop)
  pulse autofix [--rounds N] [--dry-run] [--cwd DIR] <script.py> [args...]
                                       run, apply safe fixes, re-run, up to N rounds
  pulse headless [stop [id|script]]    list or stop background autofix supervisors
  pulse pause [run] | resume [run] | stop [run]
                                       pause, resume or stop a live run's sampling
  pulse watch [run] [--no-follow] [--quiet]
                                       attach to a run (live tail, else report)
  pulse attach --pid N [--interval S]
                                       attach to a running Python process (needs py-spy)
  pulse <script.py>                    watch the run of this script that is going
  pulse sessions [--json] [--limit N]  list runs on this machine
  pulse analyze [run] [--json] [--markdown]
                                       full analysis of a run (default: latest)
  pulse report [run] [--markdown] [--pdf] [--out FILE]
                                       write a report (text, markdown, PDF or JSON)
  pulse pdf [run] [--out FILE]          export a run report as a PDF
  pulse lint [paths...] [--fix] [--json] [--include-tests]
                                       static checks for training bugs (mllint)
  pulse code [paths...] [--fix] [--yes]
                                       alias: review code with mllint
  pulse code --prompt "..." <files...> [--apply] [--yes] [--json]
                                       propose an AI edit, show the diff, apply on ask
  pulse fix [run] [--apply] [--revert ID|all] [--id ID]
                                       show or apply proposed fixes (with backups)
  pulse verify [run] [--timeout S] [--attach] [--json]
                                       re-run the script and compare before/after
  pulse explain [run] [--ai]           root cause and next steps (offline, or AI)
  pulse ask [run] "question"           ask about a run (offline, or AI if configured)
  pulse demo [healthy|diverging|silent_bug] [--run]
                                       copy (and optionally run) a demo training script
  pulse config [show|set key value|path]
                                       settings: sensitivity, interval, AI key...
  pulse version | help

A run is any ID, ID prefix, run directory, or "latest" (the default).
Set PULSE_HOME to move ~/.pulse (runs, config, backups).
"""


# ----------------------------------------------------------------------------- small helpers


def _out(text: str = "") -> None:
    sys.stdout.write(text + "\n")


def _use_color() -> bool:
    return color_enabled()


def _resolve(ref: Optional[str]) -> Optional[str]:
    ref = ref or "latest"
    directory = find_run(ref)
    if directory is None:
        _out(f"[pulse] no run matches {ref!r}. Start one with: pulse run <script.py>")
    return directory


def _lints_for(analysis: SessionAnalysis) -> List[Dict[str, Any]]:
    script = analysis.session.get("script")
    if not script or not os.path.isfile(script):
        return []
    try:
        return [f.to_dict() for f in lint.lint_file(script)]
    except Exception:
        return []


def _parse_flags(args: List[str], value_flags: Tuple[str, ...] = (), bool_flags: Tuple[str, ...] = ()) -> Tuple[Dict[str, Any], List[str]]:
    """Split --flag / --flag value / --flag=value from positionals."""
    value_flags = tuple(flag.replace("-", "_") for flag in value_flags)
    bool_flags = tuple(flag.replace("-", "_") for flag in bool_flags)
    opts: Dict[str, Any] = {}
    rest: List[str] = []
    index = 0
    while index < len(args):
        token = args[index]
        if token == "--":
            rest.extend(args[index + 1:])
            break
        if token.startswith("--") and "=" in token:
            name, value = token.split("=", 1)
            key = name[2:].replace("-", "_")
            opts[key] = value
        elif token.startswith("-") and token != "-" and len(token) > 1 and not os.path.exists(token):
            key = token.lstrip("-").replace("-", "_")
            if key in bool_flags:
                opts[key] = True
            elif key in value_flags:
                if index + 1 >= len(args):
                    raise ValueError(f"option {token} needs a value")
                index += 1
                opts[key] = args[index]
            else:
                raise ValueError(f"unknown option {token}")
        else:
            rest.append(token)
        index += 1
    return opts, rest


# ----------------------------------------------------------------------------- run / watch


def cmd_run(args: List[str]) -> int:
    opts: Dict[str, Any] = {"cwd": None, "quiet": False, "live": None, "lint": True,
                           "headless": False, "rounds": 3}
    index = 0
    while index < len(args):
        token = args[index]
        if token == "--":
            index += 1
            break
        if not token.startswith("-") or token == "-":
            break
        if token in ("-q", "--quiet"):
            opts["quiet"] = True
        elif token == "--no-live":
            opts["live"] = False
        elif token == "--live":
            opts["live"] = True
        elif token == "--no-lint":
            opts["lint"] = False
        elif token == "--headless":
            opts["headless"] = True
        elif token == "--rounds" or token.startswith("--rounds="):
            raw = token.split("=", 1)[1] if "=" in token else None
            if raw is None:
                if index + 1 >= len(args):
                    _out("pulse run: --rounds needs a number")
                    return 1
                index += 1
                raw = args[index]
            try:
                opts["rounds"] = max(1, int(raw))
            except ValueError:
                _out("pulse run: --rounds needs a whole number")
                return 1
        elif token == "--cwd":
            if index + 1 >= len(args):
                _out("pulse run: --cwd needs a directory")
                return 1
            index += 1
            opts["cwd"] = args[index]
        elif token.startswith("--cwd="):
            opts["cwd"] = token.split("=", 1)[1]
        elif token in ("-h", "--help"):
            _out("usage: pulse run <script.py> [script args...] [--cwd DIR] [--quiet] [--no-live]\n"
                 "       [--headless] [--rounds N]\n"
                 "Options must come before the script name; everything after the script is passed to it.\n"
                 "--headless starts a detached run/fix/re-run loop; see `pulse headless`.")
            return 0
        else:
            _out(f"pulse run: unknown option {token}")
            return 1
        index += 1
    if index >= len(args):
        _out("usage: pulse run <script.py> [script args...] [--cwd DIR] [--quiet] [--no-live]")
        return 1
    script = args[index]
    script_args = args[index + 1:]
    if opts["headless"]:
        from .core import headless

        try:
            pid, reg_id, log_path = headless.start(script, script_args, cwd=opts["cwd"],
                                                   rounds=int(opts["rounds"]))
        except (OSError, FileNotFoundError, ValueError) as exc:
            _out(f"[pulse] cannot start headless autofix: {exc}")
            return 1
        _out(f"[pulse] headless autofix {reg_id} started for {os.path.basename(script)} (pid {pid})")
        _out(f"        log: {log_path}")
        _out("        check it with `pulse headless`; stop it with `pulse headless stop " + reg_id + "`")
        return 0
    return run_script(script, script_args, cwd=opts["cwd"], quiet=bool(opts["quiet"]),
                      live=opts["live"], lint_after=bool(opts["lint"]))


def _latest_run_for_script(script: str) -> Optional[str]:
    target = os.path.realpath(os.path.abspath(script))
    for summary in list_runs():
        recorded = summary.get("script")
        if recorded and os.path.realpath(recorded) == target:
            return summary["id"]
    return None


def cmd_watch(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("sensitivity",), bool_flags=("quiet", "no-follow"))
    except ValueError as exc:
        _out(f"pulse watch: {exc}")
        return 1
    ref = rest[0] if rest else None
    if ref and (ref.endswith(".py") or os.path.isfile(ref)):
        found = _latest_run_for_script(ref)
        if found is None:
            _out(f"[pulse] no run for {ref} yet. Start one with: pulse run {ref}")
            return 1
        ref = found
    return watch_run(ref, quiet=bool(opts.get("quiet")), follow=not opts.get("no_follow"),
                     sensitivity=opts.get("sensitivity"))


# ----------------------------------------------------------------------------- autofix / headless


def cmd_autofix(args: List[str]) -> int:
    """`pulse autofix <script.py> [args...] [--rounds N] [--dry-run] [--cwd DIR]`."""
    from .core import headless

    opts: Dict[str, Any] = {"rounds": 3, "cwd": None, "dry_run": False, "headless_id": None}
    index = 0
    while index < len(args):
        token = args[index]
        if token == "--":
            index += 1
            break
        if not token.startswith("-") or token == "-":
            break
        if token in ("-h", "--help"):
            _out("usage: pulse autofix [--rounds N] [--dry-run] [--cwd DIR] <script.py> [script args...]\n"
                 "Runs the script under Lantas, applies a safe automatic fix when the run has a critical\n"
                 "or warning finding, re-runs it, and repeats up to --rounds times (default 3).\n"
                 "Only fixes that mllint already knows how to make are applied, each with a backup.\n"
                 "Options must come before the script name; everything after the script is passed to it.")
            return 0
        if token == "--dry-run":
            opts["dry_run"] = True
        elif token == "--rounds" or token.startswith("--rounds="):
            raw = token.split("=", 1)[1] if "=" in token else None
            if raw is None:
                if index + 1 >= len(args):
                    _out("pulse autofix: --rounds needs a number")
                    return 1
                index += 1
                raw = args[index]
            try:
                opts["rounds"] = max(1, int(raw))
            except ValueError:
                _out("pulse autofix: --rounds needs a whole number")
                return 1
        elif token == "--cwd" or token.startswith("--cwd="):
            raw = token.split("=", 1)[1] if "=" in token else None
            if raw is None:
                if index + 1 >= len(args):
                    _out("pulse autofix: --cwd needs a directory")
                    return 1
                index += 1
                raw = args[index]
            opts["cwd"] = raw
        elif token == "--headless-id" or token.startswith("--headless-id="):
            raw = token.split("=", 1)[1] if "=" in token else None
            if raw is None:
                if index + 1 >= len(args):
                    _out("pulse autofix: --headless-id needs a value")
                    return 1
                index += 1
                raw = args[index]
            opts["headless_id"] = raw
        else:
            _out(f"pulse autofix: unknown option {token}")
            return 1
        index += 1
    if index >= len(args):
        _out("usage: pulse autofix [--rounds N] [--dry-run] [--cwd DIR] <script.py> [script args...]")
        return 1
    script = args[index]
    script_args = args[index + 1:]
    headless_id = opts.get("headless_id") or os.environ.get("PULSE_HEADLESS_ID") or None
    stop_event = None
    restore = None
    if headless_id:
        import threading

        stop_event = threading.Event()
        restore = headless._install_stop_handlers(stop_event)
    try:
        return headless.autofix(script, script_args, cwd=opts.get("cwd"), rounds=int(opts["rounds"]),
                                dry_run=bool(opts["dry_run"]), stop_event=stop_event,
                                register_id=headless_id)
    finally:
        if restore is not None:
            restore()


def _tail_line(path: Optional[str], width: int = 70) -> str:
    if not path:
        return ""
    try:
        size = os.path.getsize(path)
        with open(path, "rb") as handle:
            handle.seek(max(0, size - 2000))
            lines = [line.strip() for line in handle.read().decode("utf-8", "replace").splitlines() if line.strip()]
        return (lines[-1] if lines else "")[:width]
    except OSError:
        return ""


def cmd_headless(args: List[str]) -> int:
    from .core import headless

    if args and args[0] in ("-h", "--help"):
        _out("usage: pulse headless [stop [id|script]]\n"
             "Lists the background autofix supervisors started with `pulse run --headless`.\n"
             "`pulse headless stop [id|script]` stops one (or all when no target is given).")
        return 0
    if args and args[0] == "stop":
        ok, message = headless.stop(args[1] if len(args) > 1 else None)
        _out(f"[pulse] {message}")
        return 0 if ok else 1
    entries = headless.running()
    if not entries:
        _out("No headless autofix supervisor is registered. Start one with: pulse run --headless <script.py>")
        return 0
    colour = _use_color()
    _out(paint(f"  {'ID':<22} {'STATE':<9} {'PID':>7}  {'SCRIPT':<22} {'ROUNDS':<7} LAST LOG", "bold", enabled=colour))
    for entry in entries:
        alive = bool(entry.get("alive"))
        state = "running" if alive else "finished"
        sc = "green" if alive else "yellow"
        script = os.path.basename(entry.get("script") or "?")[:21]
        rounds = str(entry.get("rounds", "?"))
        tail = _tail_line(entry.get("log"))
        _out(f"  {paint(entry['id'], 'bold', enabled=colour):<22} {paint(state, sc, enabled=colour):<9} "
             f"{int(entry.get('pid') or 0):>7}  {script:<22} {rounds:<7} {tail}")
        _out(paint(f"  log: {entry.get('log')}", "dim", enabled=colour))
    return 0


# ----------------------------------------------------------------------------- live controls


def cmd_control(action: str, args: List[str]) -> int:
    """`pulse pause|resume|stop [run]`: the same control file the app writes."""
    try:
        opts, rest = _parse_flags(args, bool_flags=("json",))
    except ValueError as exc:
        _out(f"pulse {action}: {exc}")
        return 1
    directory = _resolve(rest[0] if rest else None)
    if directory is None:
        return 1
    analysis = SessionAnalysis(directory)
    status = analysis.status()
    if status not in ("live", "starting"):
        _out(f"[pulse] {analysis.session_id} is {status}, not live: nothing to {action}.")
        return 1
    if not send_control(directory, {"action": action}):
        _out(f"[pulse] could not write a control request for {analysis.session_id}")
        return 1
    if opts.get("json"):
        _out(json.dumps({"run": analysis.session_id, "action": action, "sent": True}))
        return 0
    follow = {"pause": "sampling stops at the next tick (training keeps running). Resume with `pulse resume %s`.",
              "resume": "sampling continues.",
              "stop": "the script stops at the next tick."}[action]
    if action == "pause":
        follow = follow % analysis.session_id
    _out(f"[pulse] {action} requested for {analysis.session_id}: {follow}")
    return 0


# ----------------------------------------------------------------------------- sessions


def cmd_sessions(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("limit",), bool_flags=("json", "all"))
    except ValueError as exc:
        _out(f"pulse sessions: {exc}")
        return 1
    limit: Optional[int] = None
    if opts.get("limit"):
        try:
            limit = max(1, int(opts["limit"]))
        except ValueError:
            _out("pulse sessions: --limit needs a number")
            return 1
    elif not opts.get("all"):
        limit = 25
    summaries = list_runs(limit=limit)
    if opts.get("json"):
        _out(json.dumps(summaries, indent=2))
        return 0
    if not summaries:
        _out("No runs yet. Try one of the demos:\n  pulse demo diverging --run")
        return 0
    colour = _use_color()
    _out(paint(f"  {'RUN':<14} {'WHEN':<10} {'STATUS':<9} {'SCRIPT':<22} {'STEP':>7} {'FINDINGS':<14} VERDICT", "bold", enabled=colour))
    for item in summaries:
        sid = item["id"]
        status = item.get("status", "?")
        sc = {"live": "cyan", "finished": "green", "crashed": "bright_red", "stopped": "yellow",
              "ended": "yellow"}.get(status, "white")
        counts = item.get("severity_counts") or {}
        bits = []
        if counts.get("critical"):
            bits.append(paint(f"{counts['critical']} critical", "bright_red", "bold", enabled=colour))
        if counts.get("warning"):
            bits.append(paint(f"{counts['warning']} warn", "yellow", enabled=colour))
        if counts.get("info"):
            bits.append(paint(f"{counts['info']} info", "cyan", enabled=colour))
        findings = ", ".join(bits) if bits else paint("clean", "green", enabled=colour)
        script_name = os.path.basename(item.get("script") or item.get("script_name") or "?")[:21]
        step = item.get("step") or 0
        when = fmt_time(item.get("started"))
        title = (item.get("verdict") or {}).get("title") or ""
        _out(f"  {paint(sid, 'bold', enabled=colour):<14} {when:<10} {paint(status, sc, enabled=colour):<9} "
             f"{script_name:<22} {fmt_num(step):>7} {_pad_ansi(findings, 14)} {title}")
    _out("")
    _out(paint(f"  {len(summaries)} run(s)  ·  {runs_dir()}", "dim", enabled=colour))
    return 0


def _pad_ansi(text: str, width: int) -> str:
    import re

    visible = len(re.sub(r"\x1b\[[0-9;]*m", "", text))
    return text + " " * max(1, width - visible)


# ----------------------------------------------------------------------------- analyze / report


def cmd_analyze(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("sensitivity",), bool_flags=("json", "markdown"))
    except ValueError as exc:
        _out(f"pulse analyze: {exc}")
        return 1
    directory = _resolve(rest[0] if rest else None)
    if directory is None:
        return 1
    analysis = SessionAnalysis(directory, sensitivity=opts.get("sensitivity"))
    analysis.finalize()
    if opts.get("json"):
        _out(json.dumps(analysis.snapshot(), indent=2, default=str))
        return 0
    lints = _lints_for(analysis)
    if opts.get("markdown"):
        _out(analysis.report_markdown(lints=lints))
    else:
        _out(analysis.report_text(lints=lints))
    return 0


def cmd_report(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("out", "sensitivity"), bool_flags=("json", "markdown", "pdf"))
    except ValueError as exc:
        _out(f"pulse report: {exc}")
        return 1
    directory = _resolve(rest[0] if rest else None)
    if directory is None:
        return 1
    if opts.get("pdf"):
        from .core import pdf_report

        out = opts.get("out") or f"{os.path.basename(directory)}.pdf"
        try:
            path = pdf_report.write_pdf(directory, out)
        except Exception as exc:
            _out(f"pulse report: could not write PDF: {exc}")
            return 1
        _out(f"wrote {path}")
        return 0
    analysis = SessionAnalysis(directory, sensitivity=opts.get("sensitivity"))
    analysis.finalize()
    lints = _lints_for(analysis)
    if opts.get("json"):
        text = json.dumps(analysis.snapshot(), indent=2, default=str)
    elif opts.get("markdown"):
        text = analysis.report_markdown(lints=lints)
    else:
        text = analysis.report_text(lints=lints)
    out = opts.get("out")
    if out:
        with open(out, "w", encoding="utf-8") as handle:
            handle.write(text if text.endswith("\n") else text + "\n")
        _out(f"wrote {out}")
    else:
        _out(text)
    return 0


# ----------------------------------------------------------------------------- lint / code


def _print_lint_findings(findings: List[Any], colour: bool, stream=None) -> None:
    stream = stream or sys.stdout
    current = None
    for finding in findings:
        path = getattr(finding, "file", None) or (finding.get("file") if isinstance(finding, dict) else "")
        if path != current:
            current = path
            stream.write("\n" + paint(str(path), "bold", "orange", enabled=colour) + "\n")
        get = finding.get if isinstance(finding, dict) else (lambda key, default=None: getattr(finding, key, default))
        severity = get("severity", "info")
        line = get("line")
        rule = get("rule", "")
        message = get("message", "")
        fixable = get("fixable", bool(get("fix")))
        loc = f"{line:>4}" if line else "   -"
        tag = style_severity(severity, text=severity.upper()[:4], enabled=colour)
        mark = paint("  auto-fix", "green", enabled=colour) if fixable else ""
        stream.write(f"  {loc}  {tag}  {paint(str(rule), 'bold', enabled=colour)}{mark}\n")
        stream.write(f"        {message}\n")
        why = get("why")
        if why:
            stream.write(paint(f"        why: {why}", "dim", enabled=colour) + "\n")
    stream.flush()


def _lint_counts(findings: List[Any]) -> Dict[str, int]:
    counts = {"critical": 0, "warning": 0, "info": 0, "fixable": 0}
    for finding in findings:
        get = finding.get if isinstance(finding, dict) else (lambda key, default=None: getattr(finding, key, default))
        severity = get("severity", "info")
        if severity in counts:
            counts[severity] += 1
        if get("fixable", bool(get("fix"))):
            counts["fixable"] += 1
    return counts


def cmd_lint(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("limit",), bool_flags=("json", "fix", "yes", "include-tests"))
    except ValueError as exc:
        _out(f"pulse lint: {exc}")
        return 1
    paths = rest or ["."]
    colour = _use_color()
    if opts.get("fix"):
        return _lint_and_fix(paths, opts, colour)
    findings = lint.lint_paths(paths, limit=int(opts.get("limit") or 200), include_tests=bool(opts.get("include_tests")))
    if opts.get("json"):
        _out(json.dumps([f.to_dict() for f in findings], indent=2))
    elif not findings:
        _out(paint("  mllint: no findings.", "green", enabled=colour))
    else:
        _print_lint_findings(findings, colour)
        counts = _lint_counts(findings)
        _out("")
        _out(f"  {counts['critical']} critical · {counts['warning']} warning · {counts['info']} info"
             + (f" · {counts['fixable']} auto-fixable (pulse lint --fix)" if counts["fixable"] else ""))
    counts = _lint_counts(findings)
    return 1 if (counts["critical"] or counts["warning"]) and not opts.get("json") else 0


def _lint_and_fix(paths: List[str], opts: Dict[str, Any], colour: bool) -> int:
    files = lint.collect_python_files(paths, limit=int(opts.get("limit") or 200), include_tests=True)
    applied = 0
    failed = 0
    for path in files:
        # Every edit changes the file, so proposals are regenerated after each apply (their base hash
        # must match the current file). One fix per round, up to a sane cap per file.
        for _round in range(25):
            try:
                records = fixer.lint_fix_records(path)
            except Exception as exc:
                _out(f"  {path}: {exc}")
                failed += 1
                break
            if not records:
                break
            record = records[0]
            try:
                fixer.apply_record(record, None)
                applied += 1
                _out(f"  {paint('fixed', 'green', 'bold', enabled=colour)} {os.path.basename(path)}:{record.get('line', '?')}  "
                     f"{record['title']}  ({record['rule']})")
            except fixer.FixError as exc:
                failed += 1
                _out(f"  {paint('skipped', 'yellow', enabled=colour)} {os.path.basename(path)}  {record['title']}: {exc}")
                break
    remaining = lint.lint_paths(paths, limit=int(opts.get("limit") or 200), include_tests=True)
    if opts.get("json"):
        _out(json.dumps({"applied": applied, "failed": failed,
                         "remaining": [f.to_dict() for f in remaining]}, indent=2))
    else:
        if applied or failed:
            _out("")
        _out(f"  {applied} fix(es) applied" + (f", {failed} skipped" if failed else "")
             + (f"; {len(remaining)} finding(s) remain" if remaining else "; no findings remain"))
        if remaining:
            _print_lint_findings(remaining, colour)
    counts = _lint_counts(remaining)
    return 1 if (counts["critical"] or counts["warning"]) and not opts.get("json") else 0


def cmd_code(args: List[str]) -> int:
    # `pulse code --prompt "..." <files...>`: AI edit from the terminal.
    if any(a in ("--prompt", "-p") or a.startswith(("--prompt=", "-p=")) or a in ("-h", "--help")
           for a in args):
        from .core import prompt_patch

        return prompt_patch.cli_prompt(args)
    # `pulse code [paths...] [--fix|--yes]` - original Pulse's code review entry point.
    if "--yes" in args and "--fix" not in args:
        args = ["--fix" if a == "--yes" else a for a in args]
    return cmd_lint(args)


# ----------------------------------------------------------------------------- fix


def _print_record(record: Dict[str, Any], colour: bool, show_diff: bool = True) -> None:
    status = record.get("status", "proposed")
    sc = {"proposed": "cyan", "applied": "green", "reverted": "yellow"}.get(status, "white")
    _out(f"  {paint(status.upper().ljust(8), sc, 'bold', enabled=colour)} {paint(record['id'], 'dim', enabled=colour)}  "
         f"{style_severity(record.get('severity', 'info'), enabled=colour)} {paint(record['title'], 'bold', enabled=colour)}"
         + paint(f"  [{record.get('rule')}]  {os.path.basename(record.get('file') or '')}", "dim", enabled=colour))
    if record.get("rationale"):
        _out(f"           {record['rationale']}")
    if show_diff and record.get("diff"):
        for line in record["diff"].splitlines():
            if line.startswith("+++") or line.startswith("---"):
                continue
            if line.startswith("+"):
                _out(paint("           " + line, "green", enabled=colour))
            elif line.startswith("-"):
                _out(paint("           " + line, "bright_red", enabled=colour))
            elif line.startswith("@@"):
                _out(paint("           " + line, "dim", enabled=colour))


def _run_for_fixes(ref: Optional[str], script: Optional[str]) -> Tuple[Optional[str], Optional[Dict[str, Any]]]:
    """Find the run directory (and its analysis) for fix commands."""
    directory = find_run(ref or "latest")
    if directory is None:
        _out(f"[pulse] no run matches {ref or 'latest'!r}. Start one with: pulse run <script.py>")
    return directory, None


def cmd_fix(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("id", "revert", "run", "sensitivity"), bool_flags=("apply", "json", "all"))
    except ValueError as exc:
        _out(f"pulse fix: {exc}")
        return 1
    colour = _use_color()
    ref = opts.get("run") or (rest[0] if rest else None)
    directory, _ = _run_for_fixes(ref, None)
    if directory is None:
        return 1
    analysis = SessionAnalysis(directory, sensitivity=opts.get("sensitivity"))
    analysis.finalize()
    script = analysis.session.get("script")
    records = fixer.sync_lint_fixes(directory, script)

    if opts.get("revert"):
        target = opts["revert"]
        wanted = [r for r in records if r.get("status") == "applied" and (target in ("all", "true") or r["id"] == target)]
        if not wanted:
            _out("  nothing to revert" if target in ("all", "true") else f"  no applied fix with id {target}")
            return 0
        for record in reversed(wanted):
            try:
                fixer.revert_record(record, directory)
                _out(f"  {paint('reverted', 'yellow', 'bold', enabled=colour)} {record['id']}  {record['title']}")
            except fixer.FixError as exc:
                _out(f"  {paint('failed', 'bright_red', enabled=colour)} {record['id']}  {exc}")
                return 1
        if opts.get("json"):
            _out(json.dumps(fixer.load_records(directory), indent=2))
        return 0

    if opts.get("apply"):
        candidates = [r for r in records if r.get("status") == "proposed"]
        if opts.get("id"):
            candidates = [r for r in candidates if r["id"] == opts["id"]]
        if not candidates:
            _out("  no proposed fixes to apply. (pulse fix re-scans the script's lint findings each time.)")
            return 0
        applied = 0
        # Re-sync after each apply: a record's base hash must match the file, and earlier edits change it.
        for _round in range(25):
            pending = [r for r in fixer.sync_lint_fixes(directory, script)
                       if r.get("status") == "proposed" and (not opts.get("id") or r["id"] == opts["id"])]
            if not pending:
                break
            record = pending[0]
            try:
                fixer.apply_record(record, directory)
                applied += 1
                _out(f"  {paint('applied', 'green', 'bold', enabled=colour)} {record['id']}  {record['title']}"
                     f"  ({os.path.basename(record['file'])}:{record.get('line', '?')})")
                _out(paint(f"           backup: {record.get('backup')}", "dim", enabled=colour))
            except fixer.FixError as exc:
                _out(f"  {paint('skipped', 'yellow', enabled=colour)} {record['id']}  {record['title']}: {exc}")
                break
        if opts.get("json"):
            _out(json.dumps(fixer.load_records(directory), indent=2))
        elif applied:
            _out("")
            _out(f"  {applied} fix(es) applied. Next: {paint(f'pulse verify {analysis.session_id}', 'bold', enabled=colour)}"
                 f"  (re-runs the script and checks the findings are gone)")
            _out(f"  Undo with: pulse fix {analysis.session_id} --revert all")
        return 0 if applied or not candidates else 1

    # list mode
    if opts.get("json"):
        _out(json.dumps(records, indent=2))
        return 0
    proposed = [r for r in records if r.get("status") == "proposed"]
    applied = [r for r in records if r.get("status") == "applied"]
    other = [r for r in records if r.get("status") not in ("proposed", "applied")]
    _out(paint(f"  FIXES FOR {analysis.session_id}", "bold", "orange", enabled=colour)
         + paint(f"  ·  {script or 'no script'}", "dim", enabled=colour))
    _out("")
    if not records:
        _out("  No lint-fixable issues in this run's script. Nothing to patch.")
        return 0
    for record in proposed:
        _print_record(record, colour)
        _out("")
    for record in applied:
        _print_record(record, colour, show_diff=False)
        _out(f"           applied · backup: {record.get('backup')}")
    for record in other:
        _print_record(record, colour, show_diff=False)
    _out("")
    if proposed:
        _out(f"  Apply with: {paint(f'pulse fix {analysis.session_id} --apply', 'bold', enabled=colour)}"
             f"   (backups are written to {backups_dir()})")
    if applied:
        _out(f"  Check with: {paint(f'pulse verify {analysis.session_id}', 'bold', enabled=colour)}")
    return 0


# ----------------------------------------------------------------------------- verify


def _verdict_colour(verdict: str) -> str:
    return {"RECOVERED": "green", "CLEAR": "green", "HEALTHY": "cyan", "IMPROVED": "green",
            "PARTIAL": "yellow", "NOT FIXED": "yellow", "REGRESSED": "bright_red"}.get(verdict, "white")


def print_verify_result(result: Dict[str, Any], colour: Optional[bool] = None) -> None:
    colour = _use_color() if colour is None else colour
    verdict = result.get("verdict", "?")
    vc = _verdict_colour(verdict)
    _out("")
    _out("  " + paint(verdict, vc, "bold", enabled=colour) + "  " + paint(result.get("headline", ""), "bold", enabled=colour))
    if result.get("detail"):
        _out("    " + paint(result["detail"], "dim", enabled=colour))
    before, after = result.get("before", {}), result.get("after", {})
    _out("")
    _out(f"  before  {paint(str(before.get('id')), 'bold', enabled=colour)}  ·  {before.get('status')}  ·  "
         f"{before.get('findings', 0)} finding(s)  ·  {fmt_duration(before.get('duration'))}")
    _out(f"  after   {paint(str(after.get('id')), 'bold', enabled=colour)}  ·  {after.get('status')}  ·  "
         f"{after.get('findings', 0)} finding(s)  ·  {fmt_duration(after.get('duration'))}")
    for label, key in (("resolved", "green"), ("still present", "yellow"), ("new", "bright_red")):
        items = result.get(key.replace(" ", "_"), []) or []
        if not items:
            continue
        _out("")
        _out(f"  {label.upper()} ({len(items)})")
        for finding in items:
            _out(f"    {style_severity(finding.get('severity', 'info'), enabled=colour)} "
                 f"{finding.get('title') or finding.get('check')} [{finding.get('variable')}]")
    metrics = result.get("metrics") or {}
    change = metrics.get("loss_change")
    if change:
        def describe_loss(last, drop):
            try:
                number = float(last)
            except (TypeError, ValueError):
                return "not finite"
            if number != number or number in (float("inf"), float("-inf")):
                return "not finite"
            if drop is None or drop != drop:
                return fmt_num(number)
            percent = 100.0 * float(drop)
            if percent >= 0:
                return f"{fmt_num(number)} (fell {percent:.1f}% from start)"
            return f"{fmt_num(number)} (rose {abs(percent):.1f}% from start)"

        _out("")
        _out(f"  loss  before: {describe_loss(change.get('before_last'), change.get('before_drop'))}"
             f"   after: {describe_loss(change.get('after_last'), change.get('after_drop'))}")
    _out("")


def _verify_attached(directory: str, timeout: float, colour: bool) -> Dict[str, Any]:
    """Re-run with a live one-line progress display, then compare before and after."""
    before = SessionAnalysis(directory)
    before.finalize()
    info = verify.start_rerun(before)
    after_id = info["after_id"]
    after_dir = run_dir_for(after_id)
    interactive = sys.stdout.isatty()
    _out(paint(f"  attached to re-run {after_id}", "dim", enabled=colour))
    deadline = time.time() + max(1.0, timeout)
    last_line = ""
    try:
        while time.time() < deadline:
            state = read_json(os.path.join(after_dir, "state.json"), {}) or {}
            step = state.get("step")
            started = os.path.isfile(os.path.join(after_dir, "session.json"))
            line = (f"  re-run {after_id}: step {fmt_num(step) if step is not None else '…'}"
                    + ("" if state.get("finished") or not started
                       else "  ·  " + SessionAnalysis(after_dir).status()))
            if interactive and line != last_line:
                sys.stdout.write("\r" + line + "            ")
                sys.stdout.flush()
                last_line = line
            status = SessionAnalysis(after_dir).status() if started else "starting"
            if started and status in ("finished", "crashed", "stopped", "ended"):
                break
            time.sleep(0.25)
    except KeyboardInterrupt:
        _out("\n  stopped watching; comparing what was recorded so far")
    if interactive and last_line:
        sys.stdout.write("\n")
        sys.stdout.flush()
    return verify.wait_and_compare(before.session_id, after_id, timeout=timeout, poll=0.2, process=None)


def cmd_verify(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("timeout", "sensitivity"), bool_flags=("json", "attach"))

    except ValueError as exc:
        _out(f"pulse verify: {exc}")
        return 1
    directory = _resolve(rest[0] if rest else None)
    if directory is None:
        return 1
    timeout = 900.0
    if opts.get("timeout"):
        try:
            timeout = float(opts["timeout"])
        except ValueError:
            _out("pulse verify: --timeout needs seconds")
            return 1
    colour = _use_color()
    if not opts.get("json"):
        _out(f"  Re-running the script to verify… (timeout {int(timeout)}s)")
    try:
        if opts.get("attach") and not opts.get("json"):
            result = _verify_attached(directory, timeout, colour)
        else:
            result = verify.verify_run(directory, timeout=timeout)
    except (ValueError, FileNotFoundError, TimeoutError) as exc:
        _out(f"[pulse] cannot verify: {exc}")
        return 1
    if opts.get("json"):
        _out(json.dumps(result, indent=2, default=str))
    else:
        print_verify_result(result, colour)
        _out(paint(f"  open the comparison: pulse app --run {result['after'].get('id')}", "dim", enabled=colour))
    return 0 if result.get("verdict") in ("RECOVERED", "CLEAR", "HEALTHY", "IMPROVED") else 2


# ----------------------------------------------------------------------------- explain / ask


def cmd_explain(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, bool_flags=("ai", "json"))
    except ValueError as exc:
        _out(f"pulse explain: {exc}")
        return 1
    directory = _resolve(rest[0] if rest else None)
    if directory is None:
        return 1
    analysis = SessionAnalysis(directory)
    analysis.finalize()
    snap = analysis.snapshot()
    lints = _lints_for(analysis)
    result = agent.explain(snap, lints, use_ai=bool(opts.get("ai")))
    if opts.get("json"):
        _out(json.dumps(result, indent=2, default=str))
        return 0
    colour = _use_color()
    mode = "AI · " + str(result.get("model")) if result.get("mode") == "ai" else "offline diagnostician (no model key needed)"
    _out("")
    _out("  " + paint("EXPLAIN", "bold", "orange", enabled=colour) + paint(f"  {analysis.session_id}  ·  {mode}", "dim", enabled=colour))
    _out("")
    for line in str(result.get("reply") or "").splitlines():
        _out("  " + line)
    _out("")
    return 0


def cmd_ask(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, value_flags=("run", "sensitivity"), bool_flags=("json",))
    except ValueError as exc:
        _out(f"pulse ask: {exc}")
        return 1
    ref = opts.get("run") or "latest"
    question = " ".join(rest).strip()
    if not question and not sys.stdin.isatty():
        question = sys.stdin.read().strip()
    if not question:
        _out('usage: pulse ask [--run ID] "your question"   e.g. pulse ask "why is the loss stuck?"')
        return 1
    directory = _resolve(ref)
    if directory is None:
        return 1
    analysis = SessionAnalysis(directory)
    analysis.finalize()
    snap = analysis.snapshot()
    lints = _lints_for(analysis)
    result = agent.answer(question, snap, lints)
    if opts.get("json"):
        _out(json.dumps(result, indent=2, default=str))
        return 0
    colour = _use_color()
    mode = "AI · " + str(result.get("model")) if result.get("mode") == "ai" else "offline"
    _out("")
    _out("  " + paint("Q", "bold", "orange", enabled=colour) + "  " + question)
    _out(paint(f"  A  ({mode})", "dim", enabled=colour))
    _out("")
    for line in str(result.get("reply") or "").splitlines():
        _out("  " + line)
    _out("")
    return 0


# ----------------------------------------------------------------------------- demo


DEMOS: List[Tuple[str, str]] = [
    ("healthy", "a correct run: zero findings"),
    ("diverging", "lr = 2.4 diverges; lint + fix + verify recover it"),
    ("silent_bug", "labels zeroed + stale val_loss: suspiciously perfect metrics"),
]


def demo_dir() -> str:
    return os.path.join(pulse_home(), "demos")


def cmd_demo(args: List[str]) -> int:
    try:
        opts, rest = _parse_flags(args, bool_flags=("run", "reset", "list", "quiet"))
    except ValueError as exc:
        _out(f"pulse demo: {exc}")
        return 1
    names = [name for name, _ in DEMOS]
    if opts.get("list") or not rest:
        _out("")
        _out("  " + paint("DEMOS", "bold", "orange", enabled=_use_color()))
        for name, blurb in DEMOS:
            _out(f"    {paint(name.ljust(11), 'bold')} {blurb}")
        _out("")
        _out("  Copy one (and run it):  pulse demo diverging --run")
        _out("  Then fix and verify:    pulse fix --apply && pulse verify")
        _out("")
        return 0
    name = rest[0].lower()
    if name.endswith(".py"):
        name = name[:-3]
    if name not in names:
        _out(f"pulse demo: unknown demo {rest[0]!r}. Choose one of: {', '.join(names)}")
        return 1
    source = os.path.join(os.path.dirname(os.path.abspath(__file__)), "demos", name + ".py")
    target_dir = demo_dir()
    os.makedirs(target_dir, exist_ok=True)
    target = os.path.join(target_dir, name + ".py")
    if opts.get("reset") or not os.path.isfile(target):
        with open(source, "r", encoding="utf-8") as handle:
            text = handle.read()
        with open(target, "w", encoding="utf-8") as handle:
            handle.write(text)
    colour = _use_color()
    if opts.get("run"):
        return run_script(target, [], quiet=bool(opts.get("quiet")), lint_after=True)
    _out("")
    _out("  " + paint("DEMO", "bold", "orange", enabled=colour) + f"  {name}  ·  {target}")
    _out("")
    _out(f"  pulse run {target}")
    _out(f"  pulse lint {target}")
    if name == "diverging":
        _out("  pulse fix --apply && pulse verify")
    _out(f"  pulse app --run latest")
    _out("")
    return 0


# ----------------------------------------------------------------------------- config


def cmd_config(args: List[str]) -> int:
    rest = list(args)
    if not rest or rest[0] in ("show", "list", "--json", "json"):
        as_json = "--json" in rest or "json" in rest
        config = load_config()
        settings = agent.ai_settings()
        ai_view = {"configured": settings["configured"], "model": settings["model"],
                   "base_url": settings["base_url"], "api_key": ("set via " + settings["source"]) if settings["configured"] else None}
        view = {"sensitivity": config.get("sensitivity"), "interval": config.get("interval"),
                "tensor_interval": config.get("tensor_interval"), "layer_hooks": config.get("layer_hooks"),
                "ai": ai_view, "home": pulse_home(), "config_path": config_path(),
                "runs_dir": runs_dir(), "backups_dir": backups_dir(), "version": VERSION}
        if as_json:
            _out(json.dumps(view, indent=2))
            return 0
        colour = _use_color()
        _out("")
        _out("  " + paint("PULSE CONFIG", "bold", "orange", enabled=colour) + paint(f"  {config_path()}", "dim", enabled=colour))
        rows = [("sensitivity", f"{config.get('sensitivity')}  (0.05 quiet … 0.95 eager)"),
                ("interval", f"{config.get('interval')} s  (sampling interval)"),
                ("tensor_interval", f"{config.get('tensor_interval')} s  (tensor statistics)"),
                ("layer_hooks", str(config.get("layer_hooks"))),
                ("ai", ("configured · " + settings["model"] + " @ " + settings["base_url"]) if settings["configured"]
                 else "offline mode (no model key) - set PULSE_API_KEY or: pulse config set ai.api_key <key>"),
                ("home", pulse_home())]
        for key, value in rows:
            _out(f"  {paint(key.ljust(16), 'bold', enabled=colour)} {value}")
        _out("")
        _out(paint("  set: pulse config set sensitivity 0.5 | interval 0.05 | layer_hooks off | ai.model gpt-4o-mini | "
                   "ai.base_url URL | ai.api_key KEY | ai.clear", "dim", enabled=colour))
        _out("")
        return 0
    if rest[0] == "path":
        _out(config_path())
        return 0
    if rest[0] == "set":
        if len(rest) < 3:
            _out("usage: pulse config set <key> <value>")
            return 1
        key, value = rest[1], " ".join(rest[2:])
        return _config_set(key, value)
    _out("usage: pulse config [show|path|set key value]")
    return 1


def _config_set(key: str, value: str) -> int:
    data = load_config()
    key = key.lower()
    try:
        if key == "sensitivity":
            number = float(value)
            if not 0.05 <= number <= 0.95:
                raise ValueError("sensitivity must be between 0.05 and 0.95")
            data["sensitivity"] = number
        elif key == "interval":
            number = float(value)
            if not 0.005 <= number <= 30:
                raise ValueError("interval must be between 0.005 and 30 seconds")
            data["interval"] = number
        elif key == "tensor_interval":
            number = float(value)
            if not 0.1 <= number <= 3600:
                raise ValueError("tensor_interval must be between 0.1 and 3600 seconds")
            data["tensor_interval"] = number
        elif key == "layer_hooks":
            data["layer_hooks"] = value.strip().lower() in ("1", "true", "on", "yes")
        elif key in ("ai.base_url", "ai.model"):
            data["ai"][key.split(".", 1)[1]] = value.strip()
        elif key == "ai.api_key":
            data["ai"]["api_key"] = value.strip()
            _out("  saved. The key is stored in the config file with owner-only permissions.")
        elif key in ("ai.clear", "ai.reset"):
            data["ai"] = {"base_url": "", "model": "", "api_key": ""}
        else:
            raise ValueError(f"unknown key {key!r}")
    except ValueError as exc:
        _out(f"pulse config: {exc}")
        return 1
    save_config(data)
    _out(f"  {key} = {'(hidden)' if key == 'ai.api_key' else value}")
    return 0


# ----------------------------------------------------------------------------- app


def cmd_app(args: List[str]) -> int:
    from .app.server import serve

    try:
        opts, rest = _parse_flags(args, value_flags=("port", "run"), bool_flags=("no-browser", "debug", "quiet"))
    except ValueError as exc:
        _out(f"pulse app: {exc}")
        return 1
    port = 8765
    if opts.get("port"):
        try:
            port = int(opts["port"])
            if not 1 <= port <= 65535:
                raise ValueError
        except ValueError:
            _out("pulse app: --port needs a number between 1 and 65535")
            return 1
    try:
        serve(host="127.0.0.1", port=port, open_browser=not opts.get("no_browser"),
              run=opts.get("run"), quiet=bool(opts.get("quiet")))
    except KeyboardInterrupt:
        _out("\n[pulse] app stopped.")
    except OSError as exc:
        _out(f"pulse app: cannot start the server: {exc}")
        return 1
    return 0


# ----------------------------------------------------------------------------- dispatch


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    try:
        if not argv:
            return cmd_app([])
        first = argv[0]
        if first in ("-h", "--help", "help"):
            _out(USAGE.format(version=VERSION).rstrip())
            return 0
        if first in ("-V", "--version", "version"):
            _out(f"lantas {VERSION}")
            return 0
        if first == "app":
            return cmd_app(argv[1:])
        if first == "run":
            return cmd_run(argv[1:])
        if first == "watch" or first == "console":
            return cmd_watch(argv[1:])
        if first == "attach":
            if not argv[1:] or any(a in ("-h", "--help") or a.startswith("--pid") or a.startswith("--interval")
                                   for a in argv[1:]):
                from .core import attach as _attach

                return _attach.attach_command(argv[1:])
            return cmd_watch(argv[1:])
        if first == "autofix":
            return cmd_autofix(argv[1:])
        if first == "headless":
            return cmd_headless(argv[1:])
        if first in ("pause", "resume", "stop"):
            return cmd_control(first, argv[1:])
        if first == "sessions":
            return cmd_sessions(argv[1:])
        if first == "analyze":
            return cmd_analyze(argv[1:])
        if first == "report":
            return cmd_report(argv[1:])
        if first == "pdf":
            from .core import pdf_report

            return pdf_report.cli_pdf(argv[1:])
        if first == "lint":
            return cmd_lint(argv[1:])
        if first == "code":
            return cmd_code(argv[1:])
        if first == "fix":
            return cmd_fix(argv[1:])
        if first == "verify":
            return cmd_verify(argv[1:])
        if first == "explain":
            return cmd_explain(argv[1:])
        if first == "ask":
            return cmd_ask(argv[1:])
        if first == "demo":
            return cmd_demo(argv[1:])
        if first in ("config", "settings"):
            return cmd_config(argv[1:])
        if first == "brain":
            from . import brain

            return brain.main(argv[1:])
        # `pulse train.py` - watch the run of this script that is already going
        if not first.startswith("-") and (first.endswith(".py") or os.path.isfile(first)):
            found = _latest_run_for_script(first)
            if found is None:
                _out(f"[pulse] no run for {first} yet. Start one with: pulse run {first}")
                return 1
            return watch_run(found, follow="--no-follow" not in argv[1:])
        _out(f"pulse: unknown command {first!r}\n")
        _out(USAGE.format(version=VERSION).rstrip())
        return 1
    except KeyboardInterrupt:
        _out("\n[pulse] interrupted.")
        return 130
    except BrokenPipeError:
        try:
            sys.stdout.close()
        except Exception:
            pass
        return 0
