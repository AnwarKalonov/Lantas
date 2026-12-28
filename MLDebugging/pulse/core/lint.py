"""mllint - deterministic static checks for machine-learning code.

Every rule here is a pure function of source text (no model, no runtime state),
so each finding is reproducible and most come with a safe, mechanical fix.

Rules cover the failures that do not crash a run:

* redundant or wrong activations with a loss (softmax before cross-entropy,
  sigmoid before BCELoss, sigmoid with BCEWithLogitsLoss)
* backward/optimizer wiring (backward without step, step without backward,
  missing zero_grad, zero_grad after step, scheduler stepped before optimizer)
* train/eval mode (validation without model.eval(), eval without no_grad(),
  never switching back to train())
* wrong or stale values (val_loss = train_loss, argmax over the batch dim,
  loss tensors appended without .item(), unshuffled loaders)
* suspicious learning rates (too high for Adam / manual descent, zero or negative)
* data hygiene (scaler fit before train_test_split)
* Keras fit/compile that hides failure (no validation data, no metrics)

Each finding carries ``fix`` when a single deterministic edit (or set of edits)
is known to be safe. ``pulse fix`` applies them with a backup and undo.
"""
from __future__ import annotations

import ast
import difflib
import os
import re
from typing import Any, Dict, Iterable, List, Optional, Sequence, Set, Tuple

SKIP_DIRS = {"__pycache__", "node_modules", "site-packages", "dist-packages", "venv", ".venv",
             "env", "build", "dist", "runs", "wandb", "checkpoints", ".git", ".pulse", ".pulse_stream",
             ".mypy_cache", ".pytest_cache", ".tox"}

_CE_CLASSES = {"CrossEntropyLoss", "NLLLoss", "CTCLoss"}
_BCE_CLASSES = {"BCELoss"}
_BCE_LOGITS_CLASSES = {"BCEWithLogitsLoss"}
_OPTIMIZER_CLASSES = {"Adam", "AdamW", "SGD", "RMSprop", "Adagrad", "Adadelta", "Adamax",
                      "Nadam", "RAdam", "LBFGS", "ASGD"}
_ADAM_LIKE = {"Adam", "AdamW", "RMSprop", "Adagrad", "Adadelta", "Adamax", "Nadam", "RAdam"}
_SCHEDULER_CLASSES = {"StepLR", "MultiStepLR", "ExponentialLR", "CosineAnnealingLR",
                      "CosineAnnealingWarmRestarts", "OneCycleLR", "ReduceLROnPlateau",
                      "LambdaLR", "CyclicLR", "LinearLR", "SequentialLR", "MultiplicativeLR",
                      "PolynomialLR", "ConstantLR", "ChainedScheduler"}
_MODEL_NAMES = {"model", "net", "classifier", "network", "module", "estimator", "predictor"}
_LOSSY_NAMES = ("loss", "criterion")
_BATCHED_HINTS = ("logits", "outputs", "output", "preds", "predictions", "y_pred", "probs",
                  "scores", "logits_val", "val_logits", "out", "pred")
_STOCHASTIC_LAYERS = {"Dropout", "Dropout2d", "Dropout1d", "AlphaDropout", "BatchNorm1d",
                      "BatchNorm2d", "BatchNorm3d", "BatchNorm", "SyncBatchNorm", "InstanceNorm1d",
                      "InstanceNorm2d", "LayerNorm", "GroupNorm"}
_ACTIVATION_CALLS = {"softmax", "log_softmax", "sigmoid", "Sigmoid", "Softmax"}

_TRAIN_FUNC_RE = re.compile(r"(?i)^(val|valid|validate|validation|eval|evaluate|testing|test)(_|$)")
_VAL_NAME_RE = re.compile(r"(?i)^(val|valid|validation|eval|test)_")
_LR_NAMES = {"lr", "learning_rate", "base_lr"}
_LR_KWARGS = {"lr", "learning_rate"}


class LintFinding:
    """One static finding. ``fix`` is an optional safe edit set."""

    def __init__(self, rule: str, severity: str, message: str, file: str, line: Optional[int] = None,
                 col: int = 0, snippet: str = "", why: str = "", fix: Optional[Dict[str, Any]] = None,
                 confidence: str = "high") -> None:
        self.rule = rule
        self.severity = severity
        self.message = message
        self.file = file
        self.line = line
        self.col = col
        self.snippet = snippet
        self.why = why
        self.fix = fix
        self.confidence = confidence

    @property
    def fixable(self) -> bool:
        return bool(self.fix and self.fix.get("edits"))

    def key(self) -> Tuple[str, str, Optional[int], str]:
        return (self.rule, self.file, self.line, self.message)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "rule": self.rule, "severity": self.severity, "message": self.message,
            "file": self.file, "line": self.line, "col": self.col, "snippet": self.snippet,
            "why": self.why, "fixable": self.fixable, "computed_fix": self.fix,
            "confidence": self.confidence,
        }

    def __repr__(self) -> str:
        return f"<LintFinding {self.severity} {self.rule} {self.file}:{self.line} {self.message[:60]!r}>"


# ----------------------------------------------------------------------------- edit helpers


def char_col(line_text: str, byte_col: int) -> int:
    """AST col_offset is a UTF-8 byte offset; edits use character columns."""
    if byte_col <= 0:
        return 0
    try:
        return len(line_text.encode("utf-8")[:byte_col].decode("utf-8", "ignore"))
    except Exception:
        return byte_col


