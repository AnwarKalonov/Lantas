"""Pulse - a debugger for ML training runs.

Track -> Diagnose -> Verify -> Patch, from the terminal or the local app.

    import pulse
    pulse.auto_track()          # inside any training script (or run via `pulse run`)

    with pulse.track("loss") as t: ...

Zero required dependencies: numpy, PyTorch, TensorFlow, JAX and CuPy are used
automatically when they are installed.
"""
from __future__ import annotations

import os

from .core.analysis import SessionAnalysis
from .core.monitor import Monitor, auto_track, shutdown, track, watch_model
from .core.shapes import check_shape, check_shapes
from .core.util import VERSION as __version__

__all__ = ["Monitor", "SessionAnalysis", "auto_track", "shutdown", "track", "watch_model",
           "check_shape", "check_shapes", "disable_cloud", "main", "__version__"]


def disable_cloud():
    """Compatibility with Pulse 2.0's ``disable_cloud()``.

    Pulse 3 has no cloud service or telemetry at all: nothing is ever uploaded. This keeps
    old scripts working by setting ``PULSE_OFFLINE=1`` for this process and its children.
    """
    os.environ["PULSE_OFFLINE"] = "1"
    return None


def main(argv=None):
    """Entry point for ``python -m pulse`` and the ``pulse`` console script."""
    from .cli import main as _main

    return _main(argv)
