"""Shape assertions for training code: ``pulse.check_shape(logits, "(B, 10)")``.

A named dimension like ``B`` matches any size, but every occurrence of ``B`` in
one call - and across ``check_shapes`` - must be the same size. ``*`` matches any
single dimension without binding, ``?`` the same. This catches the classic
silent failures (labels with the wrong batch size, logits transposed, a feature
dimension that changed) at the line where they happen instead of 200 steps later.
"""
from __future__ import annotations

import os
import re
import sys
import sysconfig
import traceback
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from .backend import shape_of

Token = Tuple[str, Any]


class ShapeMismatch(AssertionError):
    pass


class ShapeReport:
    """Result of one shape check. Truthy when the shape matched."""

    def __init__(self, name: str, actual: Any, expected: Any, ok: bool, message: str = "") -> None:
        self.name = name
        self.actual = actual
        self.expected = expected
        self.ok = ok
        self.message = message

    def __bool__(self) -> bool:
        return self.ok

    def __repr__(self) -> str:
        return f"<ShapeReport {self.name}: {'ok' if self.ok else 'MISMATCH'} {self.message}>"

    def __str__(self) -> str:
        mark = "ok" if self.ok else "MISMATCH"
        return self.message or f"{self.name}: {mark} actual={self.actual} expected={self.expected}"


def parse_spec(spec: Any) -> List[str]:
    if isinstance(spec, str):
        text = spec.strip()
        if text.startswith("(") and text.endswith(")"):
            text = text[1:-1]
        if text.startswith("[") and text.endswith("]"):
            text = text[1:-1]
        if not text.strip():
            return []
        return [part.strip() for part in text.split(",") if part.strip()]
    if isinstance(spec, (tuple, list)):
        return [str(part).strip() for part in spec]
    raise TypeError(f"shape spec must be a string or sequence, not {type(spec).__name__}")


def _match(shape: Tuple[int, ...], tokens: List[str], env: Dict[str, int]) -> Tuple[bool, str]:
    if len(shape) != len(tokens):
        return False, f"expected {len(tokens)} dims {tuple(tokens)}, got shape {shape}"
    for position, (dim, token) in enumerate(zip(shape, tokens)):
        if token in ("*", "?"):
            continue
        if re.fullmatch(r"-?\d+", token):
            if int(token) != dim:
                return False, f"dim {position} is {dim}, expected {token}"
            continue
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", token):
            return False, f"cannot parse dimension {token!r} at position {position}"
        if token in env:
            if env[token] != dim:
                return False, f"dim {position} ({token}) is {dim}, but {token} was {env[token]} earlier"
        else:
            env[token] = dim
    return True, ""


def _fmt(shape: Any) -> str:
    return "(" + ", ".join(str(d) for d in shape) + ")" if shape is not None else "no shape"


def check_shape(value: Any, expected: Any = None, name: Optional[str] = None, *,
                raise_on_mismatch: bool = False) -> ShapeReport:
    """Describe a value's shape and, when ``expected`` is given, check it."""
    label = name or "value"
    shape = shape_of(value)
    if shape is None:
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            shape = ()
        else:
            report = ShapeReport(label, None, expected, False, f"{label}: no .shape attribute ({type(value).__name__})")
            if raise_on_mismatch:
                raise ShapeMismatch(report.message)
            return report
    if expected is None:
        return ShapeReport(label, shape, None, True, f"{label}: shape {_fmt(shape)}")
    tokens = parse_spec(expected)
    env: Dict[str, int] = {}
    ok, why = _match(shape, tokens, env)
    message = (f"{label}: shape {_fmt(shape)} matches {_fmt(tokens)}" if ok
               else f"{label}: shape {_fmt(shape)} does not match {_fmt(tokens)} - {why}")
    report = ShapeReport(label, shape, tuple(tokens), ok, message)
    if not ok and raise_on_mismatch:
        raise ShapeMismatch(message)
    return report


