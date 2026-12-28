"""Run a training script under Pulse, and watch an existing run live.

``pulse run script.py`` is ``python script.py`` with Pulse switched on:

* ``auto_track()`` is added to the *parsed* script in memory (never written to
  disk) and the result is compiled under the script's real filename and run in
  this process with the same ``__main__``, ``sys.argv``, ``sys.path[0]`` and
  working directory that ``python script.py`` would give it. Tracebacks show the
  user's file and line numbers.
* If the script already imports pulse, it runs unchanged.
* While the script runs, a background watcher tails the spool, runs the
  detection engine, prints findings as they are raised and keeps a one-line
  live status on a terminal.
* At the end, the script's exit code is preserved and the full report is printed.
"""
from __future__ import annotations

import ast
import builtins
import os
import sys
import threading
import time
import tokenize
import traceback
import types
from typing import Any, Callable, Dict, List, Optional, Tuple

from .analysis import SessionAnalysis
from .stream import find_run, run_dir_for
from .util import (VERSION, color_enabled, ensure_dir, fmt_duration, fmt_num, new_session_id,
                   paint, style_severity)


# ----------------------------------------------------------------------------- AST injection


class _InjectAutoTrack(ast.NodeTransformer):
    """Insert ``__import__("pulse").auto_track()`` where training starts.

    First inside a top-level ``if __name__ == "__main__":`` block when the script
    has one; otherwise right after the leading block of imports and docstring,
    never after code that already executes.
    """

    def _call(self, anchor: ast.AST) -> ast.Expr:
        call = ast.Expr(value=ast.Call(
            func=ast.Attribute(
                value=ast.Call(func=ast.Name(id="__import__", ctx=ast.Load()),
                               args=[ast.Constant(value="pulse")], keywords=[]),
                attr="auto_track", ctx=ast.Load()),
            args=[], keywords=[]))
        ast.copy_location(call, anchor)
        ast.fix_missing_locations(call)
        return call

    @staticmethod
    def _is_import_only(stmt: ast.AST) -> bool:
        if isinstance(stmt, (ast.Import, ast.ImportFrom)):
            return True
        if isinstance(stmt, (ast.Try, ast.If)):
            parts = list(stmt.body) + list(stmt.orelse) + list(getattr(stmt, "finalbody", []))
            for handler in getattr(stmt, "handlers", []):
                parts.extend(handler.body)
            return bool(parts) and all(
                isinstance(part, ast.Pass) or _InjectAutoTrack._is_import_only(part) for part in parts)
        return False

    @staticmethod
    def _is_main_guard(test: ast.AST) -> bool:
        if not (isinstance(test, ast.Compare) and len(test.ops) == 1
                and isinstance(test.ops[0], ast.Eq) and len(test.comparators) == 1):
            return False
        left, right = test.left, test.comparators[0]

        def is_name(node: ast.AST) -> bool:
            return isinstance(node, ast.Name) and node.id == "__name__"

        def is_main(node: ast.AST) -> bool:
            return isinstance(node, ast.Constant) and node.value == "__main__"

        return (is_name(left) and is_main(right)) or (is_name(right) and is_main(left))

    def visit_Module(self, node: ast.Module) -> ast.Module:
        if not node.body:
            return node
        guard = next((s for s in node.body if isinstance(s, ast.If) and self._is_main_guard(s.test)), None)
        if guard is not None and guard.body:
            guard.body.insert(0, self._call(guard.body[0]))
            return node
        idx = 0
        first = node.body[0]
        if (isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant)
                and isinstance(first.value.value, str)):
            idx = 1
        while idx < len(node.body) and self._is_import_only(node.body[idx]):
            idx += 1
        anchor = node.body[idx] if idx < len(node.body) else node.body[-1]
        node.body.insert(idx, self._call(anchor))
        return node


