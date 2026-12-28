"""Public API compatibility with Pulse 2.0 and process-liveness edge cases."""
import os
import subprocess
import sys
import threading
import time
import unittest


class FakeTensor:
    def __init__(self, shape):
        self.shape = tuple(shape)


class PublicApiTest(unittest.TestCase):
    def test_top_level_exports(self):
        import pulse
        for name in ("auto_track", "shutdown", "track", "watch_model", "check_shape", "check_shapes",
                     "disable_cloud", "Monitor", "SessionAnalysis", "main"):
            self.assertTrue(hasattr(pulse, name), "pulse.%s is missing" % name)
            self.assertIn(name, pulse.__all__)
        self.assertRegex(pulse.__version__, r"^\d+\.\d+\.\d+$")
        self.assertTrue(callable(pulse.main))

    def test_disable_cloud_is_a_safe_noop(self):
        import pulse
        old = os.environ.get("PULSE_OFFLINE")
        os.environ.pop("PULSE_OFFLINE", None)
        try:
            self.assertIsNone(pulse.disable_cloud())
            self.assertEqual(os.environ.get("PULSE_OFFLINE"), "1")
        finally:
            if old is None:
                os.environ.pop("PULSE_OFFLINE", None)
            else:
                os.environ["PULSE_OFFLINE"] = old

    def test_check_shape_helpers(self):
        import pulse
        report = pulse.check_shape(FakeTensor((8, 10)), "(B, 10)", "logits")
        self.assertTrue(report)
        self.assertIn("(8, 10)", str(report))
        self.assertFalse(pulse.check_shape(FakeTensor((8, 12)), "(B, 10)"))
        with self.assertRaises(AssertionError):
            pulse.check_shape(FakeTensor((8, 12)), "(B, 10)", raise_on_mismatch=True)

        reports = pulse.check_shapes({"x": (FakeTensor((4, 784)), "(B, 784)"),
                                      "y": (FakeTensor((4,)), "(B,)")})
        self.assertEqual(len(reports), 2)
        self.assertTrue(all(reports))
        mismatch = pulse.check_shapes({"x": (FakeTensor((4, 784)), "(B, 784)"),
                                       "y": (FakeTensor((2,)), "(B,)")})
        self.assertFalse(mismatch[1])


class PidAliveTest(unittest.TestCase):
    def test_running_child_is_alive_and_exited_child_is_reaped(self):
        from pulse.core.util import pid_alive
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(30)"])
        try:
            self.assertTrue(pid_alive(child.pid))
            child.terminate()
            deadline = time.time() + 5.0
            while time.time() < deadline and pid_alive(child.pid):
                time.sleep(0.05)
            # The child exits but is a zombie until waited on; pid_alive must report it dead.
            self.assertFalse(pid_alive(child.pid))
        finally:
            if child.poll() is None:
                child.kill()
            child.wait()
        self.assertFalse(pid_alive(child.pid))

    def test_invalid_pids(self):
        from pulse.core.util import pid_alive
        for bad in (0, -5, None, "abc", ""):
            self.assertFalse(pid_alive(bad))


