"""Ported CLI features: attach, headless/autofix, pause/resume/stop, shape dry-run."""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest import mock

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _Home:
    """Temporary PULSE_HOME for one test."""

    def __enter__(self):
        self.old = os.environ.get("PULSE_HOME")
        self.home = tempfile.mkdtemp(prefix="pulse-features-")
        os.environ["PULSE_HOME"] = self.home
        return self.home

    def __exit__(self, *exc):
        if self.old is None:
            os.environ.pop("PULSE_HOME", None)
        else:
            os.environ["PULSE_HOME"] = self.old
        shutil.rmtree(self.home, ignore_errors=True)


def _capture(fn, *args, **kwargs):
    stream = io.StringIO()
    with contextlib.redirect_stdout(stream):
        code = fn(*args, **kwargs)
    return code, stream.getvalue()


def _fast_demo(directory, name="div.py", delay="0.004"):
    source = os.path.join(ROOT, "pulse", "demos", "diverging.py")
    target = os.path.join(directory, name)
    with open(source, encoding="utf-8") as handle:
        text = handle.read()
    text = text.replace("STEP_DELAY = 0.015", "STEP_DELAY = " + delay)
    with open(target, "w", encoding="utf-8") as handle:
        handle.write(text)
    return target


# ----------------------------------------------------------------------------- attach


class AttachTest(unittest.TestCase):
    def test_values_and_script_from_pyspy_threads(self):
        from pulse.core import attach

        threads = [{"frames": [
            {"filename": os.path.join(ROOT, "pulse", "core", "monitor.py"), "name": "_run",
             "locals": [{"name": "loss", "repr": "9.0"}]},
            {"filename": __file__, "name": "train", "line": 12,
             "locals": [{"name": "loss", "repr": "0.25"}, {"name": "step", "repr": "7"},
                        {"name": "label", "repr": "'cat'"}, {"name": "flag", "repr": "True"},
                        {"name": "grad_norm", "repr": "1.5e-3"}]},
        ]}]
        # The innermost *user* frame wins; library frames and non-numbers are ignored.
        self.assertEqual(attach.values_from(threads), {"loss": 0.25, "step": 7.0, "grad_norm": 0.0015})
        self.assertEqual(attach.script_of(threads), __file__)
        self.assertTrue(attach.has_user_frames(threads))
        self.assertTrue(attach.is_library_path("/usr/lib/python3.9/json/__init__.py"))
        self.assertTrue(attach.is_library_path("/x/site-packages/numpy/__init__.py"))
        self.assertFalse(attach.is_library_path(__file__))

    def test_attached_monitor_writes_a_normal_run(self):
        from pulse.core import attach
        from pulse.core.analysis import SessionAnalysis

        threads = [{"frames": [
            {"filename": __file__, "name": "train", "line": 3,
             "locals": [{"name": "loss", "repr": "0.5"}, {"name": "step", "repr": "3"}]},
        ]}]

        def reader():
            return threads, ""

        with _Home():
            monitor = attach.AttachedMonitor(os.getpid(), interval=0.2, reader=reader)
            try:
                seen = monitor.sample_once()
                self.assertEqual(seen, {"loss": 0.5, "step": 3.0})
                monitor.start()
                time.sleep(0.55)
            finally:
                monitor.stop()
            analysis = SessionAnalysis(monitor.directory)
            analysis.finalize()
            self.assertEqual(analysis.status(), "finished")
            self.assertGreaterEqual(len(analysis.histories.get("loss") or []), 2)
            self.assertTrue(analysis.session.get("attached"))
            self.assertEqual(analysis.session.get("script"), __file__)

    def test_attach_cli_error_paths_do_not_hang(self):
        from pulse.core import attach

        code, text = _capture(attach.attach_command, ["--help"])
        self.assertEqual(code, 0)
        self.assertIn("--pid", text)
        code, text = _capture(attach.attach_command, [])
        self.assertEqual(code, 1)
        code, text = _capture(attach.attach_command, ["--pid", "abc"])
        self.assertEqual(code, 1)
        self.assertIn("positive integer", text)
        code, text = _capture(attach.attach_command, ["--pid", "999999"])
        self.assertEqual(code, 1)
        self.assertIn("no running process", text)
        with mock.patch.object(attach, "pyspy_path", return_value=None):
            code, text = _capture(attach.attach_command, ["--pid", str(os.getpid())])
        self.assertEqual(code, 1)
        self.assertIn("pip install py-spy", text)


# ----------------------------------------------------------------------------- autofix / headless


