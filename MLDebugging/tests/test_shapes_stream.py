"""Shape checks, stream files, control messages and run lookup."""
import json
import os
import re
import shutil
import tempfile
import time
import unittest

from pulse.core import shapes, stream

OLD_HOME = os.environ.get("PULSE_HOME")


class FakeTensor:
    def __init__(self, shape, dtype="float32"):
        self.shape = tuple(shape)
        self.dtype = dtype


def fake_shape(value):
    return shapes.shape_of(value)


class ShapesTest(unittest.TestCase):
    def test_shape_of_plain_values(self):
        self.assertIsNone(shapes.shape_of([1, 2, 3]))          # plain lists carry no .shape
        self.assertEqual(shapes.shape_of(FakeTensor((2, 2))), (2, 2))
        self.assertEqual(shapes.shape_of(FakeTensor(())), ())
        self.assertIsNone(shapes.shape_of("abc"))
        self.assertIsNone(shapes.shape_of(3.5))            # scalars have no shape; check_shape handles numbers itself

    def test_check_shape_literal_and_symbols(self):
        value = FakeTensor((8, 784))
        ok = shapes.check_shape(value, "(B, 784)", "x")
        self.assertTrue(ok)
        self.assertEqual(ok.actual, (8, 784))
        bad = shapes.check_shape(value, "(B, 10)", "x")
        self.assertFalse(bad)
        self.assertIn("784", bad.message)
        with self.assertRaises(shapes.ShapeMismatch):
            shapes.check_shape(value, "(B, 10)", "x", raise_on_mismatch=True)
        describe = shapes.check_shape(value, name="x")
        self.assertTrue(describe)
        self.assertIn("(8, 784)", describe.message)

    def test_check_shapes_share_symbol_table(self):
        x = FakeTensor((32, 784))
        y = FakeTensor((32,))
        logits = FakeTensor((32, 10))
        reports = shapes.check_shapes({"x": (x, "(B, D)"), "y": (y, "(B,)"), "logits": (logits, "(B, C)")})
        self.assertTrue(all(reports))
        self.assertEqual(len(reports), 3)

        mismatch = shapes.check_shapes({"x": (FakeTensor((32, 784)), "(B, D)"), "y": (FakeTensor((16,)), "(B,)")})
        self.assertFalse(mismatch[1])
        self.assertIn("B", mismatch[1].message)

    def test_parse_spec(self):
        self.assertEqual(shapes.parse_spec("(B, 784)"), ["B", "784"])
        self.assertEqual(shapes.parse_spec(["B", "*"]), ["B", "*"])
        with self.assertRaises(TypeError):
            shapes.parse_spec(123)

    def test_explain_shape_error(self):
        hint = shapes.explain_shape_error("size mismatch, m1: [32 x 784], m2: [100 x 10]")
        self.assertTrue(hint)
        self.assertIn("feature size", hint)
        self.assertIsNone(shapes.explain_shape_error("some unrelated failure"))
        hint2 = shapes.explain_shape_error("mat1 and mat2 shapes cannot be multiplied (32x784 and 100x10)")
        self.assertTrue(hint2)


class StreamTest(unittest.TestCase):
    def setUp(self):
        self.home = tempfile.mkdtemp(prefix="pulse-stream-")
        os.environ["PULSE_HOME"] = self.home

    def tearDown(self):
        shutil.rmtree(self.home, ignore_errors=True)
        if OLD_HOME is None:
            os.environ.pop("PULSE_HOME", None)
        else:
            os.environ["PULSE_HOME"] = OLD_HOME

    def test_stream_writer_and_reader_roundtrip(self):
        run_dir = os.path.join(self.home, "runs", "run-1")
        writer = stream.StreamWriter(run_dir, flush_seconds=0.01)
        self.assertTrue(writer.emit("session", {"script": "/tmp/train.py", "step": 0}))
        for step in range(1, 6):
            writer.emit("reading", {"step": step, "values": {"loss": 1.0 / step, "acc": step / 10.0}})
        writer.close()

        reader = stream.StreamReader(run_dir)
        frames = reader.poll()
        kinds = [f.get("k") for f in frames]
        self.assertEqual(kinds.count("reading"), 5)
        readings = [f for f in frames if f.get("k") == "reading"]
        self.assertEqual(readings[0]["values"]["loss"], 1.0)
        self.assertEqual(readings[-1]["step"], 5)
        self.assertEqual(reader.poll(), [])          # nothing new on the second poll

    def test_control_messages_are_appended(self):
        run_dir = os.path.join(self.home, "runs", "run-2")
        os.makedirs(run_dir)
        self.assertTrue(stream.send_control(run_dir, {"action": "pause"}))
        self.assertTrue(stream.send_control(run_dir, {"action": "set_interval", "interval": 0.2}))
        with open(os.path.join(run_dir, "control.jsonl"), "r", encoding="utf-8") as handle:
            lines = [json.loads(line) for line in handle if line.strip()]
        self.assertEqual([line["action"] for line in lines], ["pause", "set_interval"])
        self.assertEqual(lines[1]["interval"], 0.2)
        blocker = os.path.join(run_dir, "blocker")
        with open(blocker, "w", encoding="utf-8") as handle:
            handle.write("x")
        self.assertFalse(stream.send_control(os.path.join(blocker, "sub"), {"action": "pause"}))

    def test_find_run_resolution(self):
        sid = stream.new_session_id()
        self.assertRegex(sid, r"^\d{8}-\d{6}-[0-9a-f]{6}$")
        older = os.path.join(self.home, "runs", "20200101-000000-aaaaaa")
        newer = os.path.join(self.home, "runs", sid)
        for directory, started in ((older, time.time() - 100), (newer, time.time())):
            os.makedirs(directory)
            with open(os.path.join(directory, "session.json"), "w", encoding="utf-8") as handle:
                json.dump({"id": os.path.basename(directory), "started": started,
                           "script": "/tmp/x.py", "pid": 999999}, handle)
        # a directory without session.json is not a run
        os.makedirs(os.path.join(self.home, "runs", "20200101-000000-bbbbbb"))

        self.assertEqual(stream.find_run("latest"), newer)
        self.assertEqual(stream.find_run(""), newer)
        self.assertEqual(stream.find_run(sid), newer)
        self.assertEqual(stream.find_run(sid[:13]), newer)
        self.assertEqual(stream.find_run("20200101-000000-aaaaaa"), older)
        self.assertEqual(stream.find_run(newer), newer)
        self.assertIsNone(stream.find_run("zzzzzz"))
        self.assertEqual(stream.resolve_session_id(sid[:10]), sid)
        dirs = stream.list_run_dirs()
        self.assertEqual(dirs, [newer, older])
        self.assertEqual([os.path.basename(d) for d in dirs if re.match(r"^\d{8}-", os.path.basename(d))],
                         [sid, "20200101-000000-aaaaaa"])


if __name__ == "__main__":
    unittest.main()
