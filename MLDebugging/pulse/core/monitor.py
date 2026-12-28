"""The half of Pulse that lives inside the training process.

Its whole job is to notice values and hand them to the stream. It does not decide
whether a run is healthy, it does not call a model, it does not print, it does not
draw, and it keeps no history. All of that is the analyser's job, outside the
training thread, where taking a second to think costs the run nothing.

Three rules keep overhead near zero:

1. Never read data to answer a question about its shape. Values are recognised
   from ``.shape`` / ``.dtype`` / ``.device`` attributes only. On a GPU tensor,
   ``.item()`` is a device sync, so sampling skips accelerator values unless the
   code opted in (``PULSE_GPU_READS=1``) or a host mirror exists (``loss_cpu``).
2. Sampling runs on a background thread that reads the training thread's frames
   from outside. The training loop is never instrumented and never calls back
   into Pulse. That is what keeps overhead to a fraction of a percent.
3. Hold no references. Names, shapes and floats only; the autograd graph is
   never pinned.

Optional deep instrumentation:

* Keras: ``Model.fit`` is patched lazily (when keras is already imported) so
  epoch metrics in the callback ``logs`` dict arrive as readings.
* PyTorch: leaf modules of a model found among locals get forward hooks
  (activation stats) and backward hooks (gradient stats), throttled to every
  ``every`` calls. Disable with ``PULSE_LAYER_HOOKS=0`` or ``layer_hooks=False``.

``auto_track()`` is the entry point. ``pulse run script.py`` calls it for you by
injecting one call into the parsed script in memory; nothing is written next to
the user's code.
"""
from __future__ import annotations

import atexit
import builtins
import inspect
import linecache
import math
import os
import re
import sys
import sysconfig
import threading
import time
import weakref
from typing import Any, Callable, Dict, List, Optional, Tuple

from . import stream
from .backend import (backend_of, describe, is_on_accelerator, is_tensor_like,
                      metrics_from_stats, scalar_value, statistics)
from .detect import records_every_tick
from .util import (VERSION, env_flag, env_float, load_config, new_session_id, ensure_dir,
                   atomic_write_json, read_json, redact_argv)

# A probe the brain starts by itself must be cheap: host-resident and no bigger than this.
AUTO_PROBE_MAX_ELEMENTS = 250_000
# Values worth a device sync to read, in elements.
_SMALL_ELEMENT_LIMIT = 4
_GPU_READS = env_flag("PULSE_GPU_READS", False)
_MIRROR_SUFFIXES = ("_cpu", "_host", "_np", "_numpy", "_cpu_copy", "_host_copy")
WHERE_SECONDS = 10.0
WHERE_LINES = 6
MIN_INTERVAL = 0.005
MAX_INTERVAL = 60.0
SNAPSHOT_SECONDS = 2.0

_BORING_NAMES = frozenset({
    "self", "cls", "_", "__", "__builtins__", "__name__", "__file__", "__doc__",
    "__package__", "__loader__", "__spec__", "__all__", "__version__", "__annotations__",
    "__cached__", "__qualname__", "__module__", "__class__", "__dict__",
})
# Loop counters and control integers are read for step inference, not logged as metrics.
_COUNTER_NAMES = frozenset({
    "i", "j", "k", "n", "m", "it", "idx", "index", "step", "global_step", "iteration",
    "iter", "epoch", "batch_idx", "batch", "num_batches", "total_steps", "n_steps", "seed",
})
_STEP_NAMES = ("global_step", "step", "iteration", "iter", "batch_idx", "i", "epoch")
_PACKAGE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__))) + os.sep


def _is_boring(name: str) -> bool:
    return (name in _BORING_NAMES or name.startswith("__") or name.startswith("_pulse")
            or name.startswith("PULSE_"))


def _is_constant_name(name: str) -> bool:
    """ALL_CAPS names such as LR, BATCH_SIZE or STEP_DELAY are configuration, not metrics."""
    letters = [ch for ch in name if ch.isalpha()]
    return len(letters) >= 2 and all(ch.isupper() for ch in letters)


# Arrays that hold data or labels rather than model state: not auto-probed.
_DATA_TOKENS = frozenset({
    "x", "y", "xtr", "ytr", "xte", "yte", "data", "dataset", "datasets", "loader", "loaders",
    "image", "images", "img", "imgs", "label", "labels", "target", "targets", "batch", "batches",
    "train", "training", "val", "valid", "validation", "test", "testing", "dev", "eval",
    "sample", "samples", "input", "inputs", "feature", "features", "frame", "frames",
})


def _is_data_like(name: str) -> bool:
    tokens = name.replace("_", " ").replace("-", " ").lower().split()
    return any(token in _DATA_TOKENS for token in tokens)


def _in_worker_process() -> bool:
    mp = sys.modules.get("multiprocessing")
    if mp is None:
        return False
    try:
        proc = mp.current_process()
        if getattr(proc, "_inheriting", False):
            return True
        name = getattr(proc, "name", "") or ""
        if name and name != "MainProcess":
            return True
    except Exception:
        pass
    return False


def _cpu_mirror(name: Optional[str], local_vars: Optional[Dict[str, Any]]) -> Any:
    if not name or not local_vars:
        return None
    base = name.rsplit(".", 1)[-1]
    for candidate in dict.fromkeys(b + suffix for b in (name, base) for suffix in _MIRROR_SUFFIXES):
        mirror = local_vars.get(candidate)
        if mirror is not None and not is_on_accelerator(mirror):
            return mirror
    return None


