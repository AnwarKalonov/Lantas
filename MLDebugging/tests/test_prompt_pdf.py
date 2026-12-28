"""Tests for terminal AI prompt edits (prompt_patch) and the dependency-free PDF report."""
import io
import json
import os
import re
import shutil
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock

from pulse.core import agent, prompt_patch
from pulse.core.prompt_patch import PromptPatchError, apply_proposal, propose_from_prompt, revert

OLD_HOME = os.environ.get("PULSE_HOME")


def _settings():
    return {"api_key": "test-key", "base_url": "http://127.0.0.1:1/v1", "model": "mock-model",
            "configured": True, "source": ""}


class PromptPatchTest(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="pulse-prompt-")
        os.environ["PULSE_HOME"] = self.home
        self.script = os.path.join(self.home, "train.py")
        with open(self.script, "w", encoding="utf-8") as handle:
            handle.write("LR = 2.4\nfor step in range(10):\n    loss = step * LR\n    print(loss)\n")
        with open(self.script, "r", encoding="utf-8") as handle:
            self.original = handle.read()
        self.new_source = self.original.replace("LR = 2.4", "LR = 0.05")

    def tearDown(self):
        shutil.rmtree(self.home, ignore_errors=True)
        if OLD_HOME is None:
            os.environ.pop("PULSE_HOME", None)
        else:
            os.environ["PULSE_HOME"] = OLD_HOME

    # ---- helpers

    def _mock_model(self, reply):
        captured = {}

        def fake(messages, **kwargs):
            captured["messages"] = messages
            captured["kwargs"] = kwargs
            return reply

        return mock.patch.object(agent, "chat_completion", side_effect=fake), captured

    def _propose(self, reply, paths=None):
        patcher, captured = self._mock_model(reply)
        with mock.patch.object(agent, "ai_settings", return_value=_settings()), patcher:
            proposal = propose_from_prompt("lower the learning rate", paths or [self.script])
        return proposal, captured

    # ---- propose

    def test_propose_returns_diff_and_does_not_write(self):
        reply = json.dumps({"summary": "Lower the learning rate",
                            "edits": [{"path": self.script, "new_source": self.new_source}]})
        proposal, captured = self._propose(reply)
        self.assertEqual(proposal["summary"], "Lower the learning rate")
        self.assertEqual(proposal["model"], "mock-model")
        self.assertEqual(len(proposal["edits"]), 1)
        edit = proposal["edits"][0]
        self.assertEqual(edit["path"], self.script)
        self.assertIn("-LR = 2.4", edit["diff"])
        self.assertIn("+LR = 0.05", edit["diff"])
        self.assertEqual(edit["new_source"], self.new_source)
        self.assertEqual(len(edit["old_hash"]), 64)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.original)
        # the prompt sent to the model carried the source and the request
        sent = "\n".join(m["content"] for m in captured["messages"])
        self.assertIn("lower the learning rate", sent)
        self.assertIn("LR = 2.4", sent)
        self.assertEqual(captured["kwargs"].get("temperature"), 0.1)

    def test_propose_accepts_unified_diff(self):
        diff = "@@ -1,1 +1,1 @@\n-LR = 2.4\n+LR = 0.05"
        reply = json.dumps({"summary": "Lower LR", "edits": [{"path": os.path.basename(self.script), "diff": diff}]})
        proposal, _captured = self._propose(reply)
        self.assertIn("+LR = 0.05", proposal["edits"][0]["diff"])
        self.assertTrue(proposal["edits"][0]["new_source"].startswith("LR = 0.05\n"))

    def test_propose_rejects_bad_diff(self):
        diff = "@@ -1,1 +1,1 @@\n-LR = 9.9\n+LR = 0.05"
        reply = json.dumps({"summary": "x", "edits": [{"path": self.script, "diff": diff}]})
        with self.assertRaises(agent.AIError):
            self._propose(reply)

    def test_propose_rejects_non_json(self):
        with self.assertRaises(agent.AIError):
            self._propose("Sure! I lowered the learning rate for you.")

    def test_propose_rejects_unknown_path(self):
        other = os.path.join(self.home, "other.py")
        reply = json.dumps({"summary": "x", "edits": [{"path": other, "new_source": "print(1)\n"}]})
        with self.assertRaises(agent.AIError):
            self._propose(reply)
        self.assertFalse(os.path.exists(other))

    def test_propose_rejects_path_traversal(self):
        reply = json.dumps({"summary": "x", "edits": [{"path": "../outside.py", "new_source": "print(1)\n"}]})
        with self.assertRaises(agent.AIError):
            self._propose(reply)

    def test_propose_rejects_unchanged_file(self):
        reply = json.dumps({"summary": "x", "edits": [{"path": self.script, "new_source": self.original}]})
        with self.assertRaises(agent.AIError):
            self._propose(reply)

    def test_propose_rejects_empty_edits(self):
        reply = json.dumps({"summary": "cannot do that safely", "edits": []})
        with self.assertRaises(agent.AIError) as ctx:
            self._propose(reply)
        self.assertIn("cannot do that safely", str(ctx.exception))

    def test_propose_rejects_empty_new_source(self):
        reply = json.dumps({"summary": "x", "edits": [{"path": self.script, "new_source": "   \n"}]})
        with self.assertRaises(agent.AIError):
            self._propose(reply)

    def test_propose_requires_configured_ai(self):
        with mock.patch.object(agent, "ai_settings",
                               return_value={"api_key": "", "base_url": "", "model": "", "configured": False, "source": ""}):
            with self.assertRaises(agent.AIError) as ctx:
                propose_from_prompt("do something", [self.script])
        self.assertIn("not configured", str(ctx.exception))

    def test_propose_rejects_missing_file_and_empty_instruction(self):
        with self.assertRaises(PromptPatchError):
            propose_from_prompt("", [self.script])
        with self.assertRaises(PromptPatchError):
            propose_from_prompt("change it", [os.path.join(self.home, "missing.py")])

    # ---- apply / revert

    def test_apply_and_revert_with_backup(self):
        proposal, _ = self._propose(json.dumps({
            "summary": "Lower LR", "edits": [{"path": self.script, "new_source": self.new_source}]}))
        results = apply_proposal(proposal)
        self.assertEqual(len(results), 1)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.new_source)
        backup = results[0]["backup"]
        self.assertTrue(backup and os.path.isfile(backup))
        self.assertIn(os.path.join("backups", "prompt"), backup)
        with open(backup, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.original)
        revert(self.script, backup)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.original)

    def test_apply_rejects_stale_proposal(self):
        proposal, _ = self._propose(json.dumps({
            "summary": "Lower LR", "edits": [{"path": self.script, "new_source": self.new_source}]}))
        changed = self.original + "# edited by user\n"
        with open(self.script, "w", encoding="utf-8") as handle:
            handle.write(changed)
        with self.assertRaises(PromptPatchError):
            apply_proposal(proposal)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), changed)

    def test_revert_missing_backup_raises(self):
        with self.assertRaises(PromptPatchError):
            revert(self.script, os.path.join(self.home, "nope.txt"))

    # ---- CLI

    def test_cli_json_without_apply(self):
        reply = json.dumps({"summary": "Lower LR", "edits": [{"path": self.script, "new_source": self.new_source}]})
        patcher, _ = self._mock_model(reply)
        out = io.StringIO()
        with mock.patch.object(agent, "ai_settings", return_value=_settings()), patcher, redirect_stdout(out):
            code = prompt_patch.cli_prompt(["--prompt", "lower the lr", self.script, "--json"])
        self.assertEqual(code, 0)
        payload = json.loads(out.getvalue())
        self.assertEqual(payload["summary"], "Lower LR")
        self.assertEqual(len(payload["edits"]), 1)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.original)

    def test_cli_apply_yes_writes_and_backs_up(self):
        reply = json.dumps({"summary": "Lower LR", "edits": [{"path": self.script, "new_source": self.new_source}]})
        patcher, _ = self._mock_model(reply)
        out = io.StringIO()
        with mock.patch.object(agent, "ai_settings", return_value=_settings()), patcher, redirect_stdout(out):
            code = prompt_patch.cli_prompt(["--prompt=lower the lr", self.script, "--apply", "--yes"])
        self.assertEqual(code, 0)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.new_source)
        self.assertIn("applied", out.getvalue())
        self.assertIn("backup:", out.getvalue())

    def test_cli_apply_refused_non_interactive_without_yes(self):
        reply = json.dumps({"summary": "Lower LR", "edits": [{"path": self.script, "new_source": self.new_source}]})
        patcher, _ = self._mock_model(reply)
        out, err = io.StringIO(), io.StringIO()
        fake_stdin = io.StringIO("")
        with mock.patch.object(agent, "ai_settings", return_value=_settings()), patcher, \
                mock.patch.object(sys, "stdin", fake_stdin), redirect_stdout(out), redirect_stderr(err):
            code = prompt_patch.cli_prompt(["--prompt", "lower the lr", self.script, "--apply"])
        self.assertEqual(code, 1)
        self.assertIn("--yes", err.getvalue())
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertEqual(handle.read(), self.original)

    def test_cli_usage_errors(self):
        err = io.StringIO()
        with redirect_stderr(err):
            self.assertEqual(prompt_patch.cli_prompt(["--prompt", "x"]), 1)
        with redirect_stderr(io.StringIO()):
            self.assertEqual(prompt_patch.cli_prompt([self.script]), 1)
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(prompt_patch.cli_prompt(["--help"]), 0)
        self.assertIn("usage:", out.getvalue())


