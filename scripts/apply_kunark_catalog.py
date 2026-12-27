#!/usr/bin/env python3
"""Merge sourced Kunark items into the packaged decoded catalog.

New names are appended. An existing name is updated only when the fetched
page states a stat the catalog does not already match. +10 stats use the
existing scale curve. Nothing is invented.
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "vendor"))

from app.catalog_update import aggregate_row, known_stat_keys  # noqa: E402
from decode_local import scale_stats  # noqa: E402

DECODED = ROOT / "desktop" / "resources" / "data" / "decoded"
ITEMS = ROOT / "packaging" / "item-updates" / "2026-12-kunark" / "items.json"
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


def name_key(name: str) -> str:
    return " ".join(str(name or "").casefold().split())


def ratio(stats: dict, level: int) -> float | None:
    dmg = stats.get("DMG")
    dly = stats.get("DLY")
    if dmg is None or not dly:
        return None
    scaled = math.floor(float(dmg) * (1 + level / 10)) if level else float(dmg)
    return round(scaled / float(dly), 4)


def flat_row(source: dict, order: int) -> dict:
    stats0 = dict(source.get("stats") or {})
    stats10 = scale_stats(stats0, 10)
    classes = list(source.get("classes") or [])
    slots = list(source.get("slots") or [])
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
        "effect": "",
        "flags": source.get("flags") or "",
        "url": source.get("sourceUrl") or "",
        "stats_plus0": stats0,
        "stats_plus10": stats10,
        "ratio_plus0": ratio(stats0, 0),
        "ratio_plus10": ratio(stats0, 10),
        "tooltipLines": source.get("tooltipLines") or [],
        "__catalogOrder": order,
    }


def main() -> int:
    incoming = json.loads(ITEMS.read_text(encoding="utf-8"))
    aggregate = json.loads((DECODED / "aggregate.json").read_text(encoding="utf-8"))
    known = known_stat_keys()
    by_name = {name_key(row.get("name")): row for row in aggregate if isinstance(row, dict)}
    order = max((int(row.get("__catalogOrder") or 0) for row in aggregate), default=-1)
    added = 0
    updated = 0
    for source in incoming:
        key = name_key(source.get("name"))
        if not key:
            continue
        current = by_name.get(key)
        if current is None:
            order += 1
            row = aggregate_row(source, order, known)
            aggregate.append(row)
            by_name[key] = row
            added += 1
            continue
        stats = dict(current.get("stats") or {})
        changed = False
        for stat, value in (source.get("stats") or {}).items():
            mapped = stat
            if mapped not in known and mapped != "DLY":
                continue
            if stats.get(mapped) != value:
                stats[mapped] = value
                changed = True
        if changed:
            current["stats"] = stats
            note = str(current.get("reviewNotes") or "")
            extra = "Updated from eqlegendstools item page fetched 2026-12-27."
            if extra not in note:
                current["reviewNotes"] = (note + " " + extra).strip()
            updated += 1
    (DECODED / "aggregate.json").write_text(json.dumps(aggregate, indent=2) + "\n", encoding="utf-8")

    flat_added = 0
    for cls, filename in CLASS_FILE.items():
        path = DECODED / filename
        rows = json.loads(path.read_text(encoding="utf-8"))
        have = {name_key(row.get("name")) for row in rows}
        next_order = max((int(row.get("__catalogOrder") or 0) for row in rows), default=-1)
        for source in incoming:
            classes = source.get("classes") or []
            if cls not in classes and "ALL" not in classes:
                continue
            key = name_key(source.get("name"))
            if not key or key in have:
                # Refresh stats on an existing flat row when the page changed them.
                if key in have:
                    for row in rows:
                        if name_key(row.get("name")) != key:
                            continue
                        stats0 = dict(row.get("stats_plus0") or {})
                        dirty = False
                        for stat, value in (source.get("stats") or {}).items():
                            if stats0.get(stat) != value:
                                stats0[stat] = value
                                dirty = True
                        if dirty:
                            row["stats_plus0"] = stats0
                            row["stats_plus10"] = scale_stats(stats0, 10)
                        break
                continue
            next_order += 1
            rows.append(flat_row(source, next_order))
            have.add(key)
            flat_added += 1
        path.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")
        shadow = DECODED / "flat_Shadow_Knight.json"
        if cls == "Shadow Knight" and shadow.exists():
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
    print(json.dumps({
        "aggregate_added": added,
        "aggregate_updated": updated,
        "flat_added": flat_added,
        "names_added": names_added,
        "aggregate_total": len(aggregate),
    }))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
