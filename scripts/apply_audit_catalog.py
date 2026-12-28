#!/usr/bin/env python3
"""Merge the 2026-12-28 sourced item audit into the packaged catalog.

New names are appended. Existing rows gain only stats, flags, and effects
that the stored tooltip or the fetched item page already states. Nothing
is filled in from memory.
"""
from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "vendor"))

from app.catalog_update import aggregate_row, known_stat_keys  # noqa: E402
from decode_local import scale_stats  # noqa: E402

DECODED = ROOT / "desktop" / "resources" / "data" / "decoded"
ITEMS = ROOT / "packaging" / "item-updates" / "2026-12-audit" / "items.json"
NAMES = DECODED / "eqlwiki_item_names.json"

CLASS_FILE = {
    "Warrior": "flat_Warrior.json",
    "Cleric": "flat_Cleric.json",
    "Paladin": "flat_Paladin.json",
    "Ranger": "flat_Ranger.json",
    "Shadow Knight": "flat_Shadow Knight.json",
    "Druid": "flat_Druid.json",
    "Monk": "flat_Monk.json",
    "Bard": "flat_Bard.json",
    "Rogue": "flat_Rogue.json",
    "Shaman": "flat_Shaman.json",
    "Necromancer": "flat_Necromancer.json",
    "Wizard": "flat_Wizard.json",
    "Magician": "flat_Magician.json",
    "Enchanter": "flat_Enchanter.json",
    "Beastlord": "flat_Beastlord.json",
    "Berserker": "flat_Berserker.json",
}

STAT_PAT = re.compile(
    r"\b(AC|HP|MANA|MP|END|ENDUR|STR|STA|AGI|DEX|WIS|INT|CHA|ATK|DMG|"
    r"SV FIRE|SV COLD|SV MAGIC|SV POISON|SV DISEASE|SV VOID|"
    r"FIRE DMG|COLD DMG)\s*:\s*\+?(-?\d+)",
    re.I,
)
STAT_MAP = {
    "AC": "AC", "HP": "HP", "MANA": "MANA", "MP": "MANA", "END": "END", "ENDUR": "END",
    "STR": "STR", "STA": "STA", "AGI": "AGI", "DEX": "DEX", "WIS": "WIS", "INT": "INT",
    "CHA": "CHA", "ATK": "ATK", "DMG": "DMG",
    "SV FIRE": "SVF", "SV COLD": "SVC", "SV MAGIC": "SVM", "SV POISON": "SVP",
    "SV DISEASE": "SVD", "SV VOID": "SVV",
    "FIRE DMG": "FIRE_DMG", "COLD DMG": "COLD_DMG",
}
WORN_HASTE = re.compile(r"^Haste:\s*\+?(\d+)\s*%?\s*$", re.I)
DELAY = re.compile(r"(?:Atk\s+)?Delay:\s*(\d+)", re.I)
FLAGGY = re.compile(r"lore|no trade|no drop|magic item|attunable|placeable|quest", re.I)
EFFECT = re.compile(
    r"^(Effect|Focus|Focus Effect|Clicky|Clicky Effect|Click Effect|Worn Effect|Combat Effect|Proc Effect)\s*:",
    re.I,
)


def name_key(name: str) -> str:
    return " ".join(str(name or "").casefold().split())


def ratio(stats: dict, level: int) -> float | None:
    dmg = stats.get("DMG")
    dly = stats.get("DLY")
    if dmg is None or not dly:
        return None
    scaled = math.floor(float(dmg) * (1 + level / 10)) if level else float(dmg)
    return round(scaled / float(dly), 4)


def tooltip_stats(lines) -> dict:
    stats: dict = {}
    for line in lines or []:
        text = str(line)
        for match in STAT_PAT.finditer(text):
            key = STAT_MAP.get(match.group(1).upper())
            if key:
                stats[key] = int(match.group(2))
        delay = DELAY.search(text)
        if delay:
            stats["DLY"] = int(delay.group(1))
        haste = WORN_HASTE.match(text.strip())
        if haste:
            stats["Haste"] = int(haste.group(1))
    return stats


