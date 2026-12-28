"""HTTP app server: static files, strict JSON, SSE stream, POST guard and the API surface."""
import json
import os
import shutil
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.request

OLD_HOME = os.environ.get("PULSE_HOME")
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _reject_constant(token):
    raise AssertionError("response contains a non-standard JSON constant: " + token)


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.home = tempfile.mkdtemp(prefix="pulse-server-")
        os.environ["PULSE_HOME"] = cls.home
        from pulse.app import server as server_mod
        cls.mod = server_mod
        cls.server = server_mod._make_server("127.0.0.1", 0)
        cls.port = cls.server.server_address[1]
        cls.base = "http://127.0.0.1:%d" % cls.port
        cls.thread = threading.Thread(target=cls.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True)
        cls.thread.start()

        status, run = cls.req("POST", "/api/run", {"demo": "silent_bug"})
        assert status == 200, run
        cls.run_id = run["id"]
        cls.run_pid = run["pid"]

        # A run that was just launched must be readable right away (no 404 race while the child starts).
        status, first = cls.req("GET", "/api/runs/" + cls.run_id)
        assert status == 200, first
        assert first["id"] == cls.run_id

        snap = None
        deadline = time.time() + 90
        while time.time() < deadline:
            status, current = cls.req("GET", "/api/runs/" + cls.run_id)
            if status == 200 and current.get("status") not in ("live", "starting"):
                snap = current
                break
            time.sleep(0.25)
        if snap is None:
            raise RuntimeError("demo run did not finish within 90 s")
        cls.finished_snap = snap

    @classmethod
    def tearDownClass(cls):
        cls.server.stop_event.set()
        cls.server.shutdown()
        cls.server.server_close()
        shutil.rmtree(cls.home, ignore_errors=True)
        if OLD_HOME is None:
            os.environ.pop("PULSE_HOME", None)
        else:
            os.environ["PULSE_HOME"] = OLD_HOME

    # ------------------------------------------------------------------ helpers

    @classmethod
    def req(cls, method, path, body=None, headers=None, timeout=30, send_token=True):
        hdrs = dict(headers or {})
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            hdrs.setdefault("Content-Type", "application/json")
            if send_token and "X-Pulse" not in hdrs:
                hdrs["X-Pulse"] = "1"
        elif not send_token and "X-Pulse" not in hdrs:
            hdrs["X-Pulse"] = ""
        request = urllib.request.Request(cls.base + path, data=data, headers=hdrs, method=method)
        try:
            with urllib.request.urlopen(request, timeout=timeout) as resp:
                raw = resp.read()
                return resp.status, cls.decode(raw, resp.headers.get("Content-Type", ""))
        except urllib.error.HTTPError as exc:
            return exc.code, cls.decode(exc.read(), exc.headers.get("Content-Type", ""))

    @staticmethod
    def decode(raw, content_type):
        text = raw.decode("utf-8", "replace")
        if "json" in content_type:
            return json.loads(text, parse_constant=_reject_constant)   # strict: NaN / Infinity are errors
        return text

    # ------------------------------------------------------------------ tests

    def test_static_files_and_spa_fallback(self):
        status, html = self.req("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("app.js", html)
        self.assertIn("styles.css", html)
        status, js = self.req("GET", "/static/app.js")
        self.assertEqual(status, 200)
        self.assertGreater(len(js), 20000)
        status, css = self.req("GET", "/static/styles.css")
        self.assertEqual(status, 200)
        self.assertGreater(len(css), 5000)
        status, _ = self.req("GET", "/favicon.ico")
        self.assertEqual(status, 200)
        status, spa = self.req("GET", "/some/client/route")
        self.assertEqual(status, 200)
        self.assertIn("app.js", spa)
        status, _ = self.req("GET", "/static/../server.py")
        self.assertEqual(status, 404)
        status, payload = self.req("GET", "/api/does-not-exist")
        self.assertEqual(status, 404)
        self.assertIn("error", payload)

    def test_overview_is_strict_json_with_sparklines(self):
        status, raw = self.req("GET", "/api/overview")
        self.assertEqual(status, 200)
        for key in ("version", "home", "runs", "demos", "ai", "live", "default_dir"):
            self.assertIn(key, raw)
        self.assertEqual([d["name"] for d in raw["demos"]], ["healthy", "diverging", "silent_bug"])
        self.assertGreaterEqual(len(raw["runs"]), 1)
        entry = next(r for r in raw["runs"] if r["id"] == self.run_id)
        self.assertIsInstance(entry["spark"], list)
        self.assertIsInstance(entry["severity_counts"], dict)

    def test_run_snapshot_and_artifacts(self):
        snap = self.finished_snap
        self.assertEqual(snap["status"], "finished")
        self.assertEqual(snap["script_name"], "silent_bug.py")
        self.assertGreaterEqual(len(snap["findings"]), 2)
        checks = {f["check"] for f in snap["findings"]}
        self.assertIn("suspiciously_perfect", checks)
        self.assertIn("mirrored_metric", checks)

        status, lint_payload = self.req("GET", "/api/runs/%s/lint" % self.run_id)
        self.assertEqual(status, 200)
        self.assertEqual([f["rule"] for f in lint_payload["findings"]], ["stale_validation"])
        self.assertEqual(lint_payload["fixes"], [])
        self.assertEqual(lint_payload["script"], self.demo_copy("silent_bug.py"))

        status, output = self.req("GET", "/api/runs/%s/output" % self.run_id)
        self.assertEqual(status, 200)
        self.assertIn("done", output["text"])

        status, verify_state = self.req("GET", "/api/runs/%s/verify" % self.run_id)
        self.assertEqual(status, 200)
        self.assertEqual(verify_state["status"], "none")

    def test_stream_replays_a_finished_run(self):
        request = urllib.request.Request(self.base + "/api/runs/%s/stream" % self.run_id)
        events = []
        with urllib.request.urlopen(request, timeout=30) as resp:
            self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
            kind = None
            for raw_line in resp:
                line = raw_line.decode("utf-8", "replace").rstrip("\n")
                if line.startswith("event:"):
                    kind = line.split(":", 1)[1].strip()
                elif line.startswith("data:"):
                    data = json.loads(line[5:].strip(), parse_constant=_reject_constant)
                    events.append((kind, data))
                    if kind == "done":
                        break
        kinds = [k for k, _ in events]
        self.assertIn("snapshot", kinds)
        self.assertEqual(kinds[-1], "done")
        done = events[-1][1]
        self.assertEqual(done["snapshot"]["id"], self.run_id)
        self.assertIn("lints", done)
        self.assertIn("fixes", done)
        self.assertIn("verify", done)
        self.assertIn("output", done)
        first_snapshot = next(d for k, d in events if k == "snapshot")
        self.assertEqual(first_snapshot["id"], self.run_id)

    def test_post_guard(self):
        status, payload = self.req("POST", "/api/verify", {"run": self.run_id}, send_token=False)
        self.assertEqual(status, 403)
        self.assertIn("X-Pulse", payload["error"])
        status, _ = self.req("POST", "/api/verify", {"run": self.run_id},
                             headers={"Origin": "http://evil.example", "X-Pulse": "1"})
        self.assertEqual(status, 403)
        status, _ = self.req("POST", "/api/chat", {"run": self.run_id, "question": "hello"},
                             headers={"Origin": "http://127.0.0.1:%d" % self.port, "X-Pulse": "1"})
        self.assertEqual(status, 200)          # same-origin with the header is allowed
        status, _ = self.req("POST", "/api/nope", {})
        self.assertEqual(status, 404)

    def test_run_validation_errors(self):
        status, payload = self.req("POST", "/api/run", {"demo": "nope"})
        self.assertEqual(status, 400)
        self.assertIn("nope", payload["error"])
        status, payload = self.req("POST", "/api/run", {"script": "/definitely/not/here.py"})
        self.assertEqual(status, 400)
        self.assertIn("not found", payload["error"])
        status, payload = self.req("POST", "/api/run", {"script": "   "})
        self.assertEqual(status, 400)
        status, payload = self.req("GET", "/api/runs/zzzzzz-not-a-run")
        self.assertEqual(status, 404)

    def test_lint_endpoint_scan_and_apply(self):
        example = os.path.join(ROOT, "examples", "torch_bugs.py")
        status, scanned = self.req("POST", "/api/lint", {"paths": example})
        self.assertEqual(status, 200)
        rules = {f["rule"] for f in scanned["findings"]}
        self.assertEqual(len(rules), 9)
        self.assertIn("scheduler_before_step", rules)
        self.assertEqual(scanned["applied"], [])

        tmp = tempfile.mkdtemp(prefix="pulse-lintapi-")
        self.addCleanup(shutil.rmtree, tmp, True)
        target = os.path.join(tmp, "torch_bugs.py")
        shutil.copyfile(example, target)
        status, fixed = self.req("POST", "/api/lint", {"paths": tmp, "apply": True})
        self.assertEqual(status, 200)
        self.assertEqual(sorted(item["rule"] for item in fixed["applied"]),
                         ["scheduler_before_step", "softmax_before_ce", "suspicious_lr", "unshuffled_dataloader"])
        remaining = {f["rule"] for f in fixed["findings"]}
        self.assertEqual(remaining, {"eval_without_no_grad", "eval_without_train", "argmax_batch_dim",
                                     "zero_grad_after_step", "loss_append_without_item"})

    def test_config_roundtrip(self):
        status, config = self.req("GET", "/api/config")
        self.assertEqual(status, 200)
        self.assertEqual(config["sensitivity"], 0.3)
        self.assertFalse(config["ai"]["configured"])
        status, updated = self.req("POST", "/api/config", {"sensitivity": 0.55, "interval": 0.1,
                                                           "ai": {"model": "test-model", "base_url": "http://localhost:9/v1"}})
        self.assertEqual(status, 200)
        self.assertEqual(updated["sensitivity"], 0.55)
        self.assertEqual(updated["interval"], 0.1)
        self.assertEqual(updated["ai"]["model"], "test-model")
        status, bad = self.req("POST", "/api/config", {"sensitivity": 5})
        self.assertEqual(status, 400)
        status, restored = self.req("POST", "/api/config", {"sensitivity": 0.3, "interval": 0.05,
                                                            "ai": {"model": "gpt-4o-mini", "base_url": "https://api.openai.com/v1"}})
        self.assertEqual(restored["sensitivity"], 0.3)

    def test_chat_explain_and_fix_errors(self):
        status, chat = self.req("POST", "/api/chat", {"run": self.run_id, "question": "Is the validation metric real?"})
        self.assertEqual(status, 200)
        self.assertEqual(chat["mode"], "offline")
        self.assertGreater(len(chat["reply"]), 20)
        self.assertEqual(chat["run"], self.run_id)
        status, bad = self.req("POST", "/api/chat", {"run": self.run_id, "question": "   "})
        self.assertEqual(status, 400)

        status, explain = self.req("POST", "/api/explain", {"run": self.run_id, "ai": False})
        self.assertEqual(status, 200)
        self.assertEqual(explain["mode"], "offline")
        self.assertGreater(len(explain["reply"]), 20)

        status, err = self.req("POST", "/api/fixes/apply", {"run": self.run_id})
        self.assertEqual(status, 400)          # stale_validation has no auto-fix
        status, err = self.req("POST", "/api/fixes/propose", {"run": self.run_id, "instruction": "fix it"})
        self.assertEqual(status, 400)          # no model configured -> clear error, not a crash
        status, err = self.req("POST", "/api/verify", {"run": "zzzzzz"})
        self.assertEqual(status, 404)
        status, err = self.req("POST", "/api/runs/%s/control" % self.run_id, {"action": "pause"})
        self.assertEqual(status, 400)          # finished run: cannot accept controls; must not 500

    def test_demo_copy_is_refreshed_for_new_runs(self):
        copy = self.demo_copy("silent_bug.py")
        with open(copy, "a", encoding="utf-8") as handle:
            handle.write("\n# local edit\n")
        with open(copy, "r", encoding="utf-8") as handle:
            self.assertIn("# local edit", handle.read())
        again = self.mod._demo_path("silent_bug", refresh=True)
        self.assertEqual(again, copy)
        with open(copy, "r", encoding="utf-8") as handle:
            text = handle.read()
        self.assertNotIn("# local edit", text)
        self.assertIn("STEPS = 700", text)

    def test_browse_lists_python_files_and_dirs(self):
        status, listing = self.req("GET", "/api/browse?path=" + urllib.request.quote(ROOT))
        self.assertEqual(status, 200)
        self.assertEqual(os.path.realpath(listing["path"]), os.path.realpath(ROOT))
        names = {e["name"]: e for e in listing["entries"]}
        self.assertIn("pulse", names)
        self.assertTrue(names["pulse"]["is_dir"])
        self.assertTrue(all(e["name"].endswith(".py") or e["is_dir"] for e in listing["entries"]))

    def test_live_controls_pause_resume_stop(self):
        from pulse.core.util import pid_alive
        status, run = self.req("POST", "/api/run", {"demo": "diverging"})
        self.assertEqual(status, 200)
        run_id, pid = run["id"], run["pid"]

        def snapshot():
            code, snap = self.req("GET", "/api/runs/" + run_id)
            return snap if code == 200 else {}

        def wait_for(predicate, seconds=12.0):
            deadline = time.time() + seconds
            while time.time() < deadline:
                snap = snapshot()
                if snap and predicate(snap):
                    return snap
                time.sleep(0.15)
            return None

        def has_event(snap, name):
            return any(e.get("event") == name for e in snap.get("events", []))

        try:
            snap = wait_for(lambda s: s.get("status") == "live" and (s.get("step") or 0) > 5)
            self.assertIsNotNone(snap, "run never went live")

            status, _ = self.req("POST", "/api/runs/%s/control" % run_id, {"action": "pause"})
            self.assertEqual(status, 200)
            self.assertIsNotNone(wait_for(lambda s: has_event(s, "paused"), 6.0), "pause was not acknowledged")
            time.sleep(0.4)                      # let an in-flight sample land
            frozen = snapshot().get("step")
            time.sleep(0.8)
            self.assertEqual(snapshot().get("step"), frozen, "sampling should stay paused")

            status, _ = self.req("POST", "/api/runs/%s/control" % run_id, {"action": "resume"})
            self.assertEqual(status, 200)
            self.assertIsNotNone(wait_for(lambda s: has_event(s, "resumed"), 6.0),
                                 "resume was not processed while paused")
            self.assertIsNotNone(wait_for(lambda s: (s.get("step") or 0) > frozen, 6.0),
                                 "sampling did not restart after resume")

            status, _ = self.req("POST", "/api/runs/%s/control" % run_id, {"action": "stop"})
            self.assertEqual(status, 200)
            snap = wait_for(lambda s: s.get("status") == "stopped", 8.0)
            self.assertIsNotNone(snap, "run was not stopped")
            self.assertTrue(has_event(snap, "stop_requested"))
            deadline = time.time() + 6.0
            while time.time() < deadline and pid_alive(pid):
                time.sleep(0.1)
            self.assertFalse(pid_alive(pid), "a stopped run's process must exit")
        finally:
            if pid_alive(pid):
                try:
                    os.kill(pid, 9)
                except OSError:
                    pass

    def test_apply_without_id_applies_every_proposal(self):
        script = os.path.join(self.home, "two_bugs.py")
        with open(script, "w", encoding="utf-8") as handle:
            handle.write(
                "import torch\nfrom torch.utils.data import DataLoader\n"
                "LR = 2.5\noptimizer = torch.optim.Adam(model.parameters(), lr=LR)\n"
                "for x, y in DataLoader(dataset, batch_size=4, shuffle=False):\n"
                "    loss = model(x).sum()\n    loss.backward()\n    optimizer.zero_grad()\n    optimizer.step()\n")
        run_id = "fake-run-0001"
        run_dir = os.path.join(self.home, "runs", run_id)
        os.makedirs(run_dir)
        with open(os.path.join(run_dir, "session.json"), "w", encoding="utf-8") as handle:
            json.dump({"id": run_id, "script": script, "started": time.time(), "argv": [],
                       "cwd": self.home, "pid": 999999}, handle)

        status, payload = self.req("GET", "/api/runs/%s/lint" % run_id)
        self.assertEqual(status, 200)
        self.assertEqual(sorted(f["rule"] for f in payload["findings"]),
                         ["suspicious_lr", "unshuffled_dataloader"])
        self.assertEqual(len([f for f in payload["fixes"] if f["status"] == "proposed"]), 2)

        status, applied = self.req("POST", "/api/fixes/apply", {"run": run_id})
        self.assertEqual(status, 200, applied)
        self.assertEqual(len(applied["applied"]), 2)
        self.assertEqual(applied["errors"], [])
        self.assertEqual(applied["findings"], [])
        self.assertTrue(all(f["status"] == "applied" for f in applied["fixes"]))
        with open(script, "r", encoding="utf-8") as handle:
            text = handle.read()
        self.assertIn("LR = 0.001", text)
        self.assertIn("shuffle=True", text)

    def demo_copy(self, filename):
        return os.path.join(self.home, "demos", filename)


if __name__ == "__main__":
    unittest.main()