# ----------------------------------------------------------------------------- PDF tests


def _points(values, start=0):
    return [[start + i, float(v)] for i, v in enumerate(values)]


def _series(values, *, loss=True, validation=False, metric=False):
    finite = [float(v) for v in values if v == v]
    return {
        "role": {"loss": loss, "metric": metric, "score": False, "norm": False, "lr": False,
                 "validation": validation},
        "points": _points(values), "first": values[0], "last": values[-1],
        "min": min(finite) if finite else None, "max": max(finite) if finite else None, "n": len(values),
    }


def _finding(index, severity="critical", message=None):
    return {
        "check": "loss_spike", "variable": "loss", "severity": severity,
        "title": "Loss spike", "step": index,
        "message": message or ("loss spiked to %d at step %d because the learning rate is too high" % (index, index)),
        "values": {"latest": index}, "confidence": 0.9, "count": 2,
    }


def _snapshot(findings=None, series=None, verdict=None):
    loss = [2.4, 2.2, 2.0, 1.9, 1.8, 1.7, 1.6, 1.5, 1.4, 1.3]
    val = [v + 0.15 for v in loss]
    return {
        "id": "20261228-101500-abc123", "script": "/tmp/project/train.py", "script_name": "train.py",
        "status": "finished", "duration": 92.5, "step": 10, "frames": 40, "cost": {},
        "verdict": verdict or {"level": "critical", "title": "1 critical issue found",
                               "detail": "loss spiked to 12 at step 4 because the learning rate is too high"},
        "findings": findings if findings is not None else [_finding(4)],
        "cleared_findings": [],
        "series": series if series is not None else {"loss": _series(loss), "val_loss": _series(val, validation=True)},
        "tensors": [], "events": [], "where": [], "crash": None,
        "severity_counts": {"critical": 1, "warning": 0, "info": 0},
    }