def _infer_step(local_vars: Dict[str, Any], fallback: int) -> int:
    for name in _STEP_NAMES:
        value = local_vars.get(name)
        if isinstance(value, int) and not isinstance(value, bool) and value >= 0:
            return value
    return fallback


# ----------------------------------------------------------------------------- crash formatting


def _is_user_frame(frame: Any) -> bool:
    filename = getattr(getattr(frame, "f_code", None), "co_filename", "") or ""
    if not filename or filename.startswith(_PACKAGE_DIR):
        return False
    return not _is_library_path(filename)


def _crash_info(exc_type: Any, exc: BaseException, tb: Any) -> Dict[str, Any]:
    import traceback

    frames = []
    node = tb
    while node is not None:
        frames.append(node)
        node = node.tb_next
    user = None
    for node in reversed(frames):
        if _is_user_frame(node.tb_frame):
            user = node
            break
    info: Dict[str, Any] = {"type": getattr(exc_type, "__name__", str(exc_type)),
                            "message": str(exc)[:600]}
    try:
        lines = traceback.format_exception(exc_type, exc, tb)
        info["traceback"] = "".join(lines[-16:])[-4000:]
    except Exception:
        info["traceback"] = ""
    if user is not None:
        info["file"] = user.tb_frame.f_code.co_filename
        info["line"] = user.tb_lineno
        info["function"] = user.tb_frame.f_code.co_name
        info["code"] = (linecache.getline(info["file"], user.tb_lineno) or "").strip()[:200]
        values: Dict[str, float] = {}
        try:
            for key, value in list(user.tb_frame.f_locals.items())[:200]:
                if _is_boring(key) or key in _COUNTER_NAMES or len(values) >= 8:
                    continue
                number = scalar_value(value, allow_accelerator=False)
                if number is not None and math.isfinite(number):
                    values[key] = number
        except Exception:
            pass
        info["values"] = values
    return info


# ----------------------------------------------------------------------------- monitor