class AutoFixTest(unittest.TestCase):
    def test_autofix_applies_a_safe_fix_and_recovers(self):
        from pulse.core import headless

        with _Home() as home:
            script = _fast_demo(home)
            lines = []
            code = headless.autofix(script, cwd=home, rounds=2, out=lines.append)
            output = "\n".join(lines)
            self.assertEqual(code, 0, output)
            self.assertIn("RECOVERED", output)
            self.assertIn("applied fix-", output)
            self.assertIn("undo: pulse fix", output)
            with open(script, encoding="utf-8") as handle:
                self.assertIn("LR = 0.05", handle.read())
            with open(os.path.join(ROOT, "pulse", "demos", "diverging.py"), encoding="utf-8") as handle:
                self.assertIn("LR = 2.4", handle.read())          # the real demo is not touched
            backups = os.path.join(home, "backups")
            self.assertTrue(os.path.isdir(backups) and os.listdir(backups))

    def test_autofix_dry_run_does_not_edit(self):
        from pulse.core import headless

        with _Home() as home:
            script = _fast_demo(home)
            lines = []
            code = headless.autofix(script, cwd=home, rounds=1, dry_run=True, out=lines.append)
            output = "\n".join(lines)
            self.assertIn("dry run: not applying", output)
            self.assertEqual(code, 2, output)
            with open(script, encoding="utf-8") as handle:
                self.assertIn("LR = 2.4", handle.read())

    def test_headless_registry_list_and_stop(self):
        from pulse.core import headless
        from pulse.core.util import atomic_write_json, ensure_dir

        with _Home():
            ensure_dir(headless.headless_dir())
            child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
            try:
                reg_id = "test-reg-1"
                log_path = os.path.join(headless.headless_dir(), reg_id + ".log")
                with open(log_path, "w", encoding="utf-8") as handle:
                    handle.write("[pulse] autofix round 1/3: running div.py\n")
                atomic_write_json(headless._registration_path(reg_id), {
                    "id": reg_id, "pid": child.pid, "script": "/tmp/div.py", "args": [],
                    "cwd": "/tmp", "started": time.time(), "rounds": 2, "log": log_path})
                entries = headless.running()
                self.assertEqual([e["id"] for e in entries], [reg_id])
                self.assertTrue(entries[0]["alive"])
                if os.name == "posix":
                    ok, message = headless.stop(reg_id)
                    self.assertTrue(ok, message)
                    child.wait(timeout=5)
                    self.assertEqual(headless.running(), [])
                    self.assertFalse(os.path.exists(headless._registration_path(reg_id)))
            finally:
                if child.poll() is None:
                    child.kill()
                    child.wait()
            code, text = _capture(headless_cli(), [])
            self.assertEqual(code, 0)
            self.assertIn("No headless autofix", text)

    def test_run_headless_flag_is_in_usage(self):
        from pulse import cli

        code, text = _capture(cli.main, ["help"])
        self.assertEqual(code, 0)
        for phrase in ("pulse autofix", "pulse headless", "pulse pause", "pulse attach --pid"):
            self.assertIn(phrase, text)
        code, text = _capture(cli.main, ["run", "--help"])
        self.assertEqual(code, 0)
        self.assertIn("--headless", text)


def headless_cli():
    from pulse.cli import cmd_headless

    return cmd_headless


# ----------------------------------------------------------------------------- pause / resume / stop


class ControlTest(unittest.TestCase):
    def test_monitor_handles_pause_and_resume_messages(self):
        from pulse.core import monitor as monitor_mod
        from pulse.core import stream

        with _Home():
            monitor = monitor_mod.Monitor(script_path=__file__, interval=0.05, layer_hooks=False)
            try:
                monitor._handle_message({"action": stream.CONTROL_PAUSE})
                self.assertTrue(monitor.paused)
                with open(os.path.join(monitor.directory, "state.json"), encoding="utf-8") as handle:
                    self.assertEqual(json.load(handle).get("paused"), True)
                monitor._handle_message({"action": stream.CONTROL_RESUME})
                self.assertFalse(monitor.paused)
            finally:
                monitor.close()

    def test_cli_pause_resume_stop_writes_control_file(self):
        from pulse import cli
        from pulse.core.stream import run_dir_for
        from pulse.core.util import atomic_write_json, ensure_dir

        with _Home():
            run_id = "test-ctrl-run"
            directory = run_dir_for(run_id)
            ensure_dir(directory)
            atomic_write_json(os.path.join(directory, "session.json"), {
                "session_id": run_id, "pid": os.getpid(), "started": time.time(), "script": __file__})
            atomic_write_json(os.path.join(directory, "state.json"), {"session_id": run_id, "step": 1})
            for action in ("pause", "resume", "stop"):
                code, text = _capture(cli.cmd_control, action, [run_id])
                self.assertEqual(code, 0, text)
                self.assertIn(action, text)
            with open(os.path.join(directory, "control.jsonl"), encoding="utf-8") as handle:
                actions = [json.loads(line)["action"] for line in handle if line.strip()]
            self.assertEqual(actions, ["pause", "resume", "stop"])
            # A finished run refuses control and writes nothing more.
            atomic_write_json(os.path.join(directory, "state.json"),
                              {"session_id": run_id, "step": 1, "finished": True})
            code, text = _capture(cli.cmd_control, "pause", [run_id])
            self.assertEqual(code, 1)
            self.assertIn("not live", text)
            with open(os.path.join(directory, "control.jsonl"), encoding="utf-8") as handle:
                self.assertEqual(len([l for l in handle if l.strip()]), 3)


