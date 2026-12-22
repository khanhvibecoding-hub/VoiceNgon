"""Portable resource and writable-data paths for VoiceNgon's Python workers."""

from __future__ import annotations

import os
import sys
from pathlib import Path


def resource_path(relative_path: str | os.PathLike[str]) -> str:
    """Resolve a bundled read-only resource beside the worker executable.

    PyInstaller onedir keeps the executable and its ``_internal`` directory in
    the same folder. The worker must therefore resolve resources from the
    executable directory when frozen, rather than from the current directory
    or an absolute build-machine path.
    """

    if getattr(sys, "frozen", False):
        base_path = os.path.dirname(sys.executable)
    else:
        base_path = os.path.abspath(".")
    return os.path.join(base_path, os.fspath(relative_path))


def writable_data_path(relative_path: str | os.PathLike[str] = "") -> str:
    """Resolve mutable worker data outside the installed/portable app folder."""

    configured_root = os.environ.get("VOICE_NGON_DATA_DIR", "").strip()
    if configured_root:
        base_path = Path(configured_root).expanduser()
    else:
        app_data = os.environ.get("APPDATA") or os.environ.get("LOCALAPPDATA")
        base_path = Path(app_data) / "VoiceNgon" if app_data else Path(resource_path("data"))
    return str(base_path / os.fspath(relative_path))