class ThreadJoinTest(unittest.TestCase):
    def test_watch_run_follows_a_live_run_to_its_end(self):
        # LiveWatcher is a Thread subclass: joining it when the run ends must not raise
        # (a ``_stop`` attribute shadowed threading.Thread._stop and broke `pulse watch`).
        import shutil
        import tempfile
        from pulse.core.analysis import list_run_dirs
        from pulse.core.runner import run_script, watch_run
        home = tempfile.mkdtemp(prefix="pulse-watch-")
        old_home = os.environ.get("PULSE_HOME")
        os.environ["PULSE_HOME"] = home
        try:
            script = os.path.join(home, "short.py")
            with open(script, "w", encoding="utf-8") as handle:
                handle.write("import time\nimport pulse\npulse.auto_track(interval=0.02)\n"
                             "for step in range(80):\n    loss = 1.0 / (step + 1)\n    time.sleep(0.015)\n")
            box = {}

            def train():
                box["code"] = run_script(script, quiet=True, live=False)

            trainer = threading.Thread(target=train)
            trainer.start()
            run_id = None
            deadline = time.time() + 6.0
            while time.time() < deadline and run_id is None:
                dirs = list_run_dirs()
                if dirs:
                    run_id = os.path.basename(dirs[0])
                else:
                    time.sleep(0.05)
            self.assertIsNotNone(run_id, "run did not start")
            code = watch_run(run_id, quiet=True, follow=True)
            trainer.join(15.0)
            self.assertEqual(code, 0)
            self.assertEqual(box.get("code"), 0)
        finally:
            if old_home is None:
                os.environ.pop("PULSE_HOME", None)
            else:
                os.environ["PULSE_HOME"] = old_home
            shutil.rmtree(home, ignore_errors=True)

    def test_auto_track_accepts_depth(self):
        import shutil
        import tempfile
        home = tempfile.mkdtemp(prefix="pulse-depth-")
        try:
            env = dict(os.environ, PULSE_HOME=home)
            code = ("import time, pulse\nm = pulse.auto_track(interval=0.02, depth=2)\n"
                    "for i in range(6):\n    loss = 1.0 / (i + 1)\n    time.sleep(0.01)\n"
                    "pulse.shutdown()\nprint('OK', m is not None)\n")
            root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
            done = subprocess.run([sys.executable, "-c", code], cwd=root, env=env,
                                  capture_output=True, text=True, timeout=30)
            self.assertEqual(done.returncode, 0, done.stderr)
            self.assertIn("OK True", done.stdout)
        finally:
            shutil.rmtree(home, ignore_errors=True)

    def test_auto_model_hooks_accept_custom_nn_module_subclasses(self):
        import types
        from pulse.core import monitor as monitor_mod
        fake_torch = types.ModuleType("torch")
        fake_nn = types.ModuleType("torch.nn")

        class Module:
            pass

        fake_nn.Module = Module
        fake_torch.nn = fake_nn
        saved = {name: sys.modules.get(name) for name in ("torch", "torch.nn")}
        sys.modules["torch"], sys.modules["torch.nn"] = fake_torch, fake_nn
        original_watch = monitor_mod.watch_model
        calls = []
        monitor_mod.watch_model = lambda model, mon: calls.append(model) or 3

        class Stub:
            def __init__(self):
                self._model_checked = False
                self.events = []

            def event(self, name, **fields):
                self.events.append((name, fields))

        try:
            class Net(Module):              # defined in the user's file, not in torch.nn
                def named_modules(self):
                    return []

                def parameters(self):
                    return []

            class Other:
                def named_modules(self):
                    return []

                def parameters(self):
                    return []

            stub = Stub()
            monitor_mod.Monitor._maybe_watch_model(stub, Net())
            self.assertTrue(stub._model_checked)
            self.assertEqual(len(calls), 1)
            self.assertEqual(stub.events, [("watch_model", {"layers": 3})])
            other = Stub()
            monitor_mod.Monitor._maybe_watch_model(other, Other())
            self.assertFalse(other._model_checked)
            self.assertEqual(len(calls), 1)
        finally:
            monitor_mod.watch_model = original_watch
            for name, value in saved.items():
                if value is None:
                    sys.modules.pop(name, None)
                else:
                    sys.modules[name] = value


class ContextBudgetTest(unittest.TestCase):
    def test_script_source_is_kept_when_findings_are_long(self):
        from pulse.core.agent import build_context
        snap = {"id": "r", "status": "finished", "duration": 1, "step": 10, "script": "/x/train.py",
                "verdict": {"title": "t", "detail": "d"},
                "findings": [{"severity": "critical", "check": "c", "variable": "v",
                               "message": "m" * 300} for _ in range(60)]}
        script = "\n".join("line %d: x = %d" % (i, i) for i in range(40))
        text = build_context(snap, [], script, max_chars=4000)
        self.assertLessEqual(len(text), 4000)
        self.assertIn("SCRIPT SOURCE", text)
        self.assertIn("line 0:", text)
        self.assertIn("line 39:", text)
        huge = "\n".join("row %d of a very long script body" % i for i in range(2000))
        text = build_context(snap, [], huge, max_chars=4000)
        self.assertLessEqual(len(text), 4000)
        self.assertIn("SCRIPT SOURCE", text)
        self.assertIn("row 0 ", text)


if __name__ == "__main__":
    unittest.main()
