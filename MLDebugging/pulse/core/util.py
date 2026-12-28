"""Shared helpers: paths, config, atomic file writes, terminal colours, formatting."""
from __future__ import annotations

import datetime as _dt
import json
import os
import re
import sys
import tempfile
import time
from typing import Any, Dict, List, Optional

VERSION = "3.0.0"
PRODUCT = "Pulse"

# ----------------------------------------------------------------------------- paths


def pulse_home() -> str:
    """Where Pulse keeps runs, settings and backups. ``PULSE_HOME`` overrides ~/.pulse."""
    base = os.environ.get("PULSE_HOME", "").strip()
    if not base:
        base = os.path.join(os.path.expanduser("~"), ".pulse")
    return os.path.abspath(os.path.expanduser(base))


def runs_dir() -> str:
    return os.path.join(pulse_home(), "runs")


def config_path() -> str:
    return os.path.join(pulse_home(), "config.json")


def backups_dir() -> str:
    return os.path.join(pulse_home(), "backups")


def demos_dir() -> str:
    return os.path.join(pulse_home(), "demos")


def ensure_dir(path: str) -> str:
    try:
        os.makedirs(path, exist_ok=True)
    except OSError:
        pass
    return path


def new_session_id() -> str:
    import uuid

    return time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]


_SAFE_RE = re.compile(r"[^A-Za-z0-9_.-]+")


def safe_name(name: str, limit: int = 60) -> str:
    cleaned = _SAFE_RE.sub("_", (name or "run").strip()).strip("._") or "run"
    return cleaned[:limit]


# ----------------------------------------------------------------------------- json io


def atomic_write_text(path: str, text: str, private: bool = False) -> None:
    directory = os.path.dirname(os.path.abspath(path)) or "."
    ensure_dir(directory)
    fd, tmp = tempfile.mkstemp(dir=directory, prefix=".tmp-", suffix=".part")
    try:
        if private:
            try:
                os.chmod(tmp, 0o600)
            except OSError:
                pass
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(text)
            handle.flush()
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def atomic_write_json(path: str, payload: Any, private: bool = False) -> None:
    atomic_write_text(path, json.dumps(payload, ensure_ascii=False, default=str), private=private)


def read_json(path: str, default: Any = None) -> Any:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return default


# ----------------------------------------------------------------------------- config

DEFAULTS: Dict[str, Any] = {
    "sensitivity": 0.3,
    "interval": 0.05,
    "tensor_interval": 2.0,
    "layer_hooks": True,
    "ai": {"base_url": "", "model": "", "api_key": ""},
}


def load_config() -> Dict[str, Any]:
    data = read_json(config_path(), {})
    if not isinstance(data, dict):
        data = {}
    merged = dict(DEFAULTS)
    merged.update({k: v for k, v in data.items() if v is not None})
    ai = dict(DEFAULTS["ai"])
    if isinstance(data.get("ai"), dict):
        ai.update({k: v for k, v in data["ai"].items() if v is not None})
    merged["ai"] = ai
    return merged


def save_config(config: Dict[str, Any]) -> None:
    atomic_write_json(config_path(), config, private=True)
    try:
        os.chmod(config_path(), 0o600)
    except OSError:
        pass


def env_float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    return value if value == value else default


def env_flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    return raw in ("1", "true", "yes", "on")


def resolve_sensitivity(value: Any = None) -> float:
    from .detect import parse_sensitivity

    if value is not None:
        return parse_sensitivity(value)
    return parse_sensitivity(load_config().get("sensitivity", 0.3))


# ----------------------------------------------------------------------------- colours

_CODES = {
    "bold": "1", "dim": "2", "italic": "3", "underline": "4",
    "red": "31", "green": "32", "yellow": "33", "blue": "34", "magenta": "35",
    "cyan": "36", "white": "37", "grey": "90", "bright_red": "91",
    "bright_green": "92", "bright_yellow": "93", "bright_blue": "94",
    "bright_cyan": "96", "orange": "38;5;209",
}

_COLOR_ENABLED: Optional[bool] = None


def color_enabled(stream=None) -> bool:
    global _COLOR_ENABLED
    if os.environ.get("NO_COLOR"):
        return False
    if os.environ.get("FORCE_COLOR"):
        return True
    if _COLOR_ENABLED is not None:
        return _COLOR_ENABLED
    target = stream if stream is not None else sys.stdout
    try:
        _COLOR_ENABLED = bool(target.isatty())
    except Exception:
        _COLOR_ENABLED = False
    return _COLOR_ENABLED


def paint(text: str, *styles: str, enabled: Optional[bool] = None) -> str:
    use = color_enabled() if enabled is None else enabled
    if not use or not styles:
        return text
    codes = [_CODES[s] for s in styles if s in _CODES]
    if not codes:
        return text
    return "\x1b[" + ";".join(codes) + "m" + text + "\x1b[0m"