def _pdf_pages(pdf: bytes) -> int:
    match = re.search(rb"/Type /Pages /Kids \[.*?\] /Count (\d+)", pdf)
    return int(match.group(1)) if match else 0


class PDFReportTest(unittest.TestCase):
    def setUp(self):
        from pulse.core import pdf_report
        self.pdf_report = pdf_report

    def test_render_basic_document(self):
        pdf = self.pdf_report.render_pdf(_snapshot())
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertTrue(pdf.endswith(b"%%EOF\n"))
        self.assertIn(b"Lantas", pdf)
        self.assertIn(b"RUN REPORT", pdf)
        self.assertIn(b"/Type /Catalog", pdf)
        self.assertIn(b"startxref", pdf)
        self.assertIn(b"xref", pdf)
        self.assertIn(b"20261228-101500-abc123", pdf)
        self.assertIn(b"1 critical issue found", pdf)
        self.assertIn(b"loss spiked", pdf)
        self.assertIn(b"Key figures", pdf)
        self.assertEqual(_pdf_pages(pdf), 1)
        self.assertIn(b"Page 1 of 1", pdf)
        # every object has a matching endobj
        self.assertEqual(pdf.count(b" obj\n"), pdf.count(b"endobj\n"))

    def test_healthy_run_message_and_no_chart_series(self):
        snap = _snapshot(findings=[], series={}, verdict={"level": "ok", "title": "Healthy run", "detail": ""})
        pdf = self.pdf_report.render_pdf(snap)
        self.assertIn(b"No findings. The run looks healthy.", pdf)
        self.assertIn(b"No scalar series", pdf)
        self.assertEqual(_pdf_pages(pdf), 1)

    def test_many_findings_paginate(self):
        findings = [_finding(i, severity=["critical", "warning", "info"][i % 3],
                             message=("finding %d " % i) + "details " * 30) for i in range(90)]
        pdf = self.pdf_report.render_pdf(_snapshot(findings=findings))
        pages = _pdf_pages(pdf)
        self.assertGreater(pages, 1)
        self.assertIn(b"Page 2 of %d" % pages, pdf)
        self.assertEqual(pdf.count(b"/Type /Page\n") + pdf.count(b"/Type /Page "), pages)
        self.assertEqual(pdf.count(b" obj\n"), pdf.count(b"endobj\n"))

    def test_non_ascii_text_does_not_crash(self):
        message = "café — “quoted” ✓ loss=∞ 日本語 step"
        snap = _snapshot(findings=[_finding(1, message=message)])
        pdf = self.pdf_report.render_pdf(snap)
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertIn(b"caf", pdf)
        self.assertTrue(pdf.endswith(b"%%EOF\n"))

    def test_chart_with_nonfinite_and_flat_series(self):
        series = {
            "loss": _series([1.0, float("nan"), 0.9, 0.8, 0.8, 0.8]),
            "constant": _series([5.0, 5.0, 5.0, 5.0]),
            "val_loss": _series([1.1, 1.0, 0.95, 0.9], validation=True),
        }
        pdf = self.pdf_report.render_pdf(_snapshot(findings=[], series=series))
        self.assertTrue(pdf.startswith(b"%PDF-1.4"))
        self.assertIn(b"over training", pdf)

    def test_log_scale_chart(self):
        series = {"loss": _series([1000.0, 500.0, 100.0, 10.0, 1.0, 0.1])}
        pdf = self.pdf_report.render_pdf(_snapshot(findings=[], series=series))
        self.assertIn(b"log", pdf)

    def test_render_pdf_rejects_bad_type(self):
        with self.assertRaises(TypeError):
            self.pdf_report.render_pdf(object())

    def test_render_and_write_from_session_analysis(self):
        home = tempfile.mkdtemp(prefix="pulse-pdf-")
        old_home = os.environ.get("PULSE_HOME")
        os.environ["PULSE_HOME"] = home
        try:
            run_id = "20261228-110000-pdfrun"
            run_dir = os.path.join(home, "runs", run_id)
            os.makedirs(run_dir)
            started = time.time() - 6
            with open(os.path.join(run_dir, "session.json"), "w", encoding="utf-8") as handle:
                json.dump({"id": run_id, "script": "/tmp/demo.py", "started": started,
                           "argv": ["demo.py"], "cwd": home, "pid": 999999}, handle)
            with open(os.path.join(run_dir, "state.json"), "w", encoding="utf-8") as handle:
                json.dump({"finished": True, "step": 12}, handle)
            with open(os.path.join(run_dir, "events.jsonl"), "w", encoding="utf-8") as handle:
                for i in range(12):
                    loss = 2.0 * (0.9 ** i)
                    handle.write(json.dumps({"k": "scalars", "step": i + 1, "ts": started + i * 0.2,
                                             "values": {"loss": loss, "val_loss": loss + 0.05,
                                                        "acc": 0.5 + 0.03 * i}}) + "\n")
            from pulse.core.analysis import SessionAnalysis
            session = SessionAnalysis(run_dir)
            session.finalize()
            pdf = self.pdf_report.render_pdf(session)
            self.assertTrue(pdf.startswith(b"%PDF-1.4"))
            self.assertIn(run_id.encode(), pdf)
            self.assertIn(b"demo.py", pdf)
            out = os.path.join(home, "out", "report.pdf")
            written = self.pdf_report.write_pdf("latest", out)
            self.assertEqual(written, os.path.abspath(out))
            with open(written, "rb") as handle:
                data = handle.read()
            self.assertTrue(data.startswith(b"%PDF-1.4"))
            self.assertTrue(data.endswith(b"%%EOF\n"))

            from contextlib import redirect_stdout as _rs, redirect_stderr as _re
            buf = io.StringIO()
            with _rs(buf):
                code = self.pdf_report.cli_pdf(["--out", os.path.join(home, "cli.pdf")])
            self.assertEqual(code, 0)
            self.assertIn("wrote", buf.getvalue())
            self.assertTrue(os.path.isfile(os.path.join(home, "cli.pdf")))
            buf = io.StringIO()
            with _rs(buf):
                code = self.pdf_report.cli_pdf([run_id, os.path.join(home, "cli2.pdf")])
            self.assertEqual(code, 0)
            self.assertTrue(os.path.isfile(os.path.join(home, "cli2.pdf")))
            err = io.StringIO()
            with _re(err), _rs(io.StringIO()):
                code = self.pdf_report.cli_pdf(["zzz-no-such-run"])
            self.assertEqual(code, 1)
            self.assertIn("no run matches", err.getvalue())
        finally:
            shutil.rmtree(home, ignore_errors=True)
            if old_home is None:
                os.environ.pop("PULSE_HOME", None)
            else:
                os.environ["PULSE_HOME"] = old_home


if __name__ == "__main__":
    unittest.main()
