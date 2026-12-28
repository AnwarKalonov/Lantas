"""Tensor introspection across ML backends, without importing any framework.

Nothing here imports torch, tensorflow, jax or cupy. A value is recognised by the
module its type comes from, so a NumPy-only project never pays for framework
imports, and a training run that uses torch is examined through the torch it has
already loaded.

The one rule this module exists to enforce: reading metadata (shape, dtype,
device) never reads data. A ``.item()`` on a CUDA tensor is a device sync, so
``scalar_value`` refuses accelerator values unless the caller explicitly opts in.
"""
from __future__ import annotations

import importlib.util
import math
from typing import Any, Dict, List, Optional, Tuple

MAX_STAT_ELEMENTS = 1_000_000

_BACKEND_BY_ROOT = {
    "numpy": "numpy",
    "torch": "torch",
    "tensorflow": "tensorflow",
    "keras": "tensorflow",
    "jax": "jax",
    "jaxlib": "jax",
    "cupy": "cupy",
}

_ACCEL_TOKENS = ("cuda", "mps", "xpu", "rocm", "hip", "gpu", "tpu")


def _root_module(value: Any) -> str:
    try:
        module = type(value).__module__ or ""
    except Exception:
        return ""
    return module.split(".", 1)[0]


def backend_of(value: Any) -> str:
    """Name of the framework ``value`` belongs to: python, numpy, torch, ..."""
    if value is None or isinstance(value, (bool, str, bytes, bytearray, list, tuple, dict, set)):
        return "python"
    root = _root_module(value)
    if root in _BACKEND_BY_ROOT:
        return _BACKEND_BY_ROOT[root]
    # Python numbers (and subclasses) are plain python values unless a framework class.
    if isinstance(value, (int, float, complex)):
        return "python"
    if hasattr(value, "detach") and hasattr(value, "requires_grad"):
        return "torch"
    if hasattr(value, "numpy") and hasattr(value, "shape"):
        module = (getattr(type(value), "__module__", "") or "").lower()
        if "tensorflow" in module or "keras" in module:
            return "tensorflow"
    return "unknown"


def _framework(backend: str) -> Any:
    """The already-imported framework module, or None."""
    name = {"torch": "torch", "numpy": "numpy", "tensorflow": "tensorflow",
            "jax": "jax", "cupy": "cupy"}.get(backend)
    if not name:
        return None
    import sys

    return sys.modules.get(name)


def has_shape(value: Any) -> bool:
    if value is None or isinstance(value, (bool, str, bytes, bytearray, list, tuple, dict, set)):
        return False
    shape = getattr(value, "shape", None)
    return shape is not None


def shape_of(value: Any) -> Optional[Tuple[int, ...]]:
    """Shape as a tuple of ints. Metadata only: no data is read."""
    shape = getattr(value, "shape", None)
    if shape is None:
        return None
    try:
        if callable(shape):
            return None
        return tuple(int(dim) for dim in shape)
    except Exception:
        return None


def ndim_of(value: Any) -> Optional[int]:
    shape = shape_of(value)
    return None if shape is None else len(shape)


def numel_of(value: Any) -> Optional[int]:
    shape = shape_of(value)
    if shape is None:
        return 1 if isinstance(value, (int, float)) and not isinstance(value, bool) else None
    total = 1
    for dim in shape:
        total *= dim
    return total


def dtype_of(value: Any) -> Optional[str]:
    dtype = getattr(value, "dtype", None)
    if dtype is None:
        return None
    return str(dtype)


def device_of(value: Any) -> Optional[str]:
    device = getattr(value, "device", None)
    if device is not None:
        return str(device)
    # TensorFlow tensors carry placement in ``.device`` already stringified; cupy uses .device.id
    return None


def is_on_accelerator(value: Any) -> bool:
    """True when reading ``value`` would copy from a non-CPU device. Attributes only."""
    try:
        device = getattr(value, "device", None)
        if device is None:
            return False
        kind = getattr(device, "type", None)
        if isinstance(kind, str) and kind and kind.lower() not in ("cpu", ""):
            return True
        text = str(device).lower()
        if not text:
            return False
        if text.startswith("cpu"):
            return False
        if any(token in text for token in _ACCEL_TOKENS):
            return True
        if "/device:" in text and "/device:cpu:" not in text:
            return True
        device_id = getattr(device, "id", None)
        return device_id is not None and int(device_id) >= 0
    except Exception:
        return False