def tooltip_flags(lines) -> str:
    for line in (lines or [])[:3]:
        text = str(line).strip()
        if not text or text.lower().startswith("slot:"):
            continue
        if FLAGGY.search(text) and "Slot:" not in text:
            return text
    return ""


def tooltip_effect(lines) -> str:
    found = []
    for line in lines or []:
        text = str(line).strip()
        if EFFECT.match(text) and text not in found:
            found.append(text)
    return " · ".join(found)


def flags_text(flags) -> str:
    if isinstance(flags, list):
        return " · ".join(str(x) for x in flags if str(x).strip())
    return str(flags or "")


def repair_stats(stats: dict, lines) -> tuple[dict, bool]:
    current = dict(stats or {})
    parsed = tooltip_stats(lines)
    changed = False
    for key, value in parsed.items():
        if current.get(key) != value and (key not in current or current.get(key) in (None, "")):
            current[key] = value
            changed = True
        elif key == "Haste" and current.get("Haste") != value:
            current["Haste"] = value
            changed = True
        elif key in {"DMG", "DLY"} and current.get(key) != value:
            # Tooltip is the sourced weapon line. Keep it when the stored
            # number disagrees, including ammo rows that stored a stack size.
            current[key] = value
            changed = True
    return current, changed


def flat_row(source: dict, order: int) -> dict:
    stats0 = dict(source.get("stats") or {})
    tips = source.get("tooltipLines") or []
    repaired, _ = repair_stats(stats0, tips)
    stats0 = repaired
    stats10 = scale_stats(stats0, 10)
    classes = list(source.get("classes") or [])
    slots = list(source.get("slots") or [])
    flags = flags_text(source.get("flags")) or tooltip_flags(tips)
    return {
        "name": source.get("name"),
        "itemID": source.get("itemID"),
        "slots": slots,
        "slot": slots[0] if slots else "",
        "classes": classes,
        "classes_str": ", ".join(classes),
        "bis_for": [],
        "bis_for_str": "",
        "zone": source.get("sourceZone") or "",
        "drops_mobs": ", ".join(
            str(drop.get("npc") or "") for drop in (source.get("dropsFrom") or []) if drop.get("npc")
        ),
        "quest_source": "",
        "source": source.get("source") or "",
        "level": source.get("minLevel"),
        "effect": tooltip_effect(tips),
        "flags": flags,
        "url": source.get("sourceUrl") or "",
        "stats_plus0": stats0,
        "stats_plus10": stats10,
        "ratio_plus0": ratio(stats0, 0),
        "ratio_plus10": ratio(stats0, 10),
        "tooltipLines": tips,
        "__catalogOrder": order,
    }


def repair_aggregate_row(row: dict) -> bool:
    changed = False
    tips = row.get("tooltipLines") or []
    stats, dirty = repair_stats(row.get("stats") or {}, tips)
    if dirty:
        row["stats"] = stats
        changed = True
    if not flags_text(row.get("flags")):
        flags = tooltip_flags(tips)
        if flags:
            row["flags"] = flags
            changed = True
    if not row.get("effect"):
        effect = tooltip_effect(tips)
        if effect:
            row["effect"] = effect
            changed = True
    return changed


def repair_flat_row(row: dict) -> bool:
    changed = False
    tips = row.get("tooltipLines") or []
    stats0, dirty = repair_stats(row.get("stats_plus0") or {}, tips)
    if dirty:
        row["stats_plus0"] = stats0
        row["stats_plus10"] = scale_stats(stats0, 10)
        row["ratio_plus0"] = ratio(stats0, 0)
        row["ratio_plus10"] = ratio(stats0, 10)
        changed = True
    if not flags_text(row.get("flags")):
        flags = tooltip_flags(tips)
        if flags:
            row["flags"] = flags
            changed = True
    if not row.get("effect"):
        effect = tooltip_effect(tips)
        if effect:
            row["effect"] = effect
            changed = True
    return changed