def apply_edits(source: str, edits: Sequence[Dict[str, Any]]) -> str:
    """Apply ``{"start": [line, col], "end": [line, col], "text": ...}`` edits (1-based lines,
    0-based character columns) in one pass. Raises ValueError on overlap or bad spans."""
    lines = source.splitlines(keepends=True)
    offsets = [0]
    for line in lines:
        offsets.append(offsets[-1] + len(line))

    def position(line: int, col: int, end: bool = False) -> int:
        line = int(line)
        if line < 1:
            return 0
        if line > len(lines):
            return offsets[-1] if end else offsets[-1]
        base = offsets[line - 1]
        text = lines[line - 1]
        col = max(0, min(int(col), len(text.rstrip("\r\n"))))
        return base + col

    resolved = []
    for edit in edits:
        start = position(edit["start"][0], edit["start"][1])
        end = position(edit["end"][0], edit["end"][1], end=True)
        if end < start:
            raise ValueError("edit end before start")
        resolved.append((start, end, edit.get("text") or ""))
    resolved.sort(key=lambda item: (item[0], item[1]), reverse=True)
    out = source
    last_start: Optional[int] = None
    for start, end, text in resolved:
        if last_start is not None and end > last_start:
            raise ValueError("overlapping edits")
        out = out[:start] + text + out[end:]
        last_start = start
    return out


def unified_diff(old: str, new: str, fromfile: str = "a", tofile: str = "b") -> str:
    if old == new:
        return ""
    lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(),
                                      fromfile=fromfile, tofile=tofile, lineterm="", n=3))
    return "\n".join(lines)


# ----------------------------------------------------------------------------- AST helpers


def _dotted(node: ast.AST) -> str:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        prefix = _dotted(node.value)
        return f"{prefix}.{node.attr}" if prefix else node.attr
    if isinstance(node, ast.Call):
        return _dotted(node.func)
    if isinstance(node, ast.Subscript):
        return _dotted(node.value)
    return ""


def _short(name: str) -> str:
    return name.rsplit(".", 1)[-1] if name else ""


def _const_number(node: ast.AST) -> Optional[float]:
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
        return float(node.value)
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.USub, ast.UAdd)):
        inner = _const_number(node.operand)
        if inner is not None:
            return -inner if isinstance(node.op, ast.USub) else inner
    return None


def _is_softmax_call(node: ast.AST) -> bool:
    if not isinstance(node, ast.Call):
        return False
    short = _short(_dotted(node.func))
    return short in ("softmax", "Softmax", "log_softmax", "LogSoftmax")


def _is_sigmoid_call(node: ast.AST) -> bool:
    if not isinstance(node, ast.Call):
        return False
    short = _short(_dotted(node.func))
    return short in ("sigmoid", "Sigmoid")


def _unwrap_activation(node: ast.Call) -> Optional[ast.AST]:
    """The tensor an activation call wraps: sigmoid(x) -> x, nn.Sigmoid()(x) -> x."""
    if node.args:
        return node.args[0]
    for keyword in node.keywords:
        if keyword.arg in ("input", "x"):
            return keyword.value
    return None


def _iter_calls(node: ast.AST) -> Iterable[ast.Call]:
    for child in ast.walk(node):
        if isinstance(child, ast.Call):
            yield child


def _contains_call(node: ast.AST, predicate) -> Optional[ast.Call]:
    for call in _iter_calls(node):
        if predicate(call):
            return call
    return None