def check_shapes(checks: Dict[str, Tuple[Any, Any]], *, raise_on_mismatch: bool = False) -> List[ShapeReport]:
    """Check several values against specs that share one symbol table.

    ``check_shapes({"x": (x, "(B, 784)"), "y": (y, "(B,)")})``: both ``B`` must agree.
    """
    env: Dict[str, int] = {}
    reports: List[ShapeReport] = []
    for name, pair in checks.items():
        if not isinstance(pair, (tuple, list)) or len(pair) != 2:
            raise TypeError(f"check_shapes[{name!r}] must be (value, spec)")
        value, spec = pair
        shape = shape_of(value)
        if shape is None:
            ok, why = False, "no .shape attribute"
        else:
            ok, why = _match(shape, parse_spec(spec), env)
        tokens = parse_spec(spec)
        message = (f"{name}: shape {_fmt(shape)} matches {_fmt(tokens)}" if ok
                   else f"{name}: shape {_fmt(shape)} does not match {_fmt(tokens)} - {why}")
        report = ShapeReport(name, shape, tuple(tokens), ok, message)
        reports.append(report)
        if not ok and raise_on_mismatch:
            raise ShapeMismatch(message)
    return reports


def _is_user_source(filename: str) -> bool:
    """A file of the caller's code: not this package, the standard library or an installed one."""
    if not filename or filename.startswith("<"):
        return False
    package_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    absolute = os.path.abspath(filename)
    if absolute.startswith(package_dir + os.sep):
        return False
    stdlib = sysconfig.get_paths().get("stdlib") or ""
    if stdlib and os.path.normcase(absolute).startswith(os.path.normcase(os.path.abspath(stdlib)) + os.sep):
        return False
    parts = [p.lower() for p in absolute.replace("\\", "/").split("/")][:-1]
    if {"site-packages", "dist-packages"}.intersection(parts):
        return False
    return not any(p in ("lib", "lib64") and q.startswith("python") for p, q in zip(parts, parts[1:]))


class _Shaped:
    """A value that only carries a shape, so an expectation can be checked without the original."""

    def __init__(self, shape: Tuple[int, ...]) -> None:
        self.shape = tuple(shape)