def main() -> int:
    incoming = json.loads(ITEMS.read_text(encoding="utf-8")) if ITEMS.is_file() else []
    known = known_stat_keys()
    aggregate = json.loads((DECODED / "aggregate.json").read_text(encoding="utf-8"))
    by_name = {name_key(row.get("name")): row for row in aggregate if isinstance(row, dict)}
    order = max((int(row.get("__catalogOrder") or 0) for row in aggregate), default=-1)
    added = 0
    updated = 0
    for source in incoming:
        key = name_key(source.get("name"))
        if not key:
            continue
        tips = source.get("tooltipLines") or []
        stats, _ = repair_stats(source.get("stats") or {}, tips)
        source = dict(source)
        source["stats"] = stats
        if not flags_text(source.get("flags")):
            source["flags"] = tooltip_flags(tips)
        current = by_name.get(key)
        if current is None:
            order += 1
            row = aggregate_row(source, order, known)
            row["stats"] = stats
            row["flags"] = source.get("flags") or []
            row["effect"] = tooltip_effect(tips)
            aggregate.append(row)
            by_name[key] = row
            added += 1
            continue
        if repair_aggregate_row(current):
            updated += 1
    repaired = 0
    for row in aggregate:
        if repair_aggregate_row(row):
            repaired += 1
    (DECODED / "aggregate.json").write_text(json.dumps(aggregate, indent=2) + "\n", encoding="utf-8")

    flat_added = 0
    flat_repaired = 0
    for cls, filename in CLASS_FILE.items():
        path = DECODED / filename
        rows = json.loads(path.read_text(encoding="utf-8"))
        have = {name_key(row.get("name")) for row in rows}
        next_order = max((int(row.get("__catalogOrder") or 0) for row in rows), default=-1)
        for source in incoming:
            classes = source.get("classes") or []
            if cls not in classes and "ALL" not in classes and classes != ["ALL"]:
                # parse_item expands ALL to the 16 class names
                if not (len(classes) == 16):
                    continue
            key = name_key(source.get("name"))
            if not key or key in have:
                continue
            next_order += 1
            rows.append(flat_row(source, next_order))
            have.add(key)
            flat_added += 1
        for row in rows:
            if repair_flat_row(row):
                flat_repaired += 1
        path.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
        if cls == "Shadow Knight":
            shadow = DECODED / "flat_Shadow_Knight.json"
            if shadow.exists():
                shadow.write_text(path.read_text(encoding="utf-8"), encoding="utf-8")

    names_doc = json.loads(NAMES.read_text(encoding="utf-8"))
    names = list(names_doc.get("names") or [])
    have_names = {name_key(name) for name in names}
    names_added = 0
    for source in incoming:
        name = str(source.get("name") or "").strip()
        if name and name_key(name) not in have_names:
            names.append(name)
            have_names.add(name_key(name))
            names_added += 1
    names.sort(key=str.casefold)
    names_doc["names"] = names
    names_doc["count"] = len(names)
    NAMES.write_text(json.dumps(names_doc, indent=2) + "\n", encoding="utf-8")

    summary_path = DECODED / "summary.json"
    if summary_path.is_file():
        summary = json.loads(summary_path.read_text(encoding="utf-8"))
        counts = dict(summary.get("counts") or {})
        counts["aggregate"] = len(aggregate)
        haste_n = sum(1 for row in aggregate if (row.get("stats") or {}).get("Haste"))
        counts["items_with_worn_haste"] = haste_n
        summary["counts"] = counts
        summary_path.write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")

    print(json.dumps({
        "aggregate_added": added,
        "aggregate_updated": updated,
        "aggregate_repaired": repaired,
        "flat_added": flat_added,
        "flat_repaired": flat_repaired,
        "names_added": names_added,
        "aggregate_total": len(aggregate),
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