def uses_pulse(tree: ast.AST) -> bool:
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name == "pulse" or alias.name.startswith("pulse."):
                    return True
        elif isinstance(node, ast.ImportFrom) and node.module:
            if node.module == "pulse" or node.module.startswith("pulse."):
                return True
    return False


def prepare_script(script_path: str, source: str) -> Tuple[types.CodeType, bool]:
    """Parse, inject auto_track() when needed, and compile. Raises SyntaxError."""
    tree = ast.parse(source, filename=script_path)
    injected = False
    if not uses_pulse(tree):
        _InjectAutoTrack().visit(tree)
        ast.fix_missing_locations(tree)
        injected = True
    code = compile(tree, script_path, "exec", dont_inherit=True)
    return code, injected


def _set_process_view(script_path: str, script_args: List[str], argv0: str) -> None:
    script_dir = os.path.dirname(os.path.realpath(script_path))
    sys.argv = [argv0] + list(script_args)
    if not sys.path or sys.path[0] != script_dir:
        sys.path.insert(0, script_dir)


def _exit_code(exc: SystemExit) -> int:
    code = exc.code
    if code is None:
        return 0
    if isinstance(code, int):
        return code
    print(code, file=sys.stderr)
    return 1


def _execute(code: types.CodeType, script_path: str) -> Tuple[int, bool]:
    """Run compiled script code as __main__. Returns (exit_code, interrupted)."""
    main_module = types.ModuleType("__main__")
    main_module.__file__ = script_path
    main_module.__builtins__ = builtins
    sys.modules["__main__"] = main_module
    interrupted = False
    try:
        exec(code, main_module.__dict__)
    except SystemExit as exc:
        return _exit_code(exc), False
    except KeyboardInterrupt:
        interrupted = True
        return 130, True
    except BaseException:
        exc_type, exc_value, tb = sys.exc_info()
        while tb is not None and tb.tb_frame.f_code is _execute.__code__:
            tb = tb.tb_next
        exc_value = exc_value.with_traceback(tb)
        sys.last_type, sys.last_value, sys.last_traceback = exc_type, exc_value, tb
        if sys.version_info >= (3, 12):
            sys.last_exc = exc_value
        try:
            sys.excepthook(exc_type, exc_value, tb)
        except SystemExit as hook_exit:
            return _exit_code(hook_exit), False
        except BaseException:
            print("Error in sys.excepthook:", file=sys.stderr)
            traceback.print_exc()
            print("\nOriginal exception was:", file=sys.stderr)
            traceback.print_exception(exc_type, exc_value, tb)
        return 1, False
    finally:
        sys.settrace(None)
    return 0, False


# ----------------------------------------------------------------------------- live watching


_WATCH_POLL = 0.12


