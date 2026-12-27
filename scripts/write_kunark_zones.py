#!/usr/bin/env python3
"""Write sourced Kunark zone files. Mob levels stay unknown unless a page states one."""
from __future__ import annotations

import csv
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "packaging" / "zone-updates" / "2026-12-kunark" / "zones_raw.json"
ITEMS = ROOT / "packaging" / "item-updates" / "2026-12-kunark" / "items.json"
OUT = ROOT / "packaging" / "zone-updates" / "2026-12-kunark"
PACKAGED = ROOT / "desktop" / "resources" / "data" / "zone-research"

# Charasis is the tools slug for Howling Stones. Level ranges are from
# https://eqlegendstools.com/zones/ fetched 2026-12-27.
ZONES = [
    ("The Field of Bone", "the-field-of-bone", "1-15"),
    ("Swamp of No Hope", "swamp-of-no-hope", "1-21"),
    ("Lake of Ill Omen", "lake-of-ill-omen", "1-28"),
    ("Kurn's Tower", "kurns-tower", "7-18"),
    ("The Overthere", "the-overthere", "14-39"),
    ("Timorous Deep", "timorous-deep", "17-42"),
    ("Warsliks Woods", "warsliks-woods", "20-26"),
    ("Firiona Vie", "firiona-vie", "25-35"),
    ("Crypt of Dalnir", "crypt-of-dalnir", "26-33"),
    ("Frontier Mountains", "frontier-mountains", "27-33"),
    ("Mines of Nurga", "mines-of-nurga", "28-35"),
    ("Kaesora", "kaesora", "30-36"),
    ("Temple of Droga", "temple-of-droga", "30-37"),
    ("The Emerald Jungle", "the-emerald-jungle", "32-39"),
    ("Dreadlands", "dreadlands", "32-40"),
    ("Trakanon's Teeth", "trakanons-teeth", "32-41"),
    ("Burning Woods", "burning-woods", "37-46"),
    ("City of Mist", "city-of-mist", "37-48"),
    ("Karnor's Castle", "karnors-castle", "41-51"),
    ("Charasis", "charasis", "42-52"),
    ("Skyfire Mountains", "skyfire-mountains", "43-51"),
    ("Chardok", "chardok", "44-60"),
    ("Sebilis", "sebilis", "47-60"),
    ("Veeshan's Peak", "veeshans-peak", "50+"),
    ("Cabilis", "cabilis", "City"),
]

ALIASES = {
    "firiona vie": "firiona-vie",
    "tomar's terrorfields": "firiona-vie",
    "howling stones": "charasis",
    "howling stones (charasis)": "charasis",
    "charasis": "charasis",
    "old sebilis": "sebilis",
    "sebilis": "sebilis",
    "the field of bone": "the-field-of-bone",
    "field of bone": "the-field-of-bone",
    "the overthere": "the-overthere",
    "overthere": "the-overthere",
    "the emerald jungle": "the-emerald-jungle",
    "emerald jungle": "the-emerald-jungle",
    "burning wood": "burning-woods",
    "burning woods": "burning-woods",
}


def zone_slug_for(location: str) -> str | None:
    key = " ".join(str(location or "").casefold().split())
    if key in ALIASES:
        return ALIASES[key]
    for name, slug, _level in ZONES:
        if name.casefold() == key or slug == key.replace(" ", "-"):
            return slug
    return None