def scalar_value(value: Any, allow_accelerator: bool = False) -> Optional[float]:
    """The float a scalar-like value holds, or None when reading it is not cheap/safe.

    Whether it is *cheap* is the caller's decision: pass ``allow_accelerator=True``
    only when a device sync is acceptable (an explicit user probe, a 0-d loss).
    """
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (str, bytes, bytearray)):
        return None
    if isinstance(value, complex):
        return None
    if isinstance(value, int):
        try:
            return float(value)
        except OverflowError:
            return None
    if isinstance(value, float):
        return value
    shape = getattr(value, "shape", None)
    if shape is None:
        return None
    try:
        if callable(shape):
            return None
        dims = [int(d) for d in shape]
    except Exception:
        return None
    size = 1
    for dim in dims:
        size *= dim
    if size != 1:
        return None
    if not allow_accelerator and is_on_accelerator(value):
        return None
    item = getattr(value, "item", None)
    if callable(item):
        try:
            result = item()
        except Exception:
            return None
    else:
        numpy_attr = getattr(value, "numpy", None)
        if not callable(numpy_attr):
            return None
        try:
            result = numpy_attr().item()
        except Exception:
            return None
    if isinstance(result, bool) or isinstance(result, complex):
        return None
    try:
        return float(result)
    except (TypeError, ValueError, OverflowError):
        return None


def to_numpy(value: Any):
    """Convert ``value`` to a NumPy array. Only called when the caller needs the data."""
    backend = backend_of(value)
    if backend == "numpy":
        import numpy as np

        return np.asarray(value)
    if backend == "torch":
        tensor = value.detach() if callable(getattr(value, "detach", None)) else value
        cpu = tensor.cpu() if callable(getattr(tensor, "cpu", None)) else tensor
        return cpu.numpy()
    if backend == "tensorflow":
        numpy_attr = getattr(value, "numpy", None)
        if callable(numpy_attr):
            return numpy_attr()
        raise TypeError("tensor is not eager; its value cannot be read")
    if backend == "jax":
        import numpy as np

        return np.asarray(value)
    if backend == "cupy":
        return value.get()
    import numpy as np

    return np.asarray(value)


# ----------------------------------------------------------------------------- statistics


def _empty_stats(numel: int = 0) -> Dict[str, Any]:
    return {"numel": numel, "nan": 0, "inf": 0, "sampled": False, "finite": 0}


def _summarise_flat(flat: Any, xp: Any, numel: int, sampled: bool) -> Dict[str, Any]:
    """Summary of a 1-D, float64 (or float32) array-like ``flat`` from numpy or torch."""
    nan_count = int(xp.isnan(flat).sum().item())
    inf_count = int(xp.isinf(flat).sum().item())
    finite_mask = xp.isfinite(flat)
    finite = flat[finite_mask]
    n_finite = int(finite.numel()) if hasattr(finite, "numel") else int(finite.size)
    out: Dict[str, Any] = {"numel": numel, "sampled": sampled, "nan": nan_count, "inf": inf_count,
                           "finite": n_finite}
    if n_finite == 0:
        out.update(mean=0.0, std=0.0, min=0.0, max=0.0, abs_mean=0.0, l2=0.0, zero_frac=0.0)
        return out
    f64 = finite.double() if hasattr(finite, "double") else finite.astype("float64", copy=False)
    with _quiet_numeric():
        try:
            mean = f64.mean()
            centred = f64 - mean
            var = (centred * centred).mean()
            std = xp.sqrt(var)
            abs_mean = xp.abs(f64).mean()
            l2 = xp.sqrt((f64 * f64).sum())
            zero_frac = (f64 == 0).sum() / float(n_finite)
            out.update(
                mean=float(mean.item()),
                std=float(std.item()),
                min=float(f64.min().item()),
                max=float(f64.max().item()),
                abs_mean=float(abs_mean.item()),
                l2=float(l2.item()),
                zero_frac=float(zero_frac.item() if hasattr(zero_frac, "item") else zero_frac),
                nonzero_frac=float(1.0 - float(zero_frac.item() if hasattr(zero_frac, "item") else zero_frac)),
            )
        except Exception:
            # Overflowing tensors (weights late in a diverged run) should not print numpy warnings or crash stats.
            out.update(mean=0.0, std=float("inf"), min=float(f64.min().item()), max=float(f64.max().item()),
                       abs_mean=float("inf"), l2=float("inf"), zero_frac=0.0, nonzero_frac=1.0)
    return out


def _quiet_numeric():
    """Context manager that silences floating-point overflow warnings from numpy (torch ignores it)."""
    try:
        import numpy as _np

        return _np.errstate(all="ignore")
    except Exception:
        import contextlib

        return contextlib.nullcontext()