class Monitor:
    """Collects values in the training process and appends them to the stream."""

    def __init__(self, *, script_path: Optional[str] = None, session_id: Optional[str] = None,
                 interval: Optional[float] = None, tensor_interval: Optional[float] = None,
                 layer_hooks: Optional[bool] = None, parent: Optional[str] = None) -> None:
        config = load_config()
        env_id = os.environ.get("PULSE_SESSION_ID", "").strip()
        self.session_id = session_id or env_id or new_session_id()
        self.script_path = os.path.abspath(script_path) if script_path else None
        self.directory = stream.run_dir_for(self.session_id)
        ensure_dir(self.directory)
        self.interval = float(interval if interval is not None else
                              env_float("PULSE_SAMPLE_INTERVAL", float(config.get("interval", 0.05))))
        self.interval = min(MAX_INTERVAL, max(MIN_INTERVAL, self.interval))
        self.tensor_interval = float(tensor_interval if tensor_interval is not None else
                                     config.get("tensor_interval", 2.0))
        self.layer_hooks = bool(config.get("layer_hooks", True) if layer_hooks is None else layer_hooks)
        if env_flag("PULSE_LAYER_HOOKS", True) is False:
            self.layer_hooks = False
        self.parent = parent or os.environ.get("PULSE_PARENT", "") or None
        self.writer = stream.StreamWriter(self.directory)
        self.started = time.time()
        self.step = 0
        self.closed = False
        self._closed_lock = threading.Lock()
        self._paused = False
        self._stop_requested = False
        self._last_values: Dict[str, float] = {}
        self._sources: Dict[str, Tuple[Any, int]] = {}
        self._known_tensors: Dict[str, Dict[str, Any]] = {}
        self._requested: set = set()
        self._pending_probe: List[str] = []
        self._auto_probe: set = set()
        self._tensor_last_stats = 0.0
        self._last_snapshot = 0.0
        self._last_control_poll = 0.0
        self._control_offset = 0
        self._samples = 0
        self._sample_seconds = 0.0
        self._where: Dict[Tuple[str, int, str], int] = {}
        self._where_samples = 0
        self._where_since = time.monotonic()
        self._sticky: Dict[str, Any] = {}
        self._model_checked = False
        self._keras_checked = False
        self._keras_hooked = False
        self._import_hook = None
        self._throttle: Dict[str, float] = {}
        self._step_base = float(self.interval)

        session = {
            "format": stream.FORMAT_VERSION, "session_id": self.session_id,
            "pulse_version": VERSION, "script": self.script_path, "pid": os.getpid(),
            "started": self.started, "interval": self.interval, "argv": redact_argv(sys.argv[1:]),
            "cwd": os.getcwd(), "parent": self.parent,
        }
        atomic_write_json(os.path.join(self.directory, "session.json"), session)
        self.writer.emit(stream.KIND_HELLO, {
            "session_id": self.session_id, "script": self.script_path, "pid": os.getpid(),
            "started": self.started, "version": VERSION,
        })
        self.snapshot_state()

    # ------------------------------------------------------------------ hot path

    def observe_locals(self, local_vars: Dict[str, Any], step: Optional[int] = None) -> None:
        """Sample the caller's variables. The sampler thread calls this."""
        if self.closed:
            return
        started = time.perf_counter()
        now = time.monotonic()
        if step is not None:
            self.step = int(step)
        else:
            self.step = _infer_step(local_vars, self.step + 1)
        scalars: Dict[str, Any] = {}
        repeats: List[str] = []
        tripwires: List[Tuple[str, float]] = []
        tensor_due = (now - self._tensor_last_stats) >= self.tensor_interval
        auto_probed = 0

        for name, value in list(local_vars.items()):
            if _is_boring(name):
                continue
            number = scalar_value(value, allow_accelerator=False)
            if number is not None:
                if name in _COUNTER_NAMES or _is_constant_name(name):
                    continue
                if isinstance(value, int) and len(name) == 1:
                    continue
                if self._is_repeat(name, value, number):
                    repeats.append(name)
                scalars[name] = number
                self._last_values[name] = number
                if not math.isfinite(number):
                    tripwires.append((name, number))
                continue
            if is_tensor_like(value):
                if _is_data_like(name):
                    continue
                meta = describe(value)
                if meta is not None:
                    known = self._known_tensors.get(name)
                    if known != meta:
                        self._known_tensors[name] = meta
                        self.writer.emit(stream.KIND_TENSOR, dict(meta, name=name, step=self.step))
                    if (tensor_due and auto_probed < 16 and not is_on_accelerator(value)
                            and 0 < (meta.get("numel") or 0) <= AUTO_PROBE_MAX_ELEMENTS):
                        auto_probed += 1
                        try:
                            stats = statistics(value)
                        except Exception:
                            stats = {}
                        if stats:
                            self.emit_tensor_stats(name, stats, meta, step=self.step)
                continue
            if not self._model_checked and self.layer_hooks:
                self._maybe_watch_model(value)

        if tensor_due:
            self._tensor_last_stats = now
        if scalars:
            frame: Dict[str, Any] = {"step": self.step, "values": scalars}
            if repeats:
                frame["repeats"] = repeats
            self.writer.emit(stream.KIND_SCALARS, frame)
        for name, number in tripwires:
            self.writer.emit(stream.KIND_EVENT, {
                "event": "nonfinite", "name": name,
                "value": "nan" if math.isnan(number) else ("inf" if number > 0 else "-inf"),
                "step": self.step, "urgent": True,
            })
        if self._pending_probe:
            self._answer_probes(local_vars)
        if now - self._last_control_poll >= 0.5:
            self._last_control_poll = now
            self._handle_control()
        if now - self._last_snapshot >= SNAPSHOT_SECONDS:
            self._last_snapshot = now
            self.snapshot_state()
        self._samples += 1
        self._sample_seconds += time.perf_counter() - started

    def observe_value(self, name: str, value: Any, step: Optional[int] = None) -> None:
        """Record one named value explicitly (``pulse.track`` and Keras callbacks)."""
        if self.closed:
            return
        if step is not None:
            self.step = int(step)
        number = scalar_value(value, allow_accelerator=True)
        if number is not None:
            self._last_values[name] = number
            self._sources.pop(name, None)
            self.writer.emit(stream.KIND_SCALARS, {"step": self.step, "values": {name: number}})
            if not math.isfinite(number):
                self.writer.emit(stream.KIND_EVENT, {
                    "event": "nonfinite", "name": name,
                    "value": "nan" if math.isnan(number) else "inf", "step": self.step, "urgent": True})
            return
        meta = describe(value)
        if meta is not None:
            known = self._known_tensors.get(name)
            if known != meta:
                self._known_tensors[name] = meta
                self.writer.emit(stream.KIND_TENSOR, dict(meta, name=name, step=self.step))
            if 0 < (meta.get("numel") or 0) <= AUTO_PROBE_MAX_ELEMENTS:
                try:
                    stats = statistics(value)
                except Exception:
                    stats = {}
                if stats:
                    self.emit_tensor_stats(name, stats, meta, step=self.step)

    def emit_tensor_stats(self, name: str, stats: Dict[str, Any],
                          meta: Optional[Dict[str, Any]] = None, step: Optional[int] = None) -> None:
        payload: Dict[str, Any] = {"name": name, "step": self.step if step is None else int(step),
                                   "stats": metrics_from_stats(stats)}
        if meta:
            for key in ("shape", "dtype", "device", "numel"):
                if meta.get(key) is not None:
                    payload[key] = meta[key]
        self.writer.emit(stream.KIND_TENSOR, payload)

    def event(self, name: str, **fields: Any) -> None:
        self.writer.emit(stream.KIND_EVENT, dict(fields, event=name, step=self.step))

    def throttled(self, key: str, seconds: float) -> bool:
        """True when ``seconds`` passed since the last call for ``key``."""
        now = time.monotonic()
        if now - self._throttle.get(key, 0.0) < seconds:
            return False
        self._throttle[key] = now
        return True

    # ------------------------------------------------------------------ repeats

    def _is_repeat(self, name: str, value: Any, number: float) -> bool:
        previous = self._sources.get(name)
        last = self._last_values.get(name)
        same = last is not None and (last == number or (last != last and number != number))
        if previous is not None and same:
            held, at_step = previous
            held_object = held() if isinstance(held, weakref.ref) else held
            if held_object is value and not (at_step != self.step and records_every_tick(name)):
                return True
        self._remember_source(name, value)
        return False

    def _remember_source(self, name: str, value: Any) -> None:
        try:
            held: Any = weakref.ref(value)
        except TypeError:
            held = value if isinstance(value, (int, float)) or getattr(value, "shape", None) == () else None
        self._sources[name] = (held, self.step)

    # ------------------------------------------------------------------ probes & control

    def _answer_probes(self, local_vars: Dict[str, Any]) -> None:
        names, self._pending_probe = list(dict.fromkeys(self._pending_probe)), []
        auto, self._auto_probe = set(self._auto_probe), set()
        for name in names:
            value = local_vars.get(name)
            if value is None:
                self.writer.emit(stream.KIND_EVENT, {"event": "probe_missing", "name": name})
                continue
            auto_probe = name in auto
            read_value = value
            if auto_probe and is_on_accelerator(value):
                read_value = _cpu_mirror(name, local_vars)
            meta = describe(read_value) if read_value is not None else None
            if meta is None or (auto_probe and (meta.get("numel") or 0) > AUTO_PROBE_MAX_ELEMENTS):
                self.writer.emit(stream.KIND_EVENT, {"event": "probe_skipped", "name": name})
                continue
            try:
                stats = statistics(read_value)
            except Exception as exc:
                self.writer.emit(stream.KIND_EVENT, {"event": "probe_failed", "name": name,
                                                     "error": f"{type(exc).__name__}: {exc}"})
                continue
            self.emit_tensor_stats(name, stats, describe(value), step=self.step)

    def _handle_control(self) -> None:
        path = os.path.join(self.directory, "control.jsonl")
        try:
            with open(path, "rb") as handle:
                handle.seek(self._control_offset)
                data = handle.read()
        except OSError:
            return
        if not data:
            return
        self._control_offset += len(data)
        for raw in data.split(b"\n"):
            raw = raw.strip()
            if not raw:
                continue
            import json

            try:
                message = json.loads(raw.decode("utf-8", "replace"))
            except ValueError:
                continue
            if not isinstance(message, dict):
                continue
            try:
                self._handle_message(message)
            except Exception as exc:
                self.event("control_failed", action=str(message.get("action")),
                           error=f"{type(exc).__name__}: {exc}")

    def _handle_message(self, message: Dict[str, Any]) -> None:
        action = message.get("action")
        if action == stream.CONTROL_PAUSE:
            self._paused = True
            self.event("paused")
            self.snapshot_state()
        elif action == stream.CONTROL_RESUME:
            self._paused = False
            self._where, self._where_samples, self._where_since = {}, 0, time.monotonic()
            self.event("resumed")
            self.snapshot_state()
        elif action == stream.CONTROL_SET_INTERVAL:
            try:
                wanted = float(message.get("interval"))
            except (TypeError, ValueError):
                return
            if not math.isfinite(wanted):
                return
            self.interval = min(MAX_INTERVAL, max(MIN_INTERVAL, wanted))
            self.event("interval_changed", interval=self.interval)
        elif action == stream.CONTROL_PROBE:
            names = [str(n) for n in (message.get("names") or [])]
            if isinstance(message.get("names"), str):
                names = [message["names"]]
            self._pending_probe.extend(names)
            if message.get("auto"):
                self._auto_probe.update(names)
            else:
                self._auto_probe.difference_update(names)
        elif action == stream.CONTROL_TRACK:
            names = message.get("names") or []
            if isinstance(names, str):
                names = [names]
            self._requested.update(str(n) for n in names)
        elif action == stream.CONTROL_UNTRACK:
            names = message.get("names") or []
            if isinstance(names, str):
                names = [names]
            for name in names:
                self._requested.discard(str(name))
        elif action == stream.CONTROL_STOP:
            self._stop_requested = True
            self.event("stop_requested")
            self.snapshot_state({"stop_requested": True})
            try:
                self._interrupt_training()
            except Exception as exc:
                self.event("stop_failed", error=f"{type(exc).__name__}: {exc}")

    def _interrupt_training(self) -> None:
        import _thread

        target = getattr(self, "_training_thread", None) or threading.main_thread().ident
        main = threading.main_thread().ident
        if target == main:
            import signal as _signal

            if callable(_signal.getsignal(_signal.SIGINT)):
                _thread.interrupt_main()
                return
        import ctypes

        hit = ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(target),
                                                          ctypes.py_object(KeyboardInterrupt))
        if hit > 1:
            ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(target), None)
        if hit != 1:
            raise RuntimeError(f"training thread {target} is gone")

    @property
    def paused(self) -> bool:
        return self._paused

    @property
    def stop_requested(self) -> bool:
        return self._stop_requested

    # ------------------------------------------------------------------ location profile

    def note_where(self, filename: str, lineno: int, inside: str = "") -> None:
        if self._paused:
            return
        key = (filename, lineno, inside)
        self._where[key] = self._where.get(key, 0) + 1
        self._where_samples += 1
        now = time.monotonic()
        if now - self._where_since >= WHERE_SECONDS:
            self._send_where(now)

    def _send_where(self, now: float) -> None:
        if not self._where_samples:
            return
        top = sorted(self._where.items(), key=lambda item: -item[1])[:WHERE_LINES]
        lines = []
        for (filename, lineno, inside), count in top:
            lines.append({
                "file": filename, "line": lineno,
                "code": (linecache.getline(filename, lineno) or "").strip()[:160],
                "count": count, "share": round(count / float(self._where_samples), 3),
                "inside": inside,
            })
        self.writer.emit(stream.KIND_EVENT, {
            "event": "where", "step": self.step, "samples": self._where_samples,
            "seconds": round(now - self._where_since, 1), "lines": lines,
        })
        self._where, self._where_samples, self._where_since = {}, 0, now

    # ------------------------------------------------------------------ model hooks

    def _maybe_watch_model(self, value: Any) -> None:
        if not hasattr(value, "named_modules") or not hasattr(value, "parameters"):
            return
        # A model is usually a subclass written in the user's own file, so its class module is
        # not ``torch.nn``: test it against torch.nn.Module when torch is already imported.
        torch = sys.modules.get("torch")
        module_type = getattr(getattr(torch, "nn", None), "Module", None)
        is_module = False
        if isinstance(module_type, type):
            try:
                is_module = isinstance(value, module_type)
            except Exception:
                is_module = False
        if not is_module and backend_of(value) != "torch":
            return
        self._model_checked = True
        try:
            count = watch_model(value, self)
        except Exception:
            count = 0
        if count:
            self.event("watch_model", layers=count)

    def _maybe_patch_keras(self) -> None:
        if self._keras_hooked or not self.keras_hooks:
            return
        try:
            if _ensure_keras_patch(self):
                self._keras_hooked = True
        except Exception:
            pass

    # ------------------------------------------------------------------ cost & state

    def cost(self) -> Dict[str, Any]:
        elapsed = max(1e-9, time.time() - self.started)
        return {
            "samples": self._samples,
            "seconds_sampling": round(self._sample_seconds, 4),
            "percent_of_run": round(100.0 * self._sample_seconds / elapsed, 3),
            "per_sample_ms": round(1000.0 * self._sample_seconds / max(1, self._samples), 4),
            "interval": self.interval,
        }

    def snapshot_state(self, extra: Optional[Dict[str, Any]] = None) -> None:
        self._sticky.update(extra or {})
        state = {
            "session_id": self.session_id, "script": self.script_path, "step": self.step,
            "updated": time.time(), "scalars": dict(self._last_values),
            "tensors": list(self._known_tensors), "cost": self.cost(),
            "interval": self.interval, "paused": self._paused, **self._sticky,
        }
        try:
            atomic_write_json(os.path.join(self.directory, "state.json"), state)
        except OSError:
            pass

    def close(self, extra: Optional[Dict[str, Any]] = None) -> None:
        with self._closed_lock:
            if self.closed:
                return
            self.closed = True
        try:
            self._send_where(time.monotonic())
        except Exception:
            pass
        self._sticky.update(extra or {})
        cost = self.cost()
        try:
            self.writer.emit(stream.KIND_EVENT, {"event": "finished", "step": self.step, "cost": cost})
            self.writer.emit(stream.KIND_BYE, {"cost": cost})
            self.snapshot_state({"finished": True, "cost": cost})
        finally:
            try:
                self.writer.close()
            except Exception:
                pass
        _uninstall_import_hook(self)
        _restore_excepthook()


