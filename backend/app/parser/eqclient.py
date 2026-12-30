"""Read-only look at eqclient.ini. This module never writes the game file."""

from __future__ import annotations

import re
from pathlib import Path

from .discover import DEFAULT_EQ_INSTALL

_LOG_LINE = re.compile(r"^\s*Log\s*=\s*([^;\r\n]*)", re.IGNORECASE | re.MULTILINE)
_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off"}

LOG_OFF_REMINDER = "In game, type /log on. EverQuest Legends writes Logs\\eqlog_name_server.txt while Log=TRUE."


def eqclient_ini_path(folder: str | None) -> Path:
    root = str(folder or "").strip() or DEFAULT_EQ_INSTALL
    return Path(root) / "eqclient.ini"


def parse_log_flag(text: str) -> dict:
    match = _LOG_LINE.search(str(text or ""))
    if not match:
        return {"found": False, "enabled": None, "value": ""}
    value = match.group(1).strip()
    lowered = value.lower()
    if lowered in _TRUE:
        enabled = True
    elif lowered in _FALSE:
        enabled = False
    else:
        enabled = None
    return {"found": True, "enabled": enabled, "value": value}


def read_eq_log_flag(folder: str | None) -> dict:
    path = eqclient_ini_path(folder)
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return {
            "path": str(path),
            "missing": True,
            "found": False,
            "enabled": None,
            "value": "",
            "reminder": LOG_OFF_REMINDER,
        }
    parsed = parse_log_flag(text)
    enabled = parsed["enabled"]
    return {
        "path": str(path),
        "missing": False,
        "found": parsed["found"],
        "enabled": enabled,
        "value": parsed["value"],
        "reminder": "" if enabled is True else LOG_OFF_REMINDER,
    }