class LiveWatcher(threading.Thread):
    """Tails a run directory, feeds the analysis, and reports raised/cleared findings."""

    def __init__(self, directory: str, *, analysis: Optional[SessionAnalysis] = None,
                 on_raise: Optional[Callable[[Dict[str, Any]], None]] = None,
                 on_clear: Optional[Callable[[Dict[str, Any]], None]] = None,
                 poll: float = _WATCH_POLL, sensitivity: Any = None) -> None:
        super().__init__(name="pulse-watcher", daemon=True)
        self.directory = directory
        self.analysis = analysis
        self.on_raise = on_raise
        self.on_clear = on_clear
        self.poll = poll
        self.sensitivity = sensitivity
        self.known: set = set()
        self._stop_event = threading.Event()
        self.error: Optional[str] = None
        if self.analysis is not None:
            self.known = set(self.analysis.findings)
            self.known.update(("mirrored_metric", f["variable"]) for f in self.analysis._supplementary_findings())

    def stop(self) -> None:
        self._stop_event.set()

    def run(self) -> None:
        waited = 0.0
        while not self._stop_event.is_set():
            if self.analysis is None:
                if os.path.isfile(os.path.join(self.directory, "session.json")):
                    try:
                        self.analysis = SessionAnalysis(self.directory, sensitivity=self.sensitivity)
                        self.known = set(self.analysis.findings)
                        for finding in self.analysis._supplementary_findings():
                            self.known.add((finding["check"], finding["variable"]))
                    except Exception as exc:
                        self.error = f"{type(exc).__name__}: {exc}"
                else:
                    waited += self.poll
                    if waited < 20.0:
                        self._stop_event.wait(self.poll)
                        continue
            analysis = self.analysis
            if analysis is not None:
                try:
                    analysis.refresh()
                    if analysis._dirty:
                        analysis.maybe_detect()
                    keys = set(analysis.findings)
                    for finding in analysis._supplementary_findings():
                        keys.add((finding["check"], finding["variable"]))
                    new_keys = keys - self.known
                    if new_keys:
                        raised = analysis.all_findings()
                        for finding in raised:
                            if (finding.get("check"), finding.get("variable")) in new_keys and self.on_raise:
                                try:
                                    self.on_raise(finding)
                                except Exception:
                                    pass
                    gone = self.known - keys
                    if gone and self.on_clear:
                        for finding in analysis.all_findings():
                            pass
                        for key in gone:
                            try:
                                self.on_clear({"check": key[0], "variable": key[1]})
                            except Exception:
                                pass
                    self.known = keys
                    if analysis.status() not in ("live", "starting"):
                        # one last read so the final frames and the finished event are in
                        self._stop_event.wait(0.08)
                        analysis.refresh()
                        analysis.maybe_detect(force=True)
                        break
                except Exception as exc:
                    self.error = f"{type(exc).__name__}: {exc}"
            self._stop_event.wait(self.poll)

    def finish(self, timeout: float = 4.0) -> Optional[SessionAnalysis]:
        self.stop()
        try:
            self.join(timeout)
        except Exception:
            pass
        if self.analysis is None and os.path.isfile(os.path.join(self.directory, "session.json")):
            try:
                self.analysis = SessionAnalysis(self.directory, sensitivity=self.sensitivity)
            except Exception:
                self.analysis = None
        if self.analysis is not None:
            try:
                self.analysis.finalize()
            except Exception:
                pass
        return self.analysis