def _numpy_statistics(arr: Any) -> Dict[str, Any]:
    import numpy as np

    a = np.asarray(arr)
    if a.dtype == object:
        try:
            a = a.astype(np.float64)
        except Exception:
            return {}
    if np.iscomplexobj(a):
        a = np.abs(a)
    numel = int(a.size)
    if numel == 0:
        return _empty_stats(0)
    flat = a.reshape(-1)
    sampled = numel > MAX_STAT_ELEMENTS
    if sampled:
        flat = flat[:: max(1, -(-numel // MAX_STAT_ELEMENTS))]
    if flat.dtype.kind == "f":
        flat = flat.astype(np.float64, copy=False)
    else:
        flat = flat.astype(np.float64)
    return _summarise_flat(flat, np, numel, sampled)


def _torch_statistics(tensor: Any, torch: Any) -> Dict[str, Any]:
    x = tensor.detach() if callable(getattr(tensor, "detach", None)) else tensor
    try:
        if x.is_complex():
            x = x.abs()
    except Exception:
        pass
    numel = int(x.numel())
    if numel == 0:
        return _empty_stats(0)
    flat = x.reshape(-1)
    sampled = numel > MAX_STAT_ELEMENTS
    if sampled:
        flat = flat[:: max(1, -(-numel // MAX_STAT_ELEMENTS))]
    try:
        if not flat.is_floating_point():
            flat = flat.float()
    except Exception:
        flat = flat.to(torch.float32)
    return _summarise_flat(flat, torch, numel, sampled)


def statistics(value: Any) -> Dict[str, Any]:
    """Exact summary statistics for a tensor/array: mean, std, min, max, l2, zero_frac, nan, inf.

    Works for numpy and torch natively (no numpy needed for torch). Other backends
    are converted to NumPy when numpy is installed. Raises nothing: an unsupported
    value returns {}.
    """
    try:
        backend = backend_of(value)
        if backend == "numpy":
            return _numpy_statistics(value)
        if backend == "torch":
            torch = _framework("torch")
            if torch is not None:
                return _torch_statistics(value, torch)
        if backend in ("tensorflow", "jax", "cupy", "unknown", "python"):
            arr = to_numpy(value)
            return _numpy_statistics(arr)
    except Exception:
        return {}
    return {}


def metrics_from_stats(stats: Dict[str, Any], numel: Optional[int] = None) -> Dict[str, Any]:
    """Normalise a statistics dict to plain floats, dropping anything non-finite."""
    out: Dict[str, Any] = {}
    for key, value in (stats or {}).items():
        if isinstance(value, bool):
            out[key] = value
        elif isinstance(value, (int, float)):
            number = float(value)
            if math.isfinite(number):
                out[key] = number
        elif value is None:
            continue
        elif isinstance(value, str):
            out[key] = value
    return out


# ----------------------------------------------------------------------------- description


def describe(value: Any) -> Optional[Dict[str, Any]]:
    """Metadata for a tensor-like value. Reads attributes only; never touches data."""
    shape = shape_of(value)
    if shape is None:
        return None
    meta: Dict[str, Any] = {"shape": list(shape), "backend": backend_of(value)}
    dtype = dtype_of(value)
    if dtype:
        meta["dtype"] = dtype
    device = device_of(value)
    if device:
        meta["device"] = device
    requires_grad = getattr(value, "requires_grad", None)
    if isinstance(requires_grad, bool):
        meta["requires_grad"] = requires_grad
    total = 1
    for dim in shape:
        total *= dim
    meta["numel"] = total
    return meta


def is_tensor_like(value: Any) -> bool:
    """A shaped, non-scalar numeric container worth recording metadata for."""
    if not has_shape(value):
        return False
    shape = shape_of(value)
    if not shape:                       # 0-d: a scalar, handled by scalar_value
        return False
    return numel_of(value) not in (None, 0)


def available_backends() -> List[Dict[str, Any]]:
    """Installed backends, detected without importing them."""
    out: List[Dict[str, Any]] = [{"name": "python", "installed": True, "version": None}]
    for name, pip_name in (("numpy", "numpy"), ("torch", "torch"), ("tensorflow", "tensorflow"),
                           ("jax", "jax"), ("cupy", "cupy")):
        try:
            installed = importlib.util.find_spec(name) is not None
        except Exception:
            installed = False
        version = None
        if installed:
            try:
                from importlib import metadata as _md

                version = _md.version(pip_name)
            except Exception:
                version = None
        out.append({"name": name, "installed": installed, "version": version})
    return out