def main() -> int:
    items = json.loads(ITEMS.read_text(encoding="utf-8"))
    raw = {row["slug"]: row for row in json.loads(RAW.read_text(encoding="utf-8"))} if RAW.exists() else {}
    mobs_by_zone: dict[str, set[str]] = {slug: set() for _n, slug, _l in ZONES}
    for item in items:
        for drop in item.get("dropsFrom") or []:
            slug = zone_slug_for(drop.get("location") or "")
            npc = str(drop.get("npc") or "").strip()
            if slug and npc:
                mobs_by_zone[slug].add(npc)
    zones_dir = OUT / "zones"
    zones_dir.mkdir(parents=True, exist_ok=True)
    index_rows = []
    mob_rows = []
    for name, slug, level in ZONES:
        source = f"https://eqlegendstools.com/zones/{slug if slug != 'firiona-vie' else 'tomars-terrorfields'}/"
        if slug == "charasis":
            source = "https://eqlegendstools.com/zones/charasis/"
        mobs = sorted(mobs_by_zone[slug])
        record = {
            "zone": name,
            "slug": slug,
            "overview": {
                "brief": f"Rulers of Kunark zone. Recommended levels {level} from eqlegendstools. Mob levels are unknown unless a sourced page states one.",
                "level_requirement": level,
                "sources": [source, "https://eqlwiki.com/Zones"],
            },
            "mobs": [
                {
                    "name": mob,
                    "level": None,
                    "spawn_known": False,
                    "notes": "Named on a sourced item drop line. Level unknown.",
                }
                for mob in mobs
            ],
            "sources": [source],
        }
        (zones_dir / f"{slug}.json").write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
        index_rows.append({
            "zone": name,
            "slug": slug,
            "path": f"packaging/zone-updates/2026-12-kunark/zones/{slug}.json",
            "status": "partial",
            "mobs_total": len(mobs),
            "mobs_with_level": 0,
            "mobs_with_spawn": 0,
            "level_requirement": level,
        })
        for mob in mobs:
            mob_rows.append({
                "zone": name,
                "mob": mob,
                "level": "",
                "spawn_known": "False",
                "spawn_notes": "level unknown; named on a sourced item drop",
                "source_urls": source,
            })
    index = {
        "batches": "update_2026-12_kunark",
        "generated": "2026-12-27",
        "zone_file_count": len(index_rows),
        "note": "25 Kunark zones from eqlwiki Zones and eqlegendstools. A 27-zone count was not found in those sources. Mob levels are unknown.",
        "zones": index_rows,
    }
    (OUT / "zones_index.json").write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    with (OUT / "mobs.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=["zone", "mob", "level", "spawn_known", "spawn_notes", "source_urls"])
        writer.writeheader()
        writer.writerows(mob_rows)
    (OUT / "SOURCES.md").write_text(
        "# Sources — Rulers of Kunark zones (fetched 2026-12-27)\n\n"
        "- https://eqlwiki.com/Zones\n"
        "- https://eqlwiki.com/Recommended_Levels_and_ZEM_List\n"
        "- https://eqlegendstools.com/zones/\n"
        "- Zone pages under https://eqlegendstools.com/zones/<slug>/\n"
        "- Item drop lines from https://eqlegendstools.com/items/<slug>/\n\n"
        "## Gaps\n"
        "- Sources list 25 Kunark zones, not 27.\n"
        "- Mob levels and spawn locations are unknown.\n"
        "- Several outdoor zone pages say details are still being collected and list few items.\n",
        encoding="utf-8",
    )

    # Merge into the packaged zone tree without dropping existing zones.
    packaged_index = json.loads((PACKAGED / "zones_index.json").read_text(encoding="utf-8"))
    by_slug = {row.get("slug"): row for row in packaged_index.get("zones") or []}
    order = [row.get("slug") for row in packaged_index.get("zones") or []]
    for row in index_rows:
        slug = row["slug"]
        if slug not in by_slug:
            order.append(slug)
        by_slug[slug] = row
        src = zones_dir / f"{slug}.json"
        (PACKAGED / "zones" / f"{slug}.json").write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
    packaged_index["zones"] = [by_slug[slug] for slug in order if slug in by_slug]
    packaged_index["zone_file_count"] = len(list((PACKAGED / "zones").glob("*.json")))
    batches = str(packaged_index.get("batches") or "")
    if "update_2026-12_kunark" not in batches:
        packaged_index["batches"] = (batches + ", update_2026-12_kunark").strip(", ")
    (PACKAGED / "zones_index.json").write_text(json.dumps(packaged_index, indent=2) + "\n", encoding="utf-8")

    mobs_path = PACKAGED / "mobs.csv"
    existing = []
    fields = ["zone", "mob", "level", "spawn_known", "spawn_notes", "source_urls"]
    if mobs_path.exists():
        with mobs_path.open(encoding="utf-8", newline="") as handle:
            reader = csv.DictReader(handle)
            fields = list(reader.fieldnames or fields)
            existing = [row for row in reader if row.get("zone") not in {name for name, _s, _l in ZONES}]
    with mobs_path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(existing)
        writer.writerows(mob_rows)
    sources = PACKAGED / "SOURCES.md"
    text = sources.read_text(encoding="utf-8") if sources.exists() else ""
    extra = (OUT / "SOURCES.md").read_text(encoding="utf-8")
    if "Rulers of Kunark zones" not in text:
        sources.write_text(text.rstrip() + "\n\n" + extra, encoding="utf-8")
    print(json.dumps({"zones": len(index_rows), "mobs": len(mob_rows), "packaged": packaged_index["zone_file_count"]}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