def dry_run(train_fn: Callable[[], Any], expectations: Optional[Dict[str, Any]] = None,
            *, limit_names: int = 120) -> Dict[str, Any]:
    """Call ``train_fn`` once and record the shapes of the arrays/tensors its code makes.

    This is the shape discovery pass Pulse 2.0 ran for ``auto_track(train_fn)``: run the
    function once under a light line tracer, look at local values that expose ``.shape``
    (NumPy arrays, PyTorch/TensorFlow/JAX tensors, or any object with a shape), and
    report every name with the shape(s) it had. When the same name takes more than one
    shape during the pass (a batch loop, a reshaped variable), all of them are kept.

    ``expectations`` maps a name to a shape spec like ``"(B, 10)"``; they share one symbol
    table (``B`` must agree), and each is checked against the last shape seen. Only names
    that already exist when the pass ends are checked against their last shape.

    An exception raised by ``train_fn`` is part of the result (``error``), never raised
    from here: a crash during the shape pass is exactly what the user needs to see.
    """
    if not callable(train_fn):
        raise TypeError("dry_run needs a callable (the training function)")
    shapes: Dict[str, Dict[str, Any]] = {}
    files: List[str] = []
    observations = 0

    def record(frame: Any) -> None:
        nonlocal observations
        for name, value in list(frame.f_locals.items()):
            if name.startswith("_") or name in ("self", "cls"):
                continue
            if name in shapes and len(shapes) >= limit_names:
                continue
            shape = shape_of(value)
            if shape is None:
                continue
            entry = shapes.get(name)
            if entry is None:
                if len(shapes) >= limit_names:
                    continue
                dtype = getattr(value, "dtype", None)
                entry = shapes[name] = {"shape": tuple(shape), "shapes": [tuple(shape)],
                                        "dtype": None if dtype is None else str(dtype), "observations": 0}
            elif tuple(shape) not in entry["shapes"]:
                entry["shapes"].append(tuple(shape))
                entry["shape"] = tuple(shape)
            entry["observations"] += 1
            observations += 1

    def local_tracer(frame: Any, event: str, arg: Any) -> Any:
        if event in ("line", "return"):
            # 'return' matters: a variable assigned on a function's last executed line
            # never gets a later 'line' event, and its shape would be lost.
            record(frame)
        return local_tracer

    def global_tracer(frame: Any, event: str, arg: Any) -> Any:
        if event == "call":
            filename = frame.f_code.co_filename or ""
            if _is_user_source(filename):
                if filename not in files:
                    files.append(filename)
                return local_tracer
        return None

    error: Optional[Dict[str, Any]] = None
    previous_trace = sys.gettrace()
    try:
        sys.settrace(global_tracer)
        train_fn()
    except SystemExit as exc:
        if exc.code not in (None, 0):
            error = {"type": "SystemExit", "message": "the dry run called exit(%r)" % (exc.code,),
                     "traceback": traceback.format_exc()}
    except BaseException as exc:  # the dry run's failure is the result
        error = {"type": type(exc).__name__, "message": str(exc)[:600],
                 "traceback": traceback.format_exc()}
    finally:
        sys.settrace(previous_trace)

    checks = []
    if expectations:
        for name, spec in expectations.items():
            entry = shapes.get(name)
            if entry is None:
                checks.append({"name": name, "spec": str(spec), "ok": False,
                               "message": "%s: no value with a shape under that name" % name})
            else:
                report = check_shape(_Shaped(entry["shape"]), spec, name)
                checks.append({"name": name, "spec": str(spec), "ok": bool(report),
                               "message": report.message})
    return {"ok": error is None and all(c["ok"] for c in checks), "error": error, "shapes": shapes,
            "expectations": checks, "files": files, "observations": observations}


def render_dry_run(report: Dict[str, Any], limit: int = 30) -> str:
    """The shape pass as a few readable lines."""
    lines: List[str] = ["[pulse] shape dry run:"]
    shapes = report.get("shapes") or {}
    if shapes:
        shown = sorted(shapes.items())[:limit]
        for name, entry in shown:
            seen = entry.get("shapes") or [entry.get("shape")]
            shape_text = " -> ".join(_fmt(s) for s in seen)
            dtype = " " + entry["dtype"] if entry.get("dtype") else ""
            lines.append("  %-22s %s%s" % (name, shape_text, dtype))
        if len(shapes) > len(shown):
            lines.append("  ... and %d more" % (len(shapes) - len(shown)))
    else:
        lines.append("  no value with a shape was seen (the function may not run any array/tensor code)")
    for check in report.get("expectations") or []:
        lines.append("  %s %s" % ("OK  " if check.get("ok") else "FAIL", check.get("message")))
    error = report.get("error")
    if error:
        lines.append("  the dry run raised %s: %s" % (error.get("type"), error.get("message")))
    return "\n".join(lines)


def explain_shape_error(message: str) -> Optional[str]:
    """Turn a common framework shape error into a hint."""
    low = (message or "").lower()
    if ("size mismatch" in low and "m1" in low and "m2" in low) or "cannot be multiplied" in low or "mat1 and mat2" in low:
        return ("Matrix shapes do not align. Check that the layer before the error outputs "
                "the feature size the next layer expects (a Linear/Conv in_features mismatch is usual).")
    if "must match the size of tensor" in low:
        return ("Two tensors broadcast together wrongly. Check batch size and that labels/predictions "
                "have the same leading dimension.")
    if "expected scalar type" in low or "dtype" in low and "match" in low:
        return "Mixed dtypes. Cast inputs and model to the same dtype (e.g. .float() or .long() for labels)."
    if "same device" in low or "cuda" in low and "cpu" in low:
        return "A tensor and the model are on different devices. Move both to the same device."
    return None