# ----------------------------------------------------------------------------- framework hooks


def _torch_stats_fast(tensor: Any, torch: Any) -> Dict[str, Any]:
    try:
        t = tensor.detach() if callable(getattr(tensor, "detach", None)) else tensor
        if t.is_complex():
            t = t.abs()
        numel = int(t.numel())
        if numel == 0:
            return {"numel": 0, "nan": 0, "inf": 0}
        flat = t.reshape(-1)
        sampled = False
        cap = 1_000_000
        if numel > cap:
            flat = flat[:: max(1, -(-numel // cap))]
            sampled = True
        if not flat.is_floating_point():
            flat = flat.float()
        f64 = flat.double()
        nan = int(torch.isnan(f64).sum().item())
        inf = int(torch.isinf(f64).sum().item())
        finite = f64[torch.isfinite(f64)]
        n_fin = int(finite.numel())
        stats: Dict[str, Any] = {"numel": numel, "nan": nan, "inf": inf, "sampled": sampled}
        if n_fin:
            zero_frac = float((finite == 0).sum().item()) / n_fin
            stats.update(mean=float(finite.mean().item()), std=float(finite.std(unbiased=False).item()),
                         min=float(finite.min().item()), max=float(finite.max().item()),
                         abs_mean=float(finite.abs().mean().item()),
                         l2=float(finite.norm().item()), zero_frac=zero_frac)
        return stats
    except Exception:
        return {}


def watch_model(model: Any, monitor: Optional[Monitor] = None, every: int = 25) -> int:
    """Attach activation and gradient statistics hooks to a torch model's leaf layers.

    Returns the number of hooked layers. Safe to call on a non-torch model (returns 0).
    Callback cost is paid every ``every`` forward calls, not every step.
    """
    monitor = monitor or current_monitor()
    torch = sys.modules.get("torch")
    if monitor is None or torch is None or not hasattr(model, "named_modules"):
        return 0
    try:
        layers = [(name, module) for name, module in model.named_modules()
                  if name and not any(True for _ in module.children())]
    except Exception:
        return 0
    if not layers:
        return 0
    if len(layers) > 48:
        step = len(layers) / 48.0
        layers = [layers[int(i * step)] for i in range(48)]
    counter = {"n": 0}
    every = max(1, int(every))

    def make_forward(layer_name: str):
        def hook(module: Any, inputs: Any, output: Any) -> None:
            counter["n"] += 1
            if counter["n"] % every:
                return
            try:
                tensors = []
                if isinstance(output, torch.Tensor):
                    tensors = [output]
                elif isinstance(output, (tuple, list)):
                    tensors = [t for t in output if isinstance(t, torch.Tensor)]
                if not tensors:
                    return
                tensor = tensors[0].detach()
                stats = _torch_stats_fast(tensor, torch)
                if stats:
                    monitor.emit_tensor_stats(f"layers.{layer_name}.act", stats, describe(tensor))
            except Exception:
                pass
        return hook

    def make_backward(layer_name: str):
        def hook(module: Any, grad_input: Any, grad_output: Any) -> None:
            if counter["n"] % every:
                return
            try:
                grads = [g for g in (grad_output or ()) if isinstance(g, torch.Tensor)]
                if not grads:
                    return
                grad = grads[0].detach()
                stats = _torch_stats_fast(grad, torch)
                if stats:
                    monitor.emit_tensor_stats(f"layers.{layer_name}.grad", stats, describe(grad))
            except Exception:
                pass
        return hook

    count = 0
    for layer_name, module in layers:
        try:
            module.register_forward_hook(make_forward(layer_name))
            if hasattr(module, "register_full_backward_hook"):
                module.register_full_backward_hook(make_backward(layer_name))
            count += 1
        except Exception:
            continue
    return count


# ----------------------------------------------------------------------------- Keras patch


def _ensure_keras_patch(monitor: Monitor) -> bool:
    """Patch ``Model.fit`` of any keras already imported so epoch logs stream to Pulse."""
    if not getattr(monitor, "keras_hooks", True):
        return False
    patched_any = False
    seen_classes = set()
    for modname in ("keras", "tf_keras", "tensorflow.keras", "keras.src.models.model"):
        module = sys.modules.get(modname)
        if module is None:
            continue
        classes = []
        cls = getattr(module, "Model", None)
        if isinstance(cls, type):
            classes.append(cls)
        models_attr = getattr(module, "models", None)
        cls = getattr(models_attr, "Model", None) if models_attr is not None else None
        if isinstance(cls, type):
            classes.append(cls)
        callbacks_attr = getattr(module, "callbacks", None)
        base = getattr(callbacks_attr, "Callback", None) if callbacks_attr is not None else None
        if not isinstance(base, type):
            for cb_name in ("keras.callbacks", "tf_keras.callbacks", "keras.src.callbacks"):
                cb_mod = sys.modules.get(cb_name)
                base = getattr(cb_mod, "Callback", None) if cb_mod is not None else None
                if isinstance(base, type):
                    break
        if not isinstance(base, type):
            continue
        for klass in classes:
            if klass in seen_classes:
                continue
            seen_classes.add(klass)
            original = getattr(klass, "fit", None)
            if not callable(original) or getattr(original, "_pulse_patched", False):
                patched_any = True
                continue
            if _patch_fit(klass, original, monitor, base):
                patched_any = True
    return patched_any


def _patch_fit(klass: type, original: Any, monitor: Monitor, base: type) -> bool:
    try:
        signature = inspect.signature(original)
    except (TypeError, ValueError):
        signature = None

    class PulseKerasCallback(base):  # type: ignore[valid-type, misc]
        def on_epoch_end(self, epoch: int, logs: Optional[Dict[str, Any]] = None) -> None:
            for key, value in (logs or {}).items():
                if key in ("size", "num_steps"):
                    continue
                try:
                    monitor.observe_value("keras." + str(key) if str(key) != "loss" else "loss",
                                          value, step=int(epoch) + 1)
                except Exception:
                    pass

        def on_batch_end(self, batch: int, logs: Optional[Dict[str, Any]] = None) -> None:
            if not monitor.throttled("keras_batch", 0.2):
                return
            for key in ("loss",):
                value = (logs or {}).get(key)
                if value is not None:
                    try:
                        monitor.observe_value("batch_loss", value, step=int(batch) + 1)
                    except Exception:
                        pass

    def fit(self, *args, **kwargs):  # type: ignore[no-untyped-def]
        if monitor.closed:
            return original(self, *args, **kwargs)
        try:
            callback = PulseKerasCallback()
        except Exception:
            return original(self, *args, **kwargs)
        if signature is not None:
            try:
                bound = signature.bind(self, *args, **kwargs)
                bound.apply_defaults()
                callbacks = list(bound.arguments.get("callbacks") or [])
                callbacks.append(callback)
                bound.arguments["callbacks"] = callbacks
                return original(*bound.args, **bound.kwargs)
            except Exception:
                pass
        try:
            callbacks = list(kwargs.get("callbacks") or [])
            callbacks.append(callback)
            kwargs["callbacks"] = callbacks
            return original(self, *args, **kwargs)
        except Exception:
            return original(self, *args, **kwargs)

    fit.__name__ = "fit"
    fit.__doc__ = getattr(original, "__doc__", None)
    fit._pulse_patched = True  # type: ignore[attr-defined]
    try:
        setattr(klass, "fit", fit)
        return True
    except Exception:
        return False


# ----------------------------------------------------------------------------- import hook & excepthook


def _install_import_hook(monitor: Monitor) -> None:
    if getattr(builtins, "_pulse_import_hook", False):
        return
    original = builtins.__import__

    def hooked(name, globals=None, locals=None, fromlist=(), level=0):  # type: ignore[no-untyped-def]
        module = original(name, globals, locals, fromlist, level)
        if name and (name.startswith("keras") or name.startswith("tensorflow")
                     or name.startswith("tf_keras")):
            try:
                if not monitor.closed:
                    monitor._maybe_patch_keras()
            except Exception:
                pass
        return module

    hooked._pulse_original = original  # type: ignore[attr-defined]
    builtins._pulse_import_hook = True  # type: ignore[attr-defined]
    builtins.__import__ = hooked
    monitor._import_hook = hooked


def _uninstall_import_hook(monitor: Monitor) -> None:
    hook = monitor._import_hook
    if hook is not None and builtins.__import__ is hook:
        builtins.__import__ = hook._pulse_original
        builtins._pulse_import_hook = False  # type: ignore[attr-defined]
    monitor._import_hook = None


_PREV_EXCEPTHOOK: Optional[Callable[..., Any]] = None
_HOOK_MONITOR: Optional[Monitor] = None


def _install_excepthook(monitor: Monitor) -> None:
    global _PREV_EXCEPTHOOK, _HOOK_MONITOR
    if _PREV_EXCEPTHOOK is not None:
        return
    previous = sys.excepthook
    _PREV_EXCEPTHOOK = previous
    _HOOK_MONITOR = monitor

    def hook(exc_type, exc, tb):  # type: ignore[no-untyped-def]
        try:
            if not issubclass(exc_type, (KeyboardInterrupt, SystemExit)):
                info = _crash_info(exc_type, exc, tb)
                monitor.event("crash", **info)
                monitor.snapshot_state({"crashed": True})
        except Exception:
            pass
        previous(exc_type, exc, tb)

    sys.excepthook = hook


def _restore_excepthook() -> None:
    global _PREV_EXCEPTHOOK
    if _PREV_EXCEPTHOOK is not None and getattr(sys.excepthook, "__name__", "") == "hook":
        sys.excepthook = _PREV_EXCEPTHOOK
    _PREV_EXCEPTHOOK = None


# ----------------------------------------------------------------------------- sampler thread

_PACKAGE_PATH_NORM = os.path.normcase(_PACKAGE_DIR)
_SKIP_MARKERS = ("<frozen", "<string>", "<stdin>")
_LIB_DIRS = frozenset({"site-packages", "dist-packages"})
_PY_LIB_RE = re.compile(r"python\d+(\.\d+)*[a-z]?$")


def _stdlib_dirs() -> Tuple[str, ...]:
    dirs = set()
    try:
        paths = sysconfig.get_paths()
        for key in ("stdlib", "platstdlib"):
            if paths.get(key):
                dirs.add(os.path.normcase(os.path.abspath(paths[key])).rstrip("\\/") + os.sep)
    except Exception:
        pass
    return tuple(sorted(dirs))


_STDLIB_DIRS = _stdlib_dirs()


def _is_library_path(filename: str) -> bool:
    if not filename:
        return True
    if filename.startswith(_PACKAGE_PATH_NORM) or filename.startswith(_PACKAGE_DIR):
        return True
    if any(marker in filename for marker in _SKIP_MARKERS):
        return True
    normalised = os.path.normcase(filename)
    if _STDLIB_DIRS and normalised.startswith(_STDLIB_DIRS):
        return True
    parts = [p.lower() for p in filename.replace("\\", "/").split("/")][:-1]
    if _LIB_DIRS.intersection(parts):
        return True
    for parent, part in zip(parts, parts[1:]):
        if parent in ("lib", "lib64") and _PY_LIB_RE.match(part):
            return True
        if part == "lib" and parent.startswith("python"):
            return True
    return False


def _is_user_frame(frame: Any) -> bool:
    filename = getattr(getattr(frame, "f_code", None), "co_filename", "") or ""
    if filename.startswith(_PACKAGE_DIR):
        return False
    return not _is_library_path(filename)


_SNAPSHOT_CACHED_ON_FRAME = sys.version_info < (3, 13)
_CO_OPTIMIZED = 0x0001
_SNAPSHOT_OWN_REFS = 4


def _drop_snapshot(frame: Any, snapshot: Any) -> None:
    """Empty the locals dict Python < 3.13 caches on a frame when f_locals is read."""
    if not _SNAPSHOT_CACHED_ON_FRAME or type(snapshot) is not dict:
        return
    try:
        if not frame.f_code.co_flags & _CO_OPTIMIZED or frame.f_trace is not None:
            return
        if sys.getrefcount(snapshot) > _SNAPSHOT_OWN_REFS:
            return
        snapshot.clear()
    except Exception:
        pass


class _Sampler(threading.Thread):
    """Samples the training thread's frames from outside it."""

    def __init__(self, monitor: Monitor, thread_id: int, depth: int = 3) -> None:
        super().__init__(name="pulse-sampler", daemon=True)
        self.monitor = monitor
        self.thread_id = thread_id
        self.depth = max(1, int(depth))
        # Not named ``_stop``: threading.Thread uses that name internally and join() would crash.
        self._stop_event = threading.Event()
        self._wake = threading.Event()

    def wake(self) -> None:
        self._wake.set()

    def stop(self) -> None:
        self._stop_event.set()
        self._wake.set()

    def run(self) -> None:
        while not self._stop_event.is_set():
            started = time.perf_counter()
            try:
                self._sample()
            except Exception as exc:
                try:
                    self.monitor.event("sampler_error", error=f"{type(exc).__name__}: {exc}")
                except Exception:
                    pass
            # Sampling work is accounted in observe_locals; nothing else here is visible to training.
            _ = time.perf_counter() - started
            interval = self.monitor.interval
            self._wake.wait(min(MAX_INTERVAL, max(MIN_INTERVAL, interval)))
            self._wake.clear()

    def _sample(self) -> None:
        monitor = self.monitor
        if monitor.closed:
            return
        if not monitor._keras_checked:
            if any(name in sys.modules for name in ("keras", "tf_keras", "tensorflow.keras")):
                monitor._keras_checked = True
                monitor._maybe_patch_keras()
        frame = sys._current_frames().get(self.thread_id)
        if frame is None:
            return
        # Where the training thread is: innermost user line and the library call around it.
        top = frame
        inside = ""
        walker = frame
        while walker is not None and not _is_user_frame(walker):
            walker = walker.f_back
        if walker is not None:
            user = walker
            if top is not user:
                code = top.f_code
                inside = f"{os.path.basename(code.co_filename)}:{code.co_name}"
            try:
                monitor.note_where(user.f_code.co_filename, user.f_lineno, inside)
            except Exception:
                pass
        # Control messages are read here, before the paused check: observe_locals() does not run
        # while sampling is paused, so resume and stop would otherwise never be seen.
        now = time.time()
        if now - monitor._last_control_poll >= 0.5:
            monitor._last_control_poll = now
            try:
                monitor._handle_control()
            except Exception:
                pass
        if monitor.paused:
            return
        chain = []
        walker = frame
        while walker is not None and len(chain) < self.depth:
            if _is_user_frame(walker):
                chain.append(walker)
            walker = walker.f_back
        merged: Dict[str, Any] = {}
        for candidate in reversed(chain):
            try:
                snapshot = candidate.f_locals
            except Exception:
                continue
            merged.update(snapshot)
            _drop_snapshot(candidate, snapshot)
        if merged:
            monitor.observe_locals(merged)


# ----------------------------------------------------------------------------- public API

_ACTIVE: Optional[Monitor] = None
_SAMPLER: Optional[_Sampler] = None
_START_LOCK = threading.RLock()


def current_monitor() -> Optional[Monitor]:
    monitor = _ACTIVE
    return monitor if monitor is not None and not monitor.closed else None


def _find_caller(frame: Any = None) -> Any:
    frame = frame or sys._getframe(1)
    while frame is not None:
        filename = frame.f_code.co_filename or ""
        try:
            absolute = os.path.abspath(filename)
        except Exception:
            absolute = filename
        if not absolute.startswith(_PACKAGE_DIR) and not filename.startswith("<"):
            return frame
        frame = frame.f_back
    return None


def auto_track(*args: Any, **kwargs: Any) -> Optional[Monitor]:
    """Start Pulse for this process.

    Call it at the top of a training script (or let ``pulse run script.py`` inject
    the call). Arguments: ``interval`` (sample period in seconds), ``depth``
    (how many user stack frames to scan for values), ``layer_hooks`` (torch hooks),
    ``script_path``, ``session_id``. Keyword only is recommended; one positional
    argument is accepted. If that argument is the training function and
    ``PULSE_DRY_RUN=1`` is set, it is called once first to discover and report the
    shapes of the arrays/tensors it makes (see ``pulse.core.shapes.dry_run``).
    Without that env var the function is ignored, as before (no surprise second call).
    """
    global _ACTIVE, _SAMPLER
    if _in_worker_process():
        return None
    with _START_LOCK:
        if _ACTIVE is not None and not _ACTIVE.closed:
            return _ACTIVE
        caller = kwargs.pop("_caller_frame", None)
        train_fn: Optional[Callable[[], Any]] = None
        if args and caller is None:
            if hasattr(args[0], "f_code"):
                caller = args[0]
            elif callable(args[0]):
                train_fn = args[0]
        if train_fn is None and callable(kwargs.get("train_fn")):
            train_fn = kwargs.get("train_fn")
        kwargs.pop("train_fn", None)
        kwargs.pop("mode", None)
        kwargs.pop("throttle_interval", None)
        kwargs.pop("code_text", None)
        kwargs.pop("project_root", None)
        frame = caller if caller is not None else _find_caller(sys._getframe(1))
        script_path = kwargs.pop("script_path", None)
        if script_path is None and frame is not None:
            filename = frame.f_code.co_filename or ""
            if filename and not filename.startswith("<"):
                script_path = filename
        depth = kwargs.pop("depth", 3)
        dry_report: Optional[Dict[str, Any]] = None
        if train_fn is not None and env_flag("PULSE_DRY_RUN", False):
            from . import shapes as _shapes

            try:
                dry_report = _shapes.dry_run(train_fn)
                print(_shapes.render_dry_run(dry_report), flush=True)
            except Exception as exc:                # a shape pass must never stop the run starting
                dry_report = {"ok": False, "error": {"type": type(exc).__name__, "message": str(exc)},
                              "shapes": {}, "expectations": [], "files": [], "observations": 0}
        monitor = Monitor(script_path=script_path, **kwargs)
        monitor.dry_run = dry_report
        monitor.keras_hooks = True
        monitor._training_thread = threading.get_ident()
        sampler = _Sampler(monitor, threading.get_ident(), depth=int(depth or 3))
        _ACTIVE, _SAMPLER = monitor, sampler
        sampler.start()
        _install_excepthook(monitor)
        _install_import_hook(monitor)
        atexit.register(_atexit_close)
        return monitor


def _atexit_close() -> None:
    monitor = _ACTIVE
    if monitor is not None and not monitor.closed:
        shutdown()


def shutdown(extra: Optional[Dict[str, Any]] = None) -> None:
    """Stop Pulse in this process. A later auto_track() starts a new session."""
    global _ACTIVE, _SAMPLER
    with _START_LOCK:
        monitor, sampler = _ACTIVE, _SAMPLER
        _ACTIVE, _SAMPLER = None, None
    if sampler is not None:
        sampler.stop()
        try:
            sampler.join(timeout=1.0)
        except Exception:
            pass
    if monitor is not None and not monitor.closed:
        try:
            monitor.close(extra)
        except Exception:
            pass


def track(name: str, value: Any, step: Optional[int] = None) -> None:
    """Record one named value explicitly: ``pulse.track("grad_norm", gnorm)``."""
    monitor = current_monitor()
    if monitor is not None:
        try:
            monitor.observe_value(name, value, step=step)
        except Exception:
            pass


def check_shape(value: Any, expected: Any = None, name: Optional[str] = None, *,
                raise_on_mismatch: bool = False) -> "ShapeReport":
    from .shapes import check_shape as _check

    return _check(value, expected, name, raise_on_mismatch=raise_on_mismatch)


def check_shapes(checks: Dict[str, Tuple[Any, Any]], *, raise_on_mismatch: bool = False) -> List["ShapeReport"]:
    from .shapes import check_shapes as _check

    return _check(checks, raise_on_mismatch=raise_on_mismatch)
