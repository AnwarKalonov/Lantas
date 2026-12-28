"""End-to-end pipeline: run demos, analyse, fix, verify, revert, ask (offline)."""
import os
import shutil
import tempfile
import unittest

OLD_HOME = os.environ.get("PULSE_HOME")
OLD_AI_ENV = {name: os.environ.get(name) for name in ("PULSE_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY")}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class PipelineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = tempfile.mkdtemp(prefix="pulse-pipe-")
        os.environ["PULSE_HOME"] = cls.home
        for name in OLD_AI_ENV:
            os.environ.pop(name, None)          # force offline mode for the agent tests

        from pulse.core import agent, analysis, fixer, lint, runner, stream, verify
        cls.agent, cls.analysis, cls.fixer, cls.lint = agent, analysis, fixer, lint
        cls.runner, cls.stream, cls.verify = runner, stream, verify

        cls.demo_dir = os.path.join(cls.home, "demos")
        os.makedirs(cls.demo_dir)
        cls.demos = {}
        for name in ("healthy", "diverging", "silent_bug"):
            source = os.path.join(ROOT, "pulse", "demos", name + ".py")
            target = os.path.join(cls.demo_dir, name + ".py")
            shutil.copyfile(source, target)
            cls.demos[name] = target

        cls.div_exit = runner.run_script(cls.demos["diverging"], quiet=True, live=False)
        cls.div_dir = cls._latest(cls, "diverging.py")
        cls.div_snap = cls._snapshot(cls.div_dir)

        cls.healthy_exit = runner.run_script(cls.demos["healthy"], quiet=True, live=False)
        cls.healthy_dir = cls._latest(cls, "healthy.py")
        cls.healthy_snap = cls._snapshot(cls.healthy_dir)

        cls.silent_exit = runner.run_script(cls.demos["silent_bug"], quiet=True, live=False)
        cls.silent_dir = cls._latest(cls, "silent_bug.py")
        cls.silent_snap = cls._snapshot(cls.silent_dir)

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.home, ignore_errors=True)
        if OLD_HOME is None:
            os.environ.pop("PULSE_HOME", None)
        else:
            os.environ["PULSE_HOME"] = OLD_HOME
        for name, value in OLD_AI_ENV.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value

    def _latest(self, script_name):
        for directory in self.stream.list_run_dirs():
            snap = self._snapshot(directory)
            if snap["script_name"] == script_name:
                return directory
        raise AssertionError("no run found for " + script_name)

    @staticmethod
    def _snapshot(directory):
        session = PipelineTest.analysis.SessionAnalysis(directory)
        session.finalize()
        return session.snapshot()

    # ------------------------------------------------------------------ tests

    def test_healthy_run_is_clean(self):
        self.assertEqual(self.healthy_exit, 0)
        snap = self.healthy_snap
        self.assertEqual(snap["status"], "finished")
        self.assertEqual(snap["findings"], [])
        self.assertEqual(snap["verdict"]["level"], "ok")
        self.assertGreater(snap["frames"], 0)
        self.assertIn("loss", snap["series"])
        self.assertIn("val_acc", snap["series"])
        self.assertTrue(snap["series"]["val_loss"]["role"]["validation"])
        self.assertFalse(snap["series"]["loss"]["role"]["validation"])

    def test_diverging_run_finds_the_failure(self):
        self.assertEqual(self.div_exit, 0)
        snap = self.div_snap
        self.assertEqual(snap["status"], "finished")
        self.assertEqual(snap["verdict"]["level"], "critical")
        critical = {(f["check"], f["variable"]) for f in snap["findings"] if f["severity"] == "critical"}
        self.assertIn(("nonfinite", "loss"), critical)
        self.assertIn(("nonfinite", "val_loss"), critical)
        self.assertIn(("nonfinite", "grad_norm"), critical)
        self.assertGreater(len(snap["cleared_findings"]), 0, "findings raised mid-run should be kept as cleared")
        self.assertTrue(all(f.get("active") is False for f in snap["cleared_findings"]))
        self.assertIn("loss", snap["series"])
        self.assertIn("val_loss", snap["series"])
        self.assertGreater(snap["series"]["loss"]["max"], 1e6)
        # every finding carries the parts the UI and the assistant need
        for finding in snap["findings"]:
            for key in ("check", "severity", "title", "message", "values", "causes", "fixes", "confidence", "step"):
                self.assertIn(key, finding)

    def test_silent_bug_is_caught(self):
        self.assertEqual(self.silent_exit, 0)
        snap = self.silent_snap
        checks = {f["check"] for f in snap["findings"]}
        self.assertIn("suspiciously_perfect", checks)
        self.assertIn("mirrored_metric", checks)
        for finding in snap["findings"]:
            if finding["check"] in ("suspiciously_perfect", "mirrored_metric"):
                self.assertEqual(finding["severity"], "warning")
        self.assertNotEqual(snap["verdict"]["level"], "ok")
        lint_rules = {f.rule for f in self.lint.lint_file(self.demos["silent_bug"])}
        self.assertIn("stale_validation", lint_rules)

    def test_summary_and_listing(self):
        summary = self.analysis.summarize(self.div_dir)
        self.assertEqual(summary["id"], os.path.basename(self.div_dir))
        self.assertEqual(summary["verdict"]["level"], "critical")
        spark = summary["spark"]
        self.assertTrue(2 <= len(spark) <= 40)
        self.assertTrue(all(len(point) == 2 for point in spark))
        runs = self.stream.list_run_dirs()
        self.assertGreaterEqual(len(runs), 3)
        ids = [os.path.basename(d) for d in runs]
        self.assertEqual(ids, sorted(ids, reverse=True), "list_run_dirs must be newest first")
        self.assertIsInstance(summary["top_finding"]["title"], str)

    def test_offline_assistant_uses_run_data(self):
        result = self.agent.answer("Why did the loss become NaN?", self.div_snap, [])
        self.assertEqual(result["mode"], "offline")
        reply = result["reply"].lower()
        self.assertIn("loss", reply)
        self.assertTrue("nan" in reply or "non-finite" in reply or "nonfinite" in reply)

        explained = self.agent.explain(self.div_snap, [], use_ai=False)
        self.assertEqual(explained["mode"], "offline")
        self.assertGreater(len(explained["reply"]), 40)

        context = self.agent.build_context(self.div_snap, [])
        self.assertIn("loss", context.lower())

    def test_fix_apply_verify_revert(self):
        script = self.demos["diverging"]
        before_id = os.path.basename(self.div_dir)

        records = self.fixer.sync_lint_fixes(self.div_dir, script)
        proposed = [r for r in records if r.get("status") == "proposed"]
        self.assertEqual([r["rule"] for r in proposed], ["suspicious_lr"])
        record = proposed[0]
        self.assertEqual(record["status"], "proposed")

        self.fixer.apply_record(record, self.div_dir)
        with open(script, "r", encoding="utf-8") as handle:
            patched = handle.read()
        self.assertIn("LR = 0.05", patched)
        self.assertNotIn("LR = 2.4", patched)
        self.assertEqual(record["status"], "applied")
        self.assertTrue(os.path.isfile(record["backup"]))
        self.assertEqual(self.lint.lint_file(script), [], "the patched script should pass mllint")

        result = self.verify.verify_run(before_id, timeout=120.0)
        self.assertEqual(result["verdict"], "RECOVERED")
        self.assertTrue(result["resolved"])
        self.assertEqual(result["persisted"], [])
        self.assertEqual([f for f in result["new"] if f["severity"] in ("critical", "warning")], [])
        self.assertEqual(result["before"]["id"], before_id)
        self.assertIsNotNone(self.verify.load_verify(self.div_dir))

        after_snap = self._snapshot(os.path.join(self.stream.runs_dir(), result["after"]["id"]))
        self.assertEqual(after_snap["parent"], before_id)
        self.assertTrue(all(f["severity"] == "info" for f in after_snap["findings"]))
        self.assertGreater(after_snap["series"]["val_acc"]["last"], 0.8)

        # revert restores the file and the lint finding comes back
        self.fixer.revert_record(record, self.div_dir)
        with open(script, "r", encoding="utf-8") as handle:
            restored = handle.read()
        self.assertIn("LR = 2.4", restored)
        self.assertIn("suspicious_lr", {f.rule for f in self.lint.lint_file(script)})
        self.assertEqual(record["status"], "reverted")


if __name__ == "__main__":
    unittest.main()