class TerminalDisplay:
    """One-line live status for a terminal, plus finding notifications above it."""

    def __init__(self, watcher: LiveWatcher, enabled: bool = True, stream: Any = None,
                 quiet: bool = False) -> None:
        self.watcher = watcher
        self.enabled = enabled
        self.stream = stream or sys.stdout
        self.quiet = quiet
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._drawn = False

    def start(self) -> None:
        if not self.enabled:
            return
        self._thread = threading.Thread(target=self._loop, name="pulse-display", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread is not None:
            self._thread.join(timeout=1.0)
        if self.enabled:
            with self._lock:
                try:
                    self.stream.write("\r\x1b[K")
                    self.stream.flush()
                except Exception:
                    pass
                self._drawn = False

    def _status_line(self) -> str:
        analysis = self.watcher.analysis
        if analysis is None:
            return paint("● pulse", "orange", "bold") + "  waiting for the first readings…"
        elapsed = fmt_duration(analysis.duration())
        findings = analysis.all_findings()
        counts = analysis.severity_counts(findings)
        parts = [paint("● pulse", "orange", "bold"), elapsed]
        if analysis.effective_step():
            parts.append(f"step {fmt_num(analysis.effective_step())}")
        for name in sorted(analysis.latest)[:40]:
            low = name.lower()
            if low in ("loss", "train_loss", "val_loss", "accuracy", "val_accuracy", "val_acc", "acc"):
                parts.append(f"{name} {fmt_num(analysis.latest[name])}")
        if counts["critical"]:
            parts.append(paint(f"{counts['critical']} critical", "bright_red", "bold"))
        if counts["warning"]:
            parts.append(paint(f"{counts['warning']} warning" + ("s" if counts["warning"] != 1 else ""), "yellow"))
        if counts["info"] and not (counts["critical"] or counts["warning"]):
            parts.append(paint(f"{counts['info']} note" + ("s" if counts["info"] != 1 else ""), "cyan"))
        if not findings and analysis.frames_read:
            parts.append(paint("healthy", "green"))
        return paint("  │  ", "grey").join(parts)

    def _draw(self) -> None:
        line = self._status_line()
        try:
            self.stream.write("\r\x1b[K" + line[:160])
            self.stream.flush()
            self._drawn = True
        except Exception:
            pass

    def _loop(self) -> None:
        while not self._stop_event.wait(0.25):
            with self._lock:
                self._draw()

    def notify(self, finding: Dict[str, Any]) -> None:
        severity = finding.get("severity", "info")
        title = finding.get("title") or finding.get("check")
        step = f" · step {finding.get('step')}" if finding.get("step") is not None else ""
        use_color = color_enabled(self.stream)
        where = "  [" + str(finding.get("variable")) + "]" + step
        line = ("  " + style_severity(severity, enabled=use_color) + " "
                + paint(title, "bold", enabled=use_color)
                + paint(where, "grey", enabled=use_color) + "\n"
                + "    " + str(finding.get("message")))
        with self._lock:
            if self.enabled:
                try:
                    self.stream.write("\r\x1b[K" + line + "\n")
                    self._draw()
                    self.stream.flush()
                except Exception:
                    pass
            elif not self.quiet:
                try:
                    self.stream.write("[pulse] " + line.strip() + "\n")
                    self.stream.flush()
                except Exception:
                    pass


# ----------------------------------------------------------------------------- run


def run_script(script: str, script_args: Optional[List[str]] = None, *, cwd: Optional[str] = None,
               quiet: bool = False, live: Optional[bool] = None, lint_after: bool = True) -> int:
    """Run ``script`` under Pulse. Returns the script's exit code."""
    script_args = list(script_args or [])
    original_cwd = os.getcwd()
    original_argv = list(sys.argv)
    script_path = os.path.abspath(script)
    if not os.path.isfile(script_path):
        print(f"Error: training script '{script}' not found.")
        return 1
    if cwd is not None:
        target = os.path.abspath(cwd)
        if not os.path.isdir(target):
            print(f"Error: --cwd '{cwd}' is not a directory.")
            return 1
        os.chdir(target)
        script_path_abs = script_path
    else:
        script_path_abs = script_path
    try:
        with tokenize.open(script_path_abs) as handle:
            source = handle.read()
    except (SyntaxError, UnicodeDecodeError, OSError, LookupError) as exc:
        print(f"Error: cannot read '{script_path_abs}': {exc}")
        return 1
    try:
        code, injected = prepare_script(script_path_abs, source)
    except SyntaxError as exc:
        name = os.path.basename(script_path_abs)
        line = (exc.text or "").strip()
        print(f"[pulse] {name} has a syntax error at line {exc.lineno}: {exc.msg}")
        if line:
            print(f"        {line}")
        print("[pulse] Fix the syntax error, then run again. (pulse lint shows static issues too.)")
        return 1

    session_id = os.environ.get("PULSE_SESSION_ID") or new_session_id()
    previous_session = os.environ.get("PULSE_SESSION_ID")
    os.environ["PULSE_SESSION_ID"] = session_id
    run_dir = run_dir_for(session_id)
    ensure_dir(run_dir)
    tty = bool(getattr(sys.stdout, "isatty", lambda: False)())
    display_enabled = tty and not quiet and (live is not False or live is None)
    argv0 = script if (cwd is None or os.path.isabs(script)) else script_path_abs

    if not quiet:
        print(f"[pulse] run {session_id}  ·  {os.path.basename(script_path_abs)}"
              + ("" if injected else "  (script already calls Pulse)"))

    watcher = LiveWatcher(run_dir)
    display = TerminalDisplay(watcher, enabled=display_enabled, quiet=quiet)
    watcher.on_raise = display.notify
    watcher.start()
    display.start()
    started = time.time()
    code_result = 1
    interrupted = False
    try:
        _set_process_view(script_path_abs, script_args, argv0)
        code_result, interrupted = _execute(code, script_path_abs)
    except KeyboardInterrupt:
        code_result, interrupted = 130, True
    finally:
        # Close the monitor (the script's auto_track started it) so the spool is complete
        # and state.json says finished before the watcher stops.
        try:
            from . import monitor as _monitor

            extra = {"interrupted": True, "stop_requested": True} if interrupted else {"exit_code": code_result}
            _monitor.shutdown(extra)
        except Exception:
            pass
        sys.argv = original_argv
        try:
            os.chdir(original_cwd)
        except OSError:
            pass
        if previous_session is None:
            os.environ.pop("PULSE_SESSION_ID", None)
        else:
            os.environ["PULSE_SESSION_ID"] = previous_session

    analysis = watcher.finish()
    display.stop()
    lints: List[Dict[str, Any]] = []
    if analysis is not None:
        if analysis.status() == "live":
            # The watcher stopped early; refresh status from the closed spool.
            analysis.refresh()
            analysis._finalized = False
            analysis.finalize()
        if lint_after and os.path.isfile(script_path_abs):
            try:
                from . import lint as _lint

                lints = [f.to_dict() for f in _lint.lint_file(script_path_abs)]
                from . import fixer as _fixer

                _fixer.sync_lint_fixes(run_dir, script_path_abs)
            except Exception:
                lints = []
        if not quiet:
            print(analysis.report_text(lints=lints))
    elif not quiet:
        print(f"[pulse] run {session_id} produced no session data (the script ended before auto_track ran).")
    return code_result


def watch_run(ref: Optional[str], *, quiet: bool = False, follow: bool = True,
              sensitivity: Any = None) -> int:
    """Attach to an existing run: live tail when it is still going, else print its report."""
    directory = find_run(ref)
    if directory is None:
        print(f"[pulse] no run matches {ref!r}. Start one with: pulse run <script.py>")
        return 1
    analysis = SessionAnalysis(directory, sensitivity=sensitivity)
    status = analysis.status()
    if status not in ("live", "starting") or not follow:
        analysis.finalize()
        lints = _lint_for_analysis(analysis)
        if not quiet:
            print(analysis.report_text(lints=lints))
        return 0
    tty = bool(getattr(sys.stdout, "isatty", lambda: False)())
    watcher = LiveWatcher(directory, analysis=analysis, sensitivity=sensitivity)
    display = TerminalDisplay(watcher, enabled=tty and not quiet, quiet=quiet)
    watcher.on_raise = display.notify
    if not quiet:
        print(f"[pulse] watching {analysis.session_id}  ·  {os.path.basename(analysis.session.get('script') or '')}  "
              f"(Ctrl+C detaches; training keeps running)")
    watcher.start()
    display.start()
    try:
        while watcher.is_alive():
            watcher.join(0.2)
    except KeyboardInterrupt:
        watcher.stop()
        try:
            watcher.join(1.0)
        except Exception:
            pass
        display.stop()
        if not quiet:
            print("[pulse] detached. The run keeps going; `pulse sessions` lists it.")
        return 0
    final = watcher.finish()
    display.stop()
    if final is not None and not quiet:
        final.finalize()
        print(final.report_text(lints=_lint_for_analysis(final)))
    return 0


def _lint_for_analysis(analysis: SessionAnalysis) -> List[Dict[str, Any]]:
    script = analysis.session.get("script")
    if not script or not os.path.isfile(script):
        return []
    try:
        from . import lint as _lint

        return [f.to_dict() for f in _lint.lint_file(script)]
    except Exception:
        return []
