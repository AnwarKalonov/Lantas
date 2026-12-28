"""AI assistant paths against a local mock of an OpenAI-compatible chat-completions API."""
import json
import os
import shutil
import socket
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

OLD_ENV = {name: os.environ.get(name) for name in (
    "PULSE_HOME", "PULSE_API_KEY", "PULSE_API_BASE", "PULSE_MODEL", "OPENAI_API_KEY", "OPENROUTER_API_KEY")}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class _MockHandler(BaseHTTPRequestHandler):
    server_version = "MockLLM/1.0"

    def log_message(self, fmt, *args):  # keep the test output clean
        pass

    def do_POST(self):  # noqa: N802
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        self.server.requests.append({"path": self.path, "auth": self.headers.get("Authorization"), "body": body})
        last_user = ""
        for message in body.get("messages", []):
            if message.get("role") == "user":
                last_user = message.get("content") or ""
        if "Reply with ONLY one JSON object" in last_user:
            content = json.dumps({
                "title": "Lower the learning rate",
                "rationale": "LR = 2.4 is far above the stable range for this network.",
                "confidence": 0.9,
                "edits": [{"old": "LR = 2.4", "new": "LR = 0.05"}],
            })
        else:
            content = "Mock model answer: the learning rate is too high and the loss overflowed to NaN."
        raw = json.dumps({"id": "mock-1", "object": "chat.completion", "model": body.get("model"),
                          "choices": [{"index": 0, "message": {"role": "assistant", "content": content},
                                       "finish_reason": "stop"}]}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def _closed_port():
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


class AIMockTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from pulse.core import agent, fixer, runner, stream
        from pulse.core.analysis import SessionAnalysis
        cls.agent, cls.fixer, cls.stream = agent, fixer, stream

        cls.home = tempfile.mkdtemp(prefix="pulse-ai-")
        os.environ["PULSE_HOME"] = cls.home
        os.environ.pop("OPENAI_API_KEY", None)
        os.environ.pop("OPENROUTER_API_KEY", None)

        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), _MockHandler)
        cls.server.requests = []
        cls.port = cls.server.server_address[1]
        cls.base = "http://127.0.0.1:%d/v1" % cls.port
        cls.thread = threading.Thread(target=cls.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        cls.thread.start()

        os.environ["PULSE_API_KEY"] = "test-key"
        os.environ["PULSE_API_BASE"] = cls.base
        os.environ["PULSE_MODEL"] = "mock-model"

        cls.script = os.path.join(cls.home, "diverging.py")
        shutil.copyfile(os.path.join(ROOT, "pulse", "demos", "diverging.py"), cls.script)
        cls.exit_code = runner.run_script(cls.script, quiet=True, live=False)
        directory = stream.list_run_dirs()[0]
        session = SessionAnalysis(directory)
        session.finalize()
        cls.run_dir = directory
        cls.snap = session.snapshot()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.home, ignore_errors=True)
        for name, value in OLD_ENV.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value

    def setUp(self):
        self.server.requests.clear()
        os.environ["PULSE_API_KEY"] = "test-key"
        os.environ["PULSE_API_BASE"] = self.base
        os.environ["PULSE_MODEL"] = "mock-model"

    def test_settings_prefer_env(self):
        settings = self.agent.ai_settings()
        self.assertTrue(settings["configured"])
        self.assertEqual(settings["model"], "mock-model")
        self.assertEqual(settings["base_url"], self.base)
        self.assertEqual(settings["source"], "")

    def test_answer_uses_provider_and_forwards_history(self):
        history = [{"role": "user", "content": "earlier question"},
                   {"role": "assistant", "content": "earlier answer"}]
        result = self.agent.answer("Why did the loss explode?", self.snap, [], history=history)
        self.assertEqual(result["mode"], "ai")
        self.assertEqual(result["model"], "mock-model")
        self.assertIn("Mock model answer", result["reply"])
        self.assertEqual(len(self.server.requests), 1)
        request = self.server.requests[0]
        self.assertEqual(request["path"], "/v1/chat/completions")
        self.assertEqual(request["auth"], "Bearer test-key")
        body = request["body"]
        self.assertEqual(body["model"], "mock-model")
        roles = [m["role"] for m in body["messages"]]
        self.assertEqual(roles[:2], ["system", "system"])
        self.assertIn("RUN CONTEXT", body["messages"][1]["content"])
        self.assertIn("loss", body["messages"][1]["content"].lower())
        contents = [m["content"] for m in body["messages"]]
        self.assertIn("earlier question", contents)
        self.assertIn("earlier answer", contents)
        self.assertEqual(body["messages"][-1]["content"], "Why did the loss explode?")

    def test_explain_with_ai(self):
        result = self.agent.explain(self.snap, [], use_ai=True)
        self.assertEqual(result["mode"], "ai")
        self.assertIn("Mock model answer", result["reply"])
        offline = self.agent.explain(self.snap, [], use_ai=False)
        self.assertEqual(offline["mode"], "offline")
        self.assertEqual(len(self.server.requests), 1)

    def test_propose_patch_builds_applicable_fix(self):
        patch = self.agent.propose_patch("lower the learning rate", self.snap, [])
        self.assertEqual(patch["title"], "Lower the learning rate")
        self.assertEqual(patch["confidence"], 0.9)
        self.assertEqual(len(patch["edits"]), 1)
        record = self.fixer.build_record(file=self.script, edits=patch["edits"], title=patch["title"],
                                         rationale=patch["rationale"], rule="ai_patch", severity="info", source="ai")
        self.assertEqual(record["source"], "ai")
        self.assertIn("+LR = 0.05", record["diff"])
        self.fixer.apply_record(record, None)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertIn("LR = 0.05", handle.read())
        self.fixer.revert_record(record, None)
        with open(self.script, "r", encoding="utf-8") as handle:
            self.assertIn("LR = 2.4", handle.read())

    def test_provider_failure_falls_back_to_offline(self):
        os.environ["PULSE_API_BASE"] = "http://127.0.0.1:%d/v1" % _closed_port()
        result = self.agent.answer("Why did the loss explode?", self.snap, [])
        self.assertEqual(result["mode"], "offline")
        self.assertIn("error", result)
        self.assertIn("AI request failed", result["reply"])
        self.assertIn("loss", result["reply"].lower())          # offline answer is appended
        with self.assertRaises(self.agent.AIError):
            self.agent.propose_patch("lower the learning rate", self.snap, [])


if __name__ == "__main__":
    unittest.main()
