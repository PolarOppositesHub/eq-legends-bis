"""Upgrade caps and the rank-11 stat rules from eqlegendstools.

+0 through +10 keep the existing scale_item_stat curve.
+11 follows the rank11TooltipLines rules published in
https://eqlegendstools.com/amplifications/amplifications.js
(fetched 2026-12-27). Heroic bonuses are the amplification exaltation
shown beside the item stat. They are not folded into the item stat.
"""
from __future__ import annotations

import math
from typing import Any

MAX_UPGRADE = 11
MAX_CHARACTER_LEVEL = 55

ATTRIBUTES = ("STR", "STA", "AGI", "DEX", "WIS", "INT", "CHA")
RESOURCES = ("AC", "HP", "MANA", "END")
SAVES = ("SVM", "SVC", "SVF", "SVD", "SVP")
EXCEPTIONAL = {
    "rod of annihilation",
    "bracer of the witless",
    "bracer of the feeble",
}


def clamp_upgrade(level: Any) -> int:
    try:
        value = int(level or 0)
    except (TypeError, ValueError):
        value = 0
    return max(0, min(MAX_UPGRADE, value))


def clamp_character_level(level: Any, default: int = MAX_CHARACTER_LEVEL) -> int:
    try:
        value = int(level if level not in (None, "") else default)
    except (TypeError, ValueError):
        value = default
    return max(1, min(MAX_CHARACTER_LEVEL, value))


def _primary(base: float) -> float:
    if base > 0:
        return float(max(math.floor(base * 2.1), base + 11))
    if base < -10:
        return float(math.ceil(base * max(0.0, 1 - 1.1)))
    return float(min(0, base + 11))


def _base10(base: float) -> float:
    return float(max(base * 2, base + 10))


def heroic_bonus(stat: str, base: float) -> int:
    """Amplification heroic amount. Zero when the source rule yields zero."""
    key = str(stat or "").upper()
    if key == "HASTE":
        return 5 if base > 0 else 0
    if key in ATTRIBUTES:
        if not base:
            return 0
        return int(math.copysign(math.floor(abs(base) * 0.2), base))
    if key in SAVES:
        if base >= 5:
            return int(math.floor(base * 0.2))
        return 0
    if key in RESOURCES:
        if base > 0:
            return int(math.floor(base * 0.2))
        return 0
    return 0


def scale_rank11_stat(stat: str, base: Any, item_name: str = "") -> float:
    """Item stat at +11, not including the heroic amplification."""
    key = str(stat or "")
    upper = key.upper()
    try:
        n = float(base)
    except (TypeError, ValueError):
        return base
    name = " ".join(str(item_name or "").casefold().split())
    rod = name == "rod of annihilation"
    bracer = name in {"bracer of the witless", "bracer of the feeble"}
    if upper == "DMG":
        if n <= 0:
            return n
        return float(2 * n + math.floor(n * 0.1) + round(n * 0.2))
    if upper == "HASTE" or key.lower() == "haste":
        return float(n + 16) if n else n
    if upper in {"HP_REGEN", "MANA_REGEN", "END_REGEN"}:
        return float(n + 11)
    if upper == "SVV":
        return float(n + (2 if rod else 13))
    if upper in SAVES:
        if bracer and n < 0:
            return float(-math.floor(abs(n) * 2.3))
        if n > 0:
            return float(_primary(n) + math.floor(n * 0.2))
        return float(_primary(n))
    attr = upper in ATTRIBUTES
    special = n < 0 and (bracer or (rod and upper in {"MANA", "INT"}))
    if special:
        return float(-math.floor(abs(n) * (2.1 if attr else 2.3)))
    if not attr and n > 0 and upper in RESOURCES:
        return float(_base10(n) + max(1, math.floor(n * 0.3)))
    if upper in ATTRIBUTES or upper in RESOURCES or upper == "ATK":
        return float(_primary(n))
    return n


def apply_rank11(stats0: dict[str, Any], item_name: str = "") -> dict[str, Any]:
    """Scale +0 stats to +11 and attach heroic amplification amounts."""
    out: dict[str, Any] = {}
    heroic: dict[str, int] = {}
    for key, value in (stats0 or {}).items():
        if key in ("DLY", "FIRE_DMG", "COLD_DMG"):
            out[key] = value
            continue
        scaled = scale_rank11_stat(key, value, item_name)
        out[key] = scaled
        try:
            bonus = heroic_bonus(key, float(value))
        except (TypeError, ValueError):
            bonus = 0
        if bonus:
            heroic[str(key)] = bonus
    if heroic:
        out["heroic"] = heroic
    return out