class _Linter:
    def __init__(self, source: str, path: str) -> None:
        self.source = source
        self.path = path
        self.lines = source.splitlines()
        self.tree = ast.parse(source, filename=path)
        self.findings: List[LintFinding] = []
        self.parents: Dict[ast.AST, ast.AST] = {}
        for parent in ast.walk(self.tree):
            for child in ast.iter_child_nodes(parent):
                self.parents[child] = parent
        self.calls: List[ast.Call] = [n for n in ast.walk(self.tree) if isinstance(n, ast.Call)]
        self.funcs: List[ast.FunctionDef] = [n for n in ast.walk(self.tree)
                                             if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))]
        self.assigns: List[ast.Assign] = [n for n in ast.walk(self.tree) if isinstance(n, ast.Assign)]
        self.augassigns: List[ast.AugAssign] = [n for n in ast.walk(self.tree) if isinstance(n, ast.AugAssign)]
        self.imports: Set[str] = set()
        for node in ast.walk(self.tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    self.imports.add(alias.name.split(".")[0])
            elif isinstance(node, ast.ImportFrom) and node.module:
                self.imports.add(node.module.split(".")[0])
        self.uses_torch = "torch" in self.imports or any(
            _dotted(c.func).split(".")[0] in ("torch",) or _dotted(c.func).startswith("F.") for c in self.calls)
        self.criterion_vars: Dict[str, str] = {}     # variable -> class short name
        self.softmax_vars: Dict[str, ast.Call] = {}   # variable -> the softmax call assigned to it
        self.optimizer_vars: Set[str] = set()
        self.optimizer_family: Optional[str] = None
        self.scheduler_vars: Set[str] = set()
        self.model_receivers: Set[str] = set()
        self._collect()

    # ------------------------------------------------------------------ facts

    def _collect(self) -> None:
        for assign in self.assigns:
            name = None
            if len(assign.targets) == 1:
                name = _dotted(assign.targets[0])
            value = assign.value
            if isinstance(value, ast.Call):
                short = _short(_dotted(value.func))
                if _is_softmax_call(value) and name and len(assign.targets) == 1:
                    self.softmax_vars[name] = value
                if short in _CE_CLASSES or short in _BCE_CLASSES or short in _BCE_LOGITS_CLASSES:
                    if name:
                        self.criterion_vars[name] = short
                dotted = _dotted(value.func)
                is_scheduler = short in _SCHEDULER_CLASSES or "lr_scheduler" in dotted or "scheduler" in short.lower()
                # Schedulers also live under torch.optim.*, so test them first and never treat them as optimizers.
                if not is_scheduler and (short in _OPTIMIZER_CLASSES or ".optim." in dotted):
                    if name:
                        self.optimizer_vars.add(name)
                    if short in _OPTIMIZER_CLASSES:
                        self.optimizer_family = short
                if is_scheduler:
                    if name:
                        self.scheduler_vars.add(name)
        if self.optimizer_family is None:
            for call in self.calls:
                short = _short(_dotted(call.func))
                if short in _OPTIMIZER_CLASSES:
                    self.optimizer_family = short
                    break
        for call in self.calls:
            name = _dotted(call.func)
            if name.endswith(".eval") or name.endswith(".train"):
                receiver = _dotted(call.func.value) if isinstance(call.func, ast.Attribute) else ""
                short = receiver.rsplit(".", 1)[-1]
                if short in _MODEL_NAMES or ".model" in receiver or ".net" in receiver:
                    self.model_receivers.add(receiver)
        for func in self.funcs:
            if _TRAIN_FUNC_RE.search(func.name or ""):
                for call in _iter_calls(func):
                    receiver = self._model_call_receiver(call)
                    if receiver:
                        self.model_receivers.add(receiver)

    def _calls_named(self, suffix: str) -> List[ast.Call]:
        out = []
        for call in self.calls:
            name = _dotted(call.func)
            if name == suffix or name.endswith("." + suffix):
                out.append(call)
        return out

    def _receiver_of(self, call: ast.Call) -> str:
        if isinstance(call.func, ast.Attribute):
            return _dotted(call.func.value)
        return _dotted(call.func)

    def _is_optimizer_receiver(self, receiver: str) -> bool:
        if not receiver:
            return False
        if receiver in self.optimizer_vars:
            return True
        last = receiver.rsplit(".", 1)[-1].lower()
        return last in ("optimizer", "opt", "optim", "optimiser")

    def _optimizer_steps(self) -> List[ast.Call]:
        out = []
        for call in self.calls:
            name = _dotted(call.func)
            if not (name == "step" or name.endswith(".step")):
                continue
            receiver = self._receiver_of(call)
            if receiver in self.scheduler_vars or "scheduler" in receiver.lower() or "sched" in receiver.lower():
                continue
            if self._is_optimizer_receiver(receiver):
                out.append(call)
            elif "scaler" in receiver.lower() and call.args:
                # scaler.step(optimizer) performs the optimizer step
                out.append(call)
        return out

    def _scheduler_steps(self) -> List[ast.Call]:
        out = []
        for call in self.calls:
            name = _dotted(call.func)
            if not (name == "step" or name.endswith(".step")):
                continue
            receiver = self._receiver_of(call)
            last = receiver.rsplit(".", 1)[-1].lower()
            if receiver in self.scheduler_vars or "scheduler" in last or "sched" in last:
                out.append(call)
        return out

    def _zero_grads(self) -> List[ast.Call]:
        out = []
        for call in self.calls:
            name = _dotted(call.func)
            last = _short(name)
            if last in ("zero_grad", "zero_grads") or name.endswith(".zero_grad"):
                out.append(call)
        return out

    def _grad_clears(self) -> bool:
        if self._zero_grads():
            return True
        for assign in self.assigns:
            if isinstance(assign.value, ast.Constant) and assign.value.value is None:
                target = _dotted(assign.targets[0])
                if target.endswith(".grad"):
                    return True
        return False

    def _backwards(self) -> List[ast.Call]:
        return [c for c in self.calls if _short(_dotted(c.func)) == "backward"]

    def _model_call_receiver(self, call: ast.Call) -> Optional[str]:
        func = call.func
        if isinstance(func, ast.Name) and func.id in _MODEL_NAMES:
            return func.id
        if isinstance(func, ast.Attribute):
            attr = func.attr
            if attr in _MODEL_NAMES:
                return _dotted(func.value)
        return None

    # ------------------------------------------------------------------ spans & findings

    def _line_text(self, lineno: int) -> str:
        if 1 <= lineno <= len(self.lines):
            return self.lines[lineno - 1]
        return ""

    def _char_col(self, lineno: int, byte_col: int) -> int:
        return char_col(self._line_text(lineno), byte_col)

    def _span(self, node: ast.AST) -> Tuple[int, int, int, int]:
        line = getattr(node, "lineno", 1)
        col = self._char_col(line, getattr(node, "col_offset", 0))
        end_line = getattr(node, "end_lineno", line) or line
        end_col = self._char_col(end_line, getattr(node, "end_col_offset", 0) or 0)
        if end_line == line and end_col < col:
            end_col = col
        return line, col, end_line, end_col

    def _slice(self, node: ast.AST) -> str:
        line, col, end_line, end_col = self._span(node)
        if line == end_line:
            return self._line_text(line)[col:end_col]
        parts = [self._line_text(line)[col:]]
        parts.extend(self.lines[line:end_line - 1])
        parts.append(self._line_text(end_line)[:end_col])
        return "\n".join(parts)

    def _single_line(self, node: ast.AST) -> bool:
        line = getattr(node, "lineno", 1)
        end_line = getattr(node, "end_lineno", line) or line
        return line == end_line

    def _add(self, rule: str, severity: str, message: str, line: Optional[int], *, snippet: str = "",
             why: str = "", fix: Optional[Dict[str, Any]] = None, confidence: str = "high") -> None:
        self.findings.append(LintFinding(rule, severity, message, self.path, line, 0, snippet, why, fix, confidence))

    def _replace_node(self, node: ast.AST, text: str) -> Dict[str, Any]:
        line, col, end_line, end_col = self._span(node)
        return {"start": [line, col], "end": [end_line, end_col], "text": text}

    def _name_counts(self, name: str) -> Tuple[int, int]:
        """(loads, stores) of a plain name in the whole module."""
        loads = stores = 0
        for node in ast.walk(self.tree):
            if isinstance(node, ast.Name) and node.id == name:
                if isinstance(node.ctx, ast.Load):
                    loads += 1
                elif isinstance(node.ctx, (ast.Store, ast.Del)):
                    stores += 1
        return loads, stores

    def _unused_assign_removal(self, name: str, call: ast.Call) -> Optional[Dict[str, Any]]:
        """Edit that deletes `name = <call>` when that variable is written once and read once (at the use site)."""
        loads, stores = self._name_counts(name)
        if loads != 1 or stores != 1:
            return None
        for assign in self.assigns:
            if (len(assign.targets) == 1 and isinstance(assign.targets[0], ast.Name)
                    and assign.targets[0].id == name and assign.value is call):
                if not self._single_line(assign):
                    return None
                line_text = self._line_text(assign.lineno)
                end_col = self._char_col(assign.lineno, assign.end_col_offset or 0)
                rest = line_text[end_col:].strip()
                if rest and not rest.startswith("#"):
                    return None                       # something else shares the line; keep it
                if assign.lineno < len(self.lines):
                    return {"start": [assign.lineno, 0], "end": [assign.lineno + 1, 0], "text": ""}
                return {"start": [assign.lineno, 0], "end": [assign.lineno, len(line_text)], "text": ""}
        return None

    def _enclosing_loop(self, node: ast.AST) -> Optional[ast.AST]:
        current = self.parents.get(node)
        while current is not None:
            if isinstance(current, (ast.For, ast.While)):
                return current
            current = self.parents.get(current)
        return None

    # ------------------------------------------------------------------ rules

    def run(self) -> List[LintFinding]:
        self.rule_activation_loss()
        self.rule_backward_wiring()
        self.rule_train_eval()
        self.rule_stale_validation()
        self.rule_argmax()
        self.rule_loss_append()
        self.rule_suspicious_lr()
        self.rule_unshuffled_loader()
        self.rule_keras()
        self.rule_scaler_leak()
        self.findings.sort(key=lambda f: (f.line or 0, f.rule))
        return self.findings

    # softmax before cross-entropy, sigmoid before BCE, sigmoid with BCEWithLogits
    def rule_activation_loss(self) -> None:
        handled_ce: Set[int] = set()
        for call in self.calls:
            name = _dotted(call.func)
            short = _short(name)
            receiver = self._receiver_of(call)
            kind = None
            if short in ("cross_entropy", "nll_loss") and ("functional" in name or name.startswith("F.") or name.startswith("torch.") or name.startswith("nn.")):
                kind = "ce"
            elif receiver in self.criterion_vars:
                crit = self.criterion_vars[receiver]
                kind = ("ce" if crit in _CE_CLASSES else "bce" if crit in _BCE_CLASSES
                        else "bce_logits" if crit in _BCE_LOGITS_CLASSES else None)
            elif short in _CE_CLASSES or short in _BCE_CLASSES or short in _BCE_LOGITS_CLASSES:
                continue
            if kind is None or id(call) in handled_ce:
                continue
            argument = call.args[0] if call.args else next(
                (kw.value for kw in call.keywords if kw.arg in ("input", "x")), None)
            if argument is None:
                continue
            handled_ce.add(id(call))
            if kind == "ce":
                soft = _contains_call(argument, _is_softmax_call)
                via_var = None
                if soft is None and isinstance(argument, ast.Name) and argument.id in self.softmax_vars:
                    via_var = self.softmax_vars[argument.id]
                    soft = via_var
                if soft is None:
                    continue
                inner = _unwrap_activation(soft)
                fix = None
                if inner is not None and self._single_line(argument) and self._single_line(soft):
                    fix = {"title": "Pass the raw logits to cross-entropy",
                           "edits": [self._replace_node(argument, self._slice(inner))]}
                    if via_var is not None:
                        # The `probs = softmax(...)` line is dead once the loss takes the raw logits.
                        removal = self._unused_assign_removal(argument.id, soft)
                        if removal is not None:
                            fix["edits"].append(removal)
                via_text = f" (softmax computed in `{argument.id}`)" if via_var is not None else ""
                self._add("softmax_before_ce", "warning",
                          f"{_display_call(call, self.criterion_vars)} already applies log_softmax; calling softmax "
                          f"before it{via_text} makes the loss saturate and slows learning",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why="CrossEntropyLoss / cross_entropy / nll_loss expect raw logits. Softmax before them "
                              "squashes the gradients (probabilities are all within [0, 1]).",
                          fix=fix)
            elif kind == "bce":
                sig = _contains_call(argument, _is_sigmoid_call)
                if sig is None:
                    continue
                inner = _unwrap_activation(sig)
                if inner is None:
                    continue
                fix = None
                ctor_edit = None
                if receiver in self.criterion_vars:
                    for assign in self.assigns:
                        if _dotted(assign.targets[0]) == receiver and isinstance(assign.value, ast.Call):
                            ctor_name = _dotted(assign.value.func)
                            ctor_edit = self._replace_node(assign.value.func, ctor_name.replace("BCELoss", "BCEWithLogitsLoss"))
                            break
                if self._single_line(argument) and self._single_line(sig) and ctor_edit is not None:
                    fix = {"title": "Use BCEWithLogitsLoss on raw logits",
                           "edits": [ctor_edit, self._replace_node(argument, self._slice(inner))]}
                self._add("sigmoid_before_bce", "warning",
                          "BCELoss expects probabilities and applies its own log; a sigmoid before it saturates "
                          "the loss. Use BCEWithLogitsLoss directly on the logits",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why="BCEWithLogitsLoss combines sigmoid and binary cross-entropy in one numerically "
                              "stable op. Two separate ops lose gradient when the sigmoid saturates.",
                          fix=fix)
            elif kind == "bce_logits":
                sig = _contains_call(argument, _is_sigmoid_call)
                if sig is None:
                    continue
                inner = _unwrap_activation(sig)
                if inner is None:
                    continue
                fix = None
                if self._single_line(argument) and self._single_line(sig):
                    fix = {"title": "Remove the sigmoid before BCEWithLogitsLoss",
                           "edits": [self._replace_node(argument, self._slice(inner))]}
                self._add("sigmoid_with_bce_logits", "warning",
                          "BCEWithLogitsLoss applies its own sigmoid; calling sigmoid first squashes the "
                          "gradients and makes the loss less stable",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why="BCEWithLogitsLoss = sigmoid + BCE fused. Adding sigmoid yourself applies it twice.",
                          fix=fix)

    # backward / optimizer wiring
    def rule_backward_wiring(self) -> None:
        backwards = self._backwards()
        steps = self._optimizer_steps()
        zeros = self._zero_grads()
        if not self.uses_torch and not self.optimizer_vars:
            return
        for call in backwards:
            if not (call.func and isinstance(call.func, ast.Attribute)):
                continue
            if not steps and self.optimizer_vars:
                self._add("backward_without_step", "critical",
                          "loss.backward() computes gradients, but no optimizer.step() is ever called - the "
                          "weights never update (the loss stays frozen)",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why="Gradients are written to .grad by backward(); only optimizer.step() applies them.")
                break
        if steps and not backwards and self.uses_torch:
            self._add("step_without_backward", "critical",
                      "optimizer.step() is called but loss.backward() never is - gradients are never computed, "
                      "so the optimizer updates nothing",
                      steps[0].lineno, snippet=self._line_text(steps[0].lineno).strip(),
                      why="An optimizer step applies the tensors in .grad. Without backward() those are None/zero.")
        if steps and backwards and not self._grad_clears():
            self._add("no_zero_grad", "warning",
                      "Gradients are never cleared: add optimizer.zero_grad(set_to_none=True) before "
                      "loss.backward() (or after optimizer.step())",
                      steps[0].lineno, snippet=self._line_text(steps[0].lineno).strip(),
                      why="backward() adds to .grad. Without zero_grad(), each step uses the sum of every "
                          "previous step's gradients.")
        if steps and zeros:
            step_lines = sorted(c.lineno for c in steps)
            zero_lines = sorted(c.lineno for c in zeros)
            # same loop: a zero_grad that comes after the step in the loop body accumulates for one step
            loops = set()
            for call in steps + zeros:
                loop = self._enclosing_loop(call)
                if loop is not None:
                    loops.add(loop)
            for loop in loops:
                loop_steps = [c.lineno for c in steps if self._is_within(c, loop)]
                loop_zeros = [c.lineno for c in zeros if self._is_within(c, loop)]
                if loop_steps and loop_zeros and min(loop_zeros) > max(loop_steps):
                    self._add("zero_grad_after_step", "warning",
                              "optimizer.zero_grad() runs after optimizer.step() inside the loop: gradients "
                              "accumulate during backward() before every step. Move zero_grad() before "
                              "loss.backward()",
                              min(loop_zeros), snippet=self._line_text(min(loop_zeros)).strip(),
                              why="The usual order is zero_grad -> forward -> loss -> backward -> step. Clearing "
                                  "after step() still leaves the next backward adding to stale gradients.")
                    break
            if not loops and min(zero_lines) > max(step_lines):
                self._add("zero_grad_after_step", "warning",
                          "optimizer.zero_grad() is called after optimizer.step(); clear gradients before "
                          "loss.backward() instead",
                          min(zero_lines), snippet=self._line_text(min(zero_lines)).strip(),
                          why="Clearing after step() leaves the next backward adding to stale gradients.")
        # scheduler before optimizer
        schedulers = self._scheduler_steps()
        if schedulers and steps:
            blocks: Set[Optional[ast.AST]] = set()
            for call in schedulers + steps:
                blocks.add(self._block_of(call))
            for block in blocks:
                block_steps = [c for c in steps if self._block_of(c) is block]
                block_scheds = [c for c in schedulers if self._block_of(c) is block]
                if not block_steps or not block_scheds:
                    continue
                sched_call, step_call = block_scheds[0], block_steps[0]
                if sched_call.lineno < step_call.lineno:
                    fix = self._swap_statement_fix(sched_call, step_call)
                    self._add("scheduler_before_step", "warning",
                              "scheduler.step() is called before optimizer.step() - PyTorch warns about this, "
                              "and the first optimizer update already uses the new learning rate",
                              sched_call.lineno, snippet=self._line_text(sched_call.lineno).strip(),
                              why="Call optimizer.step() before scheduler.step(). With ReduceLROnPlateau pass "
                                  "the validation metric: scheduler.step(val_loss).",
                              fix=fix)

    def _is_within(self, node: ast.AST, ancestor: ast.AST) -> bool:
        current: Optional[ast.AST] = node
        while current is not None:
            if current is ancestor:
                return True
            current = self.parents.get(current)
        return False

    def _block_of(self, node: ast.AST) -> Optional[ast.AST]:
        """The nearest loop or module-level block that contains the call's statement."""
        loop = self._enclosing_loop(node)
        if loop is not None:
            return loop
        # Module level: use the tree as the block, but only when not inside a function.
        current = self.parents.get(node)
        in_function = False
        while current is not None:
            if isinstance(current, (ast.FunctionDef, ast.AsyncFunctionDef)):
                in_function = True
                break
            current = self.parents.get(current)
        return None if in_function else self.tree

    def _statement_of(self, call: ast.Call) -> Optional[ast.AST]:
        current: Optional[ast.AST] = call
        while current is not None and not isinstance(current, ast.stmt):
            current = self.parents.get(current)
        return current

    def _swap_statement_fix(self, first: ast.Call, second: ast.Call) -> Optional[Dict[str, Any]]:
        """Swap two adjacent single-line statements (scheduler before optimizer)."""
        stmt_a = self._statement_of(first)
        stmt_b = self._statement_of(second)
        if stmt_a is None or stmt_b is None or stmt_a is stmt_b:
            return None
        if getattr(stmt_a, "lineno", None) != getattr(stmt_a, "end_lineno", None):
            return None
        if getattr(stmt_b, "lineno", None) != getattr(stmt_b, "end_lineno", None):
            return None
        parent = self.parents.get(stmt_a)
        if parent is None or self.parents.get(stmt_b) is not parent:
            return None
        body = getattr(parent, "body", None)
        if not isinstance(body, list):
            return None
        try:
            ia, ib = body.index(stmt_a), body.index(stmt_b)
        except ValueError:
            return None
        if ib != ia + 1 or stmt_b.lineno != stmt_a.lineno + 1:
            return None
        line_a = self._line_text(stmt_a.lineno)
        line_b = self._line_text(stmt_b.lineno)
        if not line_a.strip() or not line_b.strip():
            return None
        combined = line_b + "\n" + line_a
        edit = {"start": [stmt_a.lineno, 0], "end": [stmt_b.lineno, len(line_b)], "text": combined}
        return {"title": "Step the optimizer before the scheduler",
                "edits": [edit]}

    # train / eval mode
    def rule_train_eval(self) -> None:
        evals = [c for c in self.calls if _dotted(c.func).endswith(".eval") and not c.args]
        trains = [c for c in self.calls if _dotted(c.func).endswith(".train") and not c.args]
        has_training = bool(self._backwards() or self._optimizer_steps())
        for func in self.funcs:
            if not _TRAIN_FUNC_RE.search(func.name or ""):
                continue
            model_calls = []
            for call in _iter_calls(func):
                receiver = self._model_call_receiver(call)
                if receiver:
                    model_calls.append((call, receiver))
            if not model_calls:
                continue
            has_eval_inside = any(self._is_within(c, func) for c in evals)
            if not has_eval_inside and not evals:
                call, receiver = model_calls[0]
                fix = None
                body = list(func.body)
                if body:
                    first = body[0]
                    # a docstring is not a statement to insert after
                    if (isinstance(first, ast.Expr) and isinstance(getattr(first, "value", None), ast.Constant)
                            and isinstance(first.value.value, str) and len(body) > 1):
                        first = body[1]
                    line_text = self._line_text(first.lineno)
                    indent = line_text[: len(line_text) - len(line_text.lstrip())]
                    if first.lineno > func.lineno:
                        fix = {"title": f"Switch the model to eval mode in {func.name}",
                               "edits": [{"start": [first.lineno, 0], "end": [first.lineno, 0],
                                          "text": f"{indent}{receiver}.eval()\n"}]}
                self._add("val_without_eval", "warning",
                          f"validation function {func.name}() runs {receiver}(...) while the model is still in "
                          f"training mode (dropout and BatchNorm active): the validation score is noisy and wrong",
                          func.lineno, snippet=self._line_text(func.lineno).strip(),
                          why="Call model.eval() at the start of validation, and model.train() again after it "
                              "(or at the top of the training loop).",
                          fix=fix)
            if self.uses_torch and not any(
                    _short(_dotted(c.func)) in ("no_grad", "inference_mode", "set_grad_enabled")
                    for c in self.calls):
                self._add("eval_without_no_grad", "info",
                          f"validation function {func.name}() forwards the model without torch.no_grad(): the "
                          f"autograd graph is kept, costing memory and time",
                          func.lineno, snippet=self._line_text(func.lineno).strip(),
                          why="Wrap validation in `with torch.no_grad():` (or @torch.inference_mode()).")
        if evals and not trains and has_training:
            self._add("eval_without_train", "info",
                      f"{_dotted(evals[0].func)}() is called but .train() never is: after validation the model "
                      f"stays in eval mode, so training continues with dropout off and frozen BatchNorm stats",
                      evals[0].lineno, snippet=self._line_text(evals[0].lineno).strip(),
                      why="Put model.train() at the top of the training loop (or after validation).")

    # val_loss = train_loss
    def rule_stale_validation(self) -> None:
        for assign in self.assigns:
            if len(assign.targets) != 1 or not isinstance(assign.targets[0], ast.Name):
                continue
            target = assign.targets[0].id
            if not _VAL_NAME_RE.match(target) or not isinstance(assign.value, ast.Name):
                continue
            source = assign.value.id
            if source == target:
                continue
            target_stem = re.sub(r"(?i)^(val|valid|validation|eval|test)_?", "", target)
            source_stem = re.sub(r"(?i)^(train|training)_?", "", source)
            if source_stem in _LOSSY_NAMES or target_stem == source_stem or source.lower().startswith(("train_",)):
                self._add("stale_validation", "warning",
                          f"{target} is assigned the training value ({source}): validation metrics will mirror "
                          f"training and hide overfitting",
                          assign.lineno, snippet=self._line_text(assign.lineno).strip(),
                          why=f"Compute {target} with a forward pass on the validation set in eval mode "
                              f"instead of copying {source}.")

    # argmax over dim 0
    def rule_argmax(self) -> None:
        for call in self.calls:
            name = _dotted(call.func)
            short = _short(name)
            tensor_name = ""
            dim_value: Optional[float] = None
            if short in ("argmax", "max") and isinstance(call.func, ast.Attribute):
                receiver = call.func.value
                if isinstance(receiver, ast.Name):
                    tensor_name = receiver.id
                else:
                    continue
                # skip module attribute calls like np.max / torch.max
                if tensor_name in ("np", "torch", "F", "tf", "ops"):
                    continue
                dim_value = _const_number(call.args[0]) if call.args else None
                for kw in call.keywords:
                    if kw.arg == "dim":
                        dim_value = _const_number(kw.value)
            elif short == "argmax" and call.args:
                first = call.args[0]
                if isinstance(first, ast.Name):
                    tensor_name = first.id
                else:
                    continue
                dim_value = _const_number(call.args[1]) if len(call.args) > 1 else None
                for kw in call.keywords:
                    if kw.arg == "dim":
                        dim_value = _const_number(kw.value)
            if dim_value != 0 or not tensor_name:
                continue
            low = tensor_name.lower()
            if any(hint in low for hint in _BATCHED_HINTS):
                self._add("argmax_batch_dim", "warning",
                          f"{short}({tensor_name}, dim=0) reduces over the batch dimension: classes are usually "
                          f"dim=1 (or dim=-1). Accuracy computed this way stays near chance",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why=f"For logits shaped (batch, classes), use {tensor_name}.argmax(dim=1) or "
                              f"torch.argmax({tensor_name}, dim=-1).")

    # losses.append(loss) holds the graph
    def rule_loss_append(self) -> None:
        for call in self.calls:
            if not isinstance(call.func, ast.Attribute) or call.func.attr not in ("append", "extend"):
                continue
            if not call.args:
                continue
            arg = call.args[0]
            if isinstance(arg, (ast.Call, ast.Constant)):
                continue
            base = _dotted(arg.func.value) if isinstance(arg, ast.Attribute) and _short(_dotted(arg.func)) in ("item", "detach", "tolist") else _dotted(arg)
            low = base.lower()
            if any(s in low for s in ("loss", "criterion")) and not low.endswith(("_item", "_value")):
                self._add("loss_append_without_item", "warning",
                          f"appending {base} keeps the autograd graph alive at every step: memory grows "
                          f"without bound. Append {base}.item() (a plain float) instead",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why="A loss tensor references the whole graph. Storing it in a list pins every "
                              "activation until the list is cleared.")

    # learning rates
    def rule_suspicious_lr(self) -> None:
        candidates: List[Tuple[float, ast.AST, str, str]] = []   # value, node, label, family
        for call in self.calls:
            short = _short(_dotted(call.func))
            family = None
            if short in _OPTIMIZER_CLASSES or ".optim." in _dotted(call.func):
                family = short if short in _OPTIMIZER_CLASSES else (self.optimizer_family or "other")
                for kw in call.keywords:
                    if kw.arg in _LR_KWARGS:
                        number = _const_number(kw.value)
                        if number is not None and isinstance(kw.value, ast.Constant):
                            candidates.append((number, kw.value, f"{short or 'optimizer'} {kw.arg}", family))
        # Constants such as LR = 3.0 used through an alias (lr = LR) are resolved too.
        constant_defs: Dict[str, Tuple[float, ast.AST]] = {}
        for assign in self.assigns:
            if len(assign.targets) == 1 and isinstance(assign.targets[0], ast.Name):
                number = _const_number(assign.value)
                if number is not None and isinstance(assign.value, ast.Constant):
                    constant_defs.setdefault(assign.targets[0].id, (number, assign.value))
        for assign in self.assigns:
            if len(assign.targets) == 1 and isinstance(assign.targets[0], ast.Name):
                target = assign.targets[0].id
                if target.lower() not in _LR_NAMES:
                    continue
                family = self.optimizer_family or ("manual" if not self.optimizer_vars else "other")
                number = _const_number(assign.value)
                if number is not None and isinstance(assign.value, ast.Constant):
                    candidates.append((number, assign.value, target, family))
                elif isinstance(assign.value, ast.Name) and assign.value.id in constant_defs:
                    const_number, const_node = constant_defs[assign.value.id]
                    candidates.append((const_number, const_node, assign.value.id, family))
        seen_nodes: Set[int] = set()
        for number, node, label, family in candidates:
            if id(node) in seen_nodes:
                continue
            seen_nodes.add(id(node))
            problem = None
            suggestion = None
            context = ""
            if family in _ADAM_LIKE:
                if number <= 0:
                    problem, suggestion, context = "is zero or negative: the model cannot learn", "0.001", "Adam-family"
                elif number > 0.1:
                    problem, suggestion, context = (f"is very high for {family}: expect divergence or oscillation",
                                                    "0.001", "Adam-family")
                elif number < 1e-8:
                    problem, suggestion, context = (f"is vanishingly small for {family}: the model will barely move",
                                                    "0.001", "Adam-family")
            elif family == "SGD":
                if number <= 0:
                    problem, suggestion, context = "is zero or negative: the model cannot learn", "0.01", "SGD"
                elif number > 10:
                    problem, suggestion, context = "is very high for SGD: expect divergence", "0.01", "SGD"
            elif family == "manual":
                if number <= 0:
                    problem, suggestion, context = "is zero or negative: the model will not learn", "0.05", "manual gradient updates"
                elif number > 1.0:
                    problem, suggestion, context = ("is very high for manual gradient descent: expect divergence or "
                                                    "oscillation (start near 0.05)", "0.05", "manual gradient updates")
                elif number < 1e-7:
                    problem, suggestion, context = ("is vanishingly small: the model will barely move", "0.05",
                                                    "manual gradient updates")
            else:
                if number <= 0:
                    problem, suggestion, context = "is zero or negative: the model cannot learn", "0.001", "this optimizer"
                elif number > 1.0:
                    problem, suggestion, context = "is very high: expect divergence", "0.001", "this optimizer"
            if problem is None:
                continue
            fix = None
            if suggestion and isinstance(node, ast.Constant):
                fix = {"title": f"Set {label} to {suggestion}",
                       "edits": [self._replace_node(node, suggestion)]}
            self._add("suspicious_lr", "warning", f"{label} = {number:g} {problem}", node.lineno,
                      snippet=self._line_text(node.lineno).strip(),
                      why=f"Typical values: {context}. {('Try ' + suggestion + '.') if suggestion else ''}",
                      fix=fix)

    # DataLoader / fit shuffle
    def rule_unshuffled_loader(self) -> None:
        has_training = bool(self._backwards() or self._optimizer_steps() or self._calls_named("fit"))
        if not has_training:
            return
        for call in self.calls:
            short = _short(_dotted(call.func))
            if short == "DataLoader":
                shuffle_kw = next((kw for kw in call.keywords if kw.arg == "shuffle"), None)
                if shuffle_kw is not None:
                    if isinstance(shuffle_kw.value, ast.Constant) and shuffle_kw.value.value is False:
                        fix = {"title": "Shuffle the training DataLoader",
                               "edits": [self._replace_node(shuffle_kw.value, "True")]}
                        self._add("unshuffled_dataloader", "info",
                                  "DataLoader is created with shuffle=False: every epoch sees the same batch order, "
                                  "which biases training and causes periodic loss cycles",
                                  call.lineno, snippet=self._line_text(call.lineno).strip(),
                                  why="Training DataLoaders should shuffle each epoch (shuffle=True). Keep "
                                      "shuffle=False only for validation/test loaders.",
                                  fix=fix)
                else:
                    # Only flag a loader that looks like the training loader (assigned to train*).
                    parent = self._enclosing_assign(call)
                    target = _dotted(parent.targets[0]) if parent is not None and parent.targets else ""
                    if "train" in target.lower() and short == "DataLoader":
                        self._add("unshuffled_dataloader", "info",
                                  f"training DataLoader `{target}` does not set shuffle=True: batches come in the "
                                  f"same order every epoch",
                                  call.lineno, snippet=self._line_text(call.lineno).strip(),
                                  why="Add shuffle=True to the training DataLoader.", confidence="medium")
            elif short == "fit":
                shuffle_kw = next((kw for kw in call.keywords if kw.arg == "shuffle"), None)
                if shuffle_kw is not None and isinstance(shuffle_kw.value, ast.Constant) and shuffle_kw.value.value is False:
                    fix = {"title": "Shuffle during fit()",
                           "edits": [self._replace_node(shuffle_kw.value, "True")]}
                    self._add("unshuffled_dataloader", "info",
                              "fit() is called with shuffle=False: the training data is visited in the same order "
                              "every epoch", call.lineno, snippet=self._line_text(call.lineno).strip(),
                              why="Remove shuffle=False (shuffling is on by default in Keras fit).", fix=fix)

    def _enclosing_assign(self, node: ast.AST) -> Optional[ast.Assign]:
        current = self.parents.get(node)
        while current is not None:
            if isinstance(current, ast.Assign):
                return current
            if isinstance(current, ast.stmt):
                return None
            current = self.parents.get(current)
        return None

    # Keras fit/compile
    def rule_keras(self) -> None:
        for call in self.calls:
            short = _short(_dotted(call.func))
            if short == "fit":
                names = {kw.arg for kw in call.keywords}
                if "validation_data" not in names and "validation_split" not in names and "validation_generator" not in names:
                    self._add("keras_no_validation", "info",
                              "fit() has no validation_data or validation_split: overfitting and validation-loss "
                              "regressions will be invisible during training",
                              call.lineno, snippet=self._line_text(call.lineno).strip(),
                              why="Pass validation_data=(X_val, y_val) or validation_split=0.1 to model.fit().",
                              confidence="medium")
            elif short == "compile":
                names = {kw.arg for kw in call.keywords}
                if "loss" in names and "optimizer" in names and "metrics" not in names:
                    self._add("keras_compile_no_metrics", "info",
                              "compile() sets no metrics: only the loss is tracked. Add metrics=['accuracy'] (or the "
                              "right metric) so label/metric bugs are visible",
                              call.lineno, snippet=self._line_text(call.lineno).strip(),
                              why="A loss can fall while the metric you care about stays at chance (bad labels, "
                                  "wrong argmax). Metrics expose that.", confidence="medium")

    # scaler fit before split
    def rule_scaler_leak(self) -> None:
        splits = [c for c in self.calls if _short(_dotted(c.func)) == "train_test_split"]
        if not splits:
            return
        split_line = min(c.lineno for c in splits)
        for call in self.calls:
            name = _dotted(call.func)
            if not name.endswith((".fit", ".fit_transform")):
                continue
            receiver = self._receiver_of(call)
            if not any(key in receiver.lower() for key in ("scaler", "normalizer", "imputer", "encoder", "vectorizer", "pca")):
                continue
            if call.lineno < split_line:
                self._add("scaler_leak", "warning",
                          f"{receiver}.{_short(name)}() is called before train_test_split(): test-set statistics leak "
                          f"into the training features",
                          call.lineno, snippet=self._line_text(call.lineno).strip(),
                          why="Split first, then fit the scaler on the training split only and transform both "
                              "splits with it.")


def _display_call(call: ast.Call, criteria: Dict[str, str]) -> str:
    name = _dotted(call.func)
    receiver = _dotted(call.func.value) if isinstance(call.func, ast.Attribute) else name
    if receiver in criteria:
        return f"{receiver} ({criteria[receiver]})"
    return name or "this loss"


# ----------------------------------------------------------------------------- public API


def lint_source(source: str, path: str = "<string>") -> List[LintFinding]:
    try:
        return _Linter(source, path).run()
    except SyntaxError as exc:
        return [LintFinding("syntax_error", "critical",
                            f"Syntax error: {exc.msg} (line {exc.lineno})", path, exc.lineno or 1, 0,
                            (exc.text or "").strip(), "Python cannot run this file until the syntax error is fixed.")]
    except (ValueError, RecursionError) as exc:
        return [LintFinding("parse_error", "warning", f"Could not parse file: {exc}", path, 1, 0, "")]


def lint_file(path: str) -> List[LintFinding]:
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as handle:
            source = handle.read()
    except OSError as exc:
        return [LintFinding("unreadable", "info", f"Cannot read file: {exc}", path, None, 0, "")]
    return lint_source(source, path)


def is_test_path(path: str) -> bool:
    parts = path.replace("\\", "/").lower().split("/")
    name = parts[-1]
    return name.startswith("test_") or name.endswith("_test.py") or "tests" in parts


def collect_python_files(paths: Sequence[str], limit: int = 200, include_tests: bool = False) -> List[str]:
    out: List[str] = []
    seen: Set[str] = set()

    def add(path: str) -> None:
        absolute = os.path.abspath(path)
        if absolute in seen or not absolute.endswith(".py"):
            return
        if not include_tests and is_test_path(absolute):
            return
        try:
            if os.path.getsize(absolute) > 500_000:
                return
        except OSError:
            return
        seen.add(absolute)
        out.append(absolute)

    for raw in paths or ["."]:
        target = os.path.abspath(os.path.expanduser(raw))
        if os.path.isfile(target):
            add(target)
        elif os.path.isdir(target):
            for folder, dirs, files in os.walk(target):
                dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not d.startswith("."))
                for name in sorted(files):
                    if name.endswith(".py"):
                        add(os.path.join(folder, name))
                        if len(out) >= limit:
                            return out
    return out


def lint_paths(paths: Sequence[str], limit: int = 200, include_tests: bool = False) -> List[LintFinding]:
    findings: List[LintFinding] = []
    for file in collect_python_files(paths, limit=limit, include_tests=include_tests):
        findings.extend(lint_file(file))
    return findings


def project_files_for_script(script: Optional[str], limit: int = 12) -> List[str]:
    """The script plus Python files beside it (same folder), for linting a run."""
    if not script:
        return []
    script = os.path.abspath(script)
    if not os.path.isfile(script):
        return []
    out = [script]
    folder = os.path.dirname(script)
    try:
        names = sorted(os.listdir(folder))
    except OSError:
        return out
    for name in names:
        if not name.endswith(".py") or name == os.path.basename(script):
            continue
        path = os.path.join(folder, name)
        if is_test_path(path) or name.startswith("."):
            continue
        try:
            if os.path.getsize(path) > 500_000:
                continue
        except OSError:
            continue
        out.append(path)
        if len(out) >= limit:
            break
    return out