SEVERITY_STYLE = {
    "critical": ("bright_red",),
    "warning": ("yellow",),
    "info": ("cyan",),
    "ok": ("green",),
}


def style_severity(severity: str, text: Optional[str] = None, enabled: Optional[bool] = None) -> str:
    label = text if text is not None else severity.upper()
    return paint(label, *SEVERITY_STYLE.get(severity, ("white",)), enabled=enabled)


# ----------------------------------------------------------------------------- formatting


def fmt_num(value: Any, digits: int = 4) -> str:
    """Compact, readable number: 0.4123, 1.32e-05, 1.24M."""
    if value is None:
        return "-"
    if isinstance(value, bool):
        return str(value)
    try:
        number = float(value)
    except (TypeError, ValueError):
        return str(value)
    if number != number:
        return "nan"
    if number in (float("inf"), float("-inf")):
        return "inf" if number > 0 else "-inf"
    if number == 0:
        return "0"
    magnitude = abs(number)
    if 1e-3 <= magnitude < 1e6:
        text = f"{number:.{digits}g}"
        if "e" not in text and "." in text:
            text = text.rstrip("0").rstrip(".")
        return text
    return f"{number:.{max(2, digits - 1)}g}"


def fmt_duration(seconds: Any) -> str:
    try:
        seconds = float(seconds)
    except (TypeError, ValueError):
        return "-"
    if seconds < 0 or seconds != seconds:
        return "-"
    if seconds < 1:
        return f"{int(round(seconds * 1000))} ms"
    if seconds < 60:
        return f"{seconds:.1f} s"
    if seconds < 3600:
        return f"{int(seconds // 60)}m {int(seconds % 60):02d}s"
    return f"{int(seconds // 3600)}h {int((seconds % 3600) // 60):02d}m"


def fmt_time(ts: Any, now: Optional[float] = None) -> str:
    """Relative time: 'just now', '4m ago', or a date when old."""
    try:
        ts = float(ts)
    except (TypeError, ValueError):
        return "-"
    now = time.time() if now is None else now
    delta = now - ts
    if delta < 0:
        delta = 0
    if delta < 45:
        return "just now"
    if delta < 3600:
        return f"{int(delta // 60)}m ago"
    if delta < 86400:
        return f"{int(delta // 3600)}h ago"
    if delta < 7 * 86400:
        return f"{int(delta // 86400)}d ago"
    return _dt.datetime.fromtimestamp(ts).strftime("%b %d")


def fmt_clock(ts: Any) -> str:
    try:
        return _dt.datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d %H:%M:%S")
    except Exception:
        return "-"


def fmt_bytes(n: Any) -> str:
    try:
        n = float(n)
    except (TypeError, ValueError):
        return "-"
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} GB"


def truncate(text: str, width: int) -> str:
    text = str(text)
    if width <= 1 or len(text) <= width:
        return text[:width]
    return text[: width - 1] + "\u2026"


def pad(text: str, width: int) -> str:
    return truncate(text, width).ljust(width)


def pid_alive(pid: Any) -> bool:
    """True only for a running process. An exited child that has not been reaped (a zombie) is
    still accepted by ``os.kill(pid, 0)``, so reap our own children and check /proc on Linux."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return False
    if pid <= 0:
        return False
    if os.name == "posix" and hasattr(os, "waitpid"):
        try:
            reaped, _status = os.waitpid(pid, os.WNOHANG)
            if reaped == pid:
                return False                    # our own child had already exited; now reaped
        except ChildProcessError:
            pass                                # not our child
        except OSError:
            pass
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        return False
    try:                                        # Linux: a zombie that is not our child
        with open("/proc/%d/stat" % pid, "r") as handle:
            data = handle.read()
        close = data.rfind(")")
        if close != -1 and data[close + 2:close + 3] == "Z":
            return False
    except OSError:
        pass
    return True


def now() -> float:
    return time.time()


def strip_ansi(text: str) -> str:
    return re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", text or "")


_SECRET_FLAG_RE = re.compile(r"key|token|secret|passw|credential|auth", re.I)
_SECRET_VALUE_RE = re.compile(
    r"\b(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}")


def redact_argv(argv: Any) -> List[str]:
    """A command line fit to store: the value of a --api-key/--token/... flag, and
    anything shaped like a key, are replaced. A config path or learning rate stays."""
    out: List[str] = []
    hide_next = False
    for arg in argv or []:
        arg = str(arg)
        if hide_next:
            out.append("<redacted>")
            hide_next = False
            continue
        flag, eq, _value = arg.partition("=")
        if arg.startswith("-") and _SECRET_FLAG_RE.search(flag):
            if eq:
                out.append(f"{flag}=<redacted>")
            else:
                out.append(arg)
                hide_next = True
            continue
        out.append(_SECRET_VALUE_RE.sub("<redacted>", arg))
    return out