# ----------------------------------------------------------------------------- shape dry-run


class _Shaped:
    def __init__(self, shape, dtype="float64"):
        self.shape = tuple(shape)
        self.dtype = dtype


def _shape_train():
    x = _Shaped((8, 784))
    w = _Shaped((784, 10))
    logits = _Shaped((8, 10))
    loss = 0.5
    return loss, logits


def _shape_crash():
    raise ValueError("boom")


class ShapeDryRunTest(unittest.TestCase):
    def test_dry_run_discovers_shapes_and_checks_expectations(self):
        from pulse.core import shapes

        report = shapes.dry_run(_shape_train, expectations={"x": "(B, 784)", "logits": "(B, 10)"})
        self.assertTrue(report["ok"], report)
        self.assertEqual(report["shapes"]["x"]["shape"], (8, 784))
        self.assertEqual(report["shapes"]["x"]["dtype"], "float64")
        self.assertEqual(report["shapes"]["w"]["shape"], (784, 10))
        self.assertEqual(report["shapes"]["logits"]["shape"], (8, 10))
        text = shapes.render_dry_run(report)
        self.assertIn("x", text)
        self.assertIn("(8, 784)", text)
        self.assertIn("OK", text)
        self.assertEqual(shapes.check_shape(_Shaped((8, 10)), "(B, 10)").ok, True)  # sanity

    def test_dry_run_reports_mismatch_and_exception(self):
        from pulse.core import shapes

        bad = shapes.dry_run(_shape_train, expectations={"x": "(B, 999)"})
        self.assertFalse(bad["ok"])
        self.assertFalse(bad["expectations"][0]["ok"])
        self.assertIn("does not match", bad["expectations"][0]["message"])
        crashed = shapes.dry_run(_shape_crash)
        self.assertFalse(crashed["ok"])
        self.assertEqual(crashed["error"]["type"], "ValueError")
        self.assertIn("boom", crashed["error"]["message"])
        self.assertIn("ZeroDivisionError", shapes.dry_run(lambda: 1 / 0)["error"]["type"])

    def test_auto_track_dry_run_is_opt_in(self):
        import pulse

        old = os.environ.get("PULSE_DRY_RUN")
        calls = {"n": 0}

        def train_once():
            calls["n"] += 1
            a = _Shaped((4, 3))
            b = _Shaped((4, 2))
            return a, b

        try:
            with _Home():
                os.environ.pop("PULSE_DRY_RUN", None)
                pulse.shutdown()
                monitor = pulse.auto_track(train_once)
                try:
                    self.assertEqual(calls["n"], 0)             # default: train_fn is not called
                    self.assertIsNone(monitor.dry_run)
                finally:
                    pulse.shutdown()

                os.environ["PULSE_DRY_RUN"] = "1"
                output = io.StringIO()
                with contextlib.redirect_stdout(output):
                    monitor = pulse.auto_track(train_once)
                try:
                    time.sleep(0.02)
                    self.assertEqual(calls["n"], 1)
                    self.assertEqual(monitor.dry_run["shapes"]["a"]["shape"], (4, 3))
                    self.assertEqual(monitor.dry_run["shapes"]["b"]["shape"], (4, 2))
                    self.assertIn("shape dry run", output.getvalue())
                finally:
                    pulse.shutdown()
        finally:
            if old is None:
                os.environ.pop("PULSE_DRY_RUN", None)
            else:
                os.environ["PULSE_DRY_RUN"] = old


if __name__ == "__main__":
    unittest.main()
