"""mllint static checks and the safe auto-fixer."""
import os
import shutil
import tempfile
import unittest

from pulse.core import fixer, lint

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EXAMPLE = os.path.join(ROOT, "examples", "torch_bugs.py")


def rules_of(source):
    return {f.rule for f in lint.lint_source(source, "sample.py")}


class LintRulesTest(unittest.TestCase):
    def test_example_file_triggers_expected_rules(self):
        findings = lint.lint_file(EXAMPLE)
        rules = {f.rule for f in findings}
        self.assertEqual(rules, {
            "suspicious_lr", "unshuffled_dataloader", "eval_without_no_grad", "eval_without_train",
            "argmax_batch_dim", "softmax_before_ce", "scheduler_before_step", "zero_grad_after_step",
            "loss_append_without_item",
        })
        fixable = {f.rule for f in findings if f.fixable}
        self.assertEqual(fixable, {"suspicious_lr", "unshuffled_dataloader", "softmax_before_ce",
                                   "scheduler_before_step"})
        by_rule = {f.rule: f for f in findings}
        self.assertEqual(by_rule["suspicious_lr"].line, 27)
        self.assertEqual(by_rule["scheduler_before_step"].line, 66)
        self.assertEqual(by_rule["zero_grad_after_step"].line, 68)

    def test_softmax_before_cross_entropy_direct_and_via_variable(self):
        direct = "import torch.nn.functional as F\nloss = F.cross_entropy(F.softmax(logits, dim=1), y)\n"
        found = lint.lint_source(direct, "a.py")
        self.assertEqual([f.rule for f in found], ["softmax_before_ce"])
        self.assertTrue(found[0].fixable)

        via = ("import torch.nn as nn\nimport torch.nn.functional as F\n"
               "criterion = nn.CrossEntropyLoss()\n"
               "probs = F.softmax(logits, dim=1)\n"
               "loss = criterion(probs, y)\n")
        found = lint.lint_source(via, "b.py")
        self.assertEqual([f.rule for f in found], ["softmax_before_ce"])
        self.assertTrue(found[0].fixable)

    def test_sigmoid_with_bce_with_logits(self):
        src = ("import torch\nimport torch.nn as nn\ncriterion = nn.BCEWithLogitsLoss()\n"
               "loss = criterion(torch.sigmoid(logits), target)\n")
        found = lint.lint_source(src, "c.py")
        self.assertEqual([f.rule for f in found], ["sigmoid_with_bce_logits"])
        self.assertTrue(found[0].fixable)

    def test_missing_zero_grad_and_wiring(self):
        src = ("import torch\nmodel = torch.nn.Linear(2, 2)\nopt = torch.optim.SGD(model.parameters(), lr=0.1)\n"
               "for x, y in loader:\n    loss = model(x).sum()\n    loss.backward()\n    opt.step()\n")
        self.assertIn("no_zero_grad", rules_of(src))

        no_step = ("import torch\nmodel = torch.nn.Linear(2, 2)\nopt = torch.optim.SGD(model.parameters(), lr=0.1)\n"
                   "loss = model(x).sum()\nloss.backward()\n")
        self.assertIn("backward_without_step", rules_of(no_step))

        no_backward = ("import torch\nmodel = torch.nn.Linear(2, 2)\nopt = torch.optim.SGD(model.parameters(), lr=0.1)\n"
                       "for x, y in loader:\n    opt.step()\n")
        self.assertIn("step_without_backward", rules_of(no_backward))

    def test_validation_function_without_eval(self):
        src = ("import torch\ndef validate(model, loader):\n    total = 0\n    for x, y in loader:\n"
               "        out = model(x)\n        total += out.sum().item()\n    return total\n")
        rules = rules_of(src)
        self.assertIn("val_without_eval", rules)
        self.assertIn("eval_without_no_grad", rules)

    def test_eval_without_train(self):
        src = ("import torch\nmodel = torch.nn.Linear(2, 2)\nopt = torch.optim.SGD(model.parameters(), lr=0.1)\n"
               "model.eval()\nfor x, y in loader:\n    loss = model(x).sum()\n    opt.zero_grad()\n"
               "    loss.backward()\n    opt.step()\n")
        self.assertIn("eval_without_train", rules_of(src))

    def test_stale_validation_and_argmax_and_append(self):
        src = ("val_loss = loss\n"
               "import torch\nlogits = torch.zeros(4, 3)\npreds = logits.argmax(dim=0)\n"
               "loss = logits.sum()\nhistory = []\nhistory.append(loss)\n")
        rules = rules_of(src)
        self.assertIn("stale_validation", rules)
        self.assertIn("argmax_batch_dim", rules)
        self.assertIn("loss_append_without_item", rules)

    def test_suspicious_lr_resolves_constants_and_aliases(self):
        src = ("import torch\nLR = 2.5\nlr = LR\n"
               "opt = torch.optim.Adam(model.parameters(), lr=lr)\n")
        found = [f for f in lint.lint_source(src, "d.py") if f.rule == "suspicious_lr"]
        self.assertEqual(len(found), 1)
        self.assertEqual(found[0].line, 2)
        self.assertTrue(found[0].fixable)
        self.assertIn("Adam", found[0].message)

    def test_sanity_lr_is_not_flagged(self):
        src = ("import torch\nopt = torch.optim.Adam(model.parameters(), lr=1e-3)\n"
               "opt2 = torch.optim.SGD(model.parameters(), lr=0.05, momentum=0.9)\n")
        self.assertEqual([f for f in lint.lint_source(src, "e.py") if f.rule == "suspicious_lr"], [])

    def test_keras_rules(self):
        src = "model.compile(optimizer='adam', loss='sparse_categorical_crossentropy')\nmodel.fit(x, y, epochs=3)\n"
        rules = rules_of(src)
        self.assertIn("keras_compile_no_metrics", rules)
        self.assertIn("keras_no_validation", rules)

    def test_scaler_leak(self):
        src = ("from sklearn.preprocessing import StandardScaler\nfrom sklearn.model_selection import train_test_split\n"
               "scaler = StandardScaler()\nX = scaler.fit_transform(X)\nX_train, X_test = train_test_split(X, y)\n")
        self.assertIn("scaler_leak", rules_of(src))

    def test_syntax_error_is_reported(self):
        found = lint.lint_source("def broken(:\n    pass\n", "bad.py")
        self.assertEqual(found[0].rule, "syntax_error")
        self.assertEqual(found[0].severity, "critical")


class LintFixerTest(unittest.TestCase):
    def test_all_safe_fixes_apply_one_after_another(self):
        tmp = tempfile.mkdtemp(prefix="pulse-lintfix-")
        self.addCleanup(shutil.rmtree, tmp, True)
        target = os.path.join(tmp, "torch_bugs.py")
        shutil.copyfile(EXAMPLE, target)

        applied = []
        for _ in range(10):
            records = fixer.lint_fix_records(target)
            if not records:
                break
            fixer.apply_record(records[0], None)
            applied.append(records[0]["rule"])
        self.assertEqual(applied, ["suspicious_lr", "unshuffled_dataloader", "softmax_before_ce",
                                   "scheduler_before_step"])

        remaining = {f.rule for f in lint.lint_file(target)}
        self.assertEqual(remaining, {"eval_without_no_grad", "eval_without_train", "argmax_batch_dim",
                                     "zero_grad_after_step", "loss_append_without_item"})

        with open(target, "r", encoding="utf-8") as handle:
            text = handle.read()
        self.assertIn("LR = 0.001", text)
        self.assertIn("shuffle=True", text)
        self.assertIn("loss = criterion(logits, y)", text)
        self.assertNotIn("F.softmax", text)
        self.assertNotIn("probs = ", text)
        code_lines = [line.strip() for line in text.splitlines()]
        step_line = next(i for i, line in enumerate(code_lines) if line.startswith("optimizer.step()"))
        sched_line = next(i for i, line in enumerate(code_lines) if line.startswith("scheduler.step()"))
        self.assertLess(step_line, sched_line)

    def test_apply_softmax_fix_rewrites_call(self):
        tmp = tempfile.mkdtemp(prefix="pulse-lintfix-")
        self.addCleanup(shutil.rmtree, tmp, True)
        target = os.path.join(tmp, "m.py")
        with open(target, "w", encoding="utf-8") as handle:
            handle.write("import torch.nn.functional as F\nprobs = F.softmax(logits, dim=1)\nloss = F.cross_entropy(probs, y)\n")
        records = fixer.lint_fix_records(target)
        self.assertEqual(len(records), 1)
        fixer.apply_record(records[0], None)
        with open(target, "r", encoding="utf-8") as handle:
            text = handle.read()
        self.assertIn("loss = F.cross_entropy(logits, y)", text)
        self.assertEqual([f for f in lint.lint_file(target) if f.rule == "softmax_before_ce"], [])


if __name__ == "__main__":
    unittest.main()
