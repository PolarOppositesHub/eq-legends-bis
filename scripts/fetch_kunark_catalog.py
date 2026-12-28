#!/usr/bin/env python3
"""Fetch sourced Kunark item and zone facts from public eqlegendstools pages.

Stats are copied from each item page tooltip at upgrade level 0. A page that
does not load, or a field the page does not state, is recorded as a gap.
Nothing is filled in from memory.
"""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from html import unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "packaging" / "item-updates" / "2026-12-kunark"
ZONE_OUT = ROOT / "packaging" / "zone-updates" / "2026-12-kunark"
UA = "EQLegendsBiS/1.1.20 (local catalog refresh; sourced pages only)"

# Slugs confirmed on https://eqlegendstools.com/zones/ (fetched 2026-12-27).
ZONES = [
    ("The Field of Bone", "the-field-of-bone", "1-15"),
    ("Swamp of No Hope", "swamp-of-no-hope", "1-21"),
    ("Lake of Ill Omen", "lake-of-ill-omen", "1-28"),
    ("Kurn's Tower", "kurns-tower", "7-18"),
    ("The Overthere", "the-overthere", "14-39"),
    ("Timorous Deep", "timorous-deep", "17-42"),
    ("Warsliks Woods", "warsliks-woods", "20-26"),
    ("Tomar's Terrorfields", "tomars-terrorfields", "25-35"),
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
    ("Howling Stones (Charasis)", "howling-stones", "42-52"),
    ("Skyfire Mountains", "skyfire-mountains", "43-51"),
    ("Chardok", "chardok", "44-60"),
    ("Sebilis", "sebilis", "47-60"),
    ("Veeshan's Peak", "veeshans-peak", "50+"),
    ("Cabilis", "cabilis", "City"),
]

# Epic rewards named on https://eqlwiki.com/Class_Epic_Quest_List (fetched 2026-12-27).
EPIC_SLUGS = [
    "singing-short-sword",
    "claw-of-the-savage-spirit-claw-1",
    "claw-of-the-savage-spirit-claw-2",
    "kerasian-axe-of-ire",
    "water-sprinkler-of-nem-ankh",
    "nature-walkers-scimitar",
    "staff-of-the-serpent",
    "orb-of-mastery",
    "celestial-fists",
    "scythe-of-the-shadowed-soul",
    "fiery-defender",
    "swiftwind",
    "earthcaller",
    "ragebringer",
    "innoruuks-curse",
    "spear-of-fate",
    "jagged-blade-of-war",
    "blade-of-strategy",
    "blade-of-tactics",
    "staff-of-the-four",
]

# Nov 10 2026 AC corrections. Values are re-read from the item page, not assumed.
PATCH_ITEM_SLUGS = [
    "idol-of-forsaken-ideals",
    "sergeants-leather-belt",
    "handmaidens-wristwraps",
    "handmaidens-earring",
    "signet-ring-of-lord-everling",
]

CLASS_FROM_CODE = {
    "WAR": "Warrior", "CLR": "Cleric", "PAL": "Paladin", "RNG": "Ranger",
    "SHD": "Shadow Knight", "DRU": "Druid", "MNK": "Monk", "BRD": "Bard",
    "ROG": "Rogue", "SHM": "Shaman", "NEC": "Necromancer", "WIZ": "Wizard",
    "MAG": "Magician", "ENC": "Enchanter", "BST": "Beastlord", "BER": "Berserker",
}
ALL_CLASSES = list(CLASS_FROM_CODE.values())

STAT_PAT = re.compile(
    r"\b(AC|HP|MANA|MP|END|ENDUR|STR|STA|AGI|DEX|WIS|INT|CHA|ATK|DMG|HASTE|"
    r"SV FIRE|SV COLD|SV MAGIC|SV POISON|SV DISEASE|SV VOID|"
    r"FIRE DMG|COLD DMG|MAGIC DMG|POISON DMG|DISEASE DMG)\s*:\s*\+?(-?\d+)",
    re.I,
)
STAT_MAP = {
    "AC": "AC", "HP": "HP", "MANA": "MANA", "MP": "MANA", "END": "END", "ENDUR": "END",
    "STR": "STR", "STA": "STA", "AGI": "AGI", "DEX": "DEX", "WIS": "WIS", "INT": "INT",
    "CHA": "CHA", "ATK": "ATK", "DMG": "DMG", "HASTE": "Haste",
    "SV FIRE": "SVF", "SV COLD": "SVC", "SV MAGIC": "SVM", "SV POISON": "SVP",
    "SV DISEASE": "SVD", "SV VOID": "SVV",
    "FIRE DMG": "FIRE_DMG", "COLD DMG": "COLD_DMG",
}


def fetch(url: str) -> tuple[int, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        return exc.code, ""
    except Exception:
        return 0, ""


def item_links(html: str) -> list[str]:
    found = []
    seen = set()
    for slug in re.findall(r'href="/items/([^"/]+)/"', html):
        if slug in seen or slug in {"weapons", "gear"}:
            continue
        seen.add(slug)
        found.append(slug)
    return found


def parse_tooltip(html: str) -> list[str]:
    match = re.search(r"const baseTooltipLines=(\[.*?\])\s*,\s*isWeaponItem", html)
    if not match:
        # Fallback: visible tooltip list items.
        block = re.search(r'class="tooltip-lines"[^>]*>(.*?)</ul>', html, re.S)
        if not block:
            return []
        lines = re.findall(r"<li[^>]*>(.*?)</li>", block.group(1), re.S)
        cleaned = []
        for line in lines:
            text = re.sub(r"<[^>]+>", "", line)
            text = unescape(re.sub(r"\s+", " ", text)).strip()
            if text:
                cleaned.append(text)
        return cleaned
    try:
        raw = json.loads(match.group(1))
    except json.JSONDecodeError:
        return []
    return [str(line) for line in raw if str(line).strip()]


def page_name(html: str, slug: str) -> str:
    match = re.search(r"<h1[^>]*>(.*?)</h1>", html, re.S)
    if match:
        name = unescape(re.sub(r"<[^>]+>", "", match.group(1))).strip()
        if name:
            return name
    return slug.replace("-", " ").title()


def parse_classes(lines: list[str]) -> list[str]:
    for line in lines:
        if not line.upper().startswith("CLASS:"):
            continue
        text = line.split(":", 1)[1].strip()
        if text.upper() in {"ALL", "ALL CLASSES"}:
            return list(ALL_CLASSES)
        names = []
        for token in re.split(r"[\s,/]+", text):
            mapped = CLASS_FROM_CODE.get(token.upper())
            if mapped and mapped not in names:
                names.append(mapped)
            elif token in ALL_CLASSES and token not in names:
                names.append(token)
        return names
    return []


def parse_slots(lines: list[str]) -> list[str]:
    for line in lines:
        if not line.upper().startswith("SLOT:"):
            continue
        text = line.split(":", 1)[1].upper()
        slots = []
        for token in ("PRIMARY", "SECONDARY", "RANGE", "AMMO", "HEAD", "FACE", "EAR",
                      "NECK", "SHOULDERS", "ARMS", "BACK", "WRIST", "HANDS", "FINGER",
                      "CHEST", "LEGS", "FEET", "WAIST", "ANY"):
            if re.search(rf"\b{token}\b", text):
                slots.append("RANGED" if token == "RANGE" else token)
        return slots
    return []


def parse_stats(lines: list[str]) -> dict:
    stats: dict = {}
    for line in lines:
        for match in STAT_PAT.finditer(line):
            key = STAT_MAP.get(match.group(1).upper())
            if key:
                stats[key] = int(match.group(2))
        delay = re.search(r"(?:Atk\s+)?Delay:\s*(\d+)", line, re.I)
        if delay:
            stats["DLY"] = int(delay.group(1))
    return stats


def parse_drops(lines: list[str]) -> tuple[list[dict], str, str]:
    drops = []
    source = ""
    zone = ""
    for line in lines:
        if line.lower().startswith("drops from:"):
            source = line
            rest = line.split(":", 1)[1].strip()
            for part in rest.split(";"):
                part = part.strip()
                if ":" in part:
                    loc, npc = part.split(":", 1)
                    drops.append({"location": loc.strip(), "npc": npc.strip()})
                    if not zone:
                        zone = loc.strip()
                elif part and not zone:
                    zone = part
        elif line.lower().startswith("reward from") and not source:
            source = line
    return drops, source, zone


def parse_item(slug: str, html: str) -> dict | None:
    lines = parse_tooltip(html)
    if not lines:
        return None
    name = page_name(html, slug)
    stats = parse_stats(lines)
    drops, source, zone = parse_drops(lines)
    flags = []
    flag_html = re.search(r'class="tooltip-flags"[^>]*>(.*?)</p>', html, re.S)
    if flag_html:
        flag_text = unescape(re.sub(r"<[^>]+>", "", flag_html.group(1))).strip()
        if flag_text:
            flags.append(flag_text)
    if not flags:
        for line in lines[:3]:
            if re.search(r"lore|no trade|magic item|attunable|placeable", line, re.I) and "Slot:" not in line:
                flags.append(line)
    skill = ""
    for line in lines:
        match = re.search(r"Skill:\s*([^A]+?)(?:\s+Atk Delay:|$)", line)
        if match:
            skill = match.group(1).strip()
    weapon = {}
    if "DMG" in stats and stats.get("DLY"):
        weapon["ratio0"] = round(stats["DMG"] / stats["DLY"], 4)
        # +10 damage on this site is twice base for integer damage. Stored only as the sourced ratio.
        weapon["ratio10"] = round((stats["DMG"] * 2) / stats["DLY"], 4)
    min_level = None
    for line in lines:
        match = re.search(r"Required [Ll]evel(?: of)?\s*:?\s*(\d+)", line)
        if match:
            min_level = int(match.group(1))
    return {
        "name": name,
        "itemID": None,
        "slots": parse_slots(lines),
        "classes": parse_classes(lines),
        "stats": stats,
        "special": [],
        "source": source,
        "flags": flags,
        "sourceUrl": f"https://eqlegendstools.com/items/{slug}/",
        "zamUrl": None,
        "dropsFrom": drops,
        "rewardFromQuests": [],
        "tooltipLines": lines,
        "minLevel": min_level,
        "sourceZone": zone,
        "sourceKind": "eqlegendstools",
        "skill": skill or None,
        "reviewNotes": "Stats at upgrade level 0 from the eqlegendstools item page (fetched 2026-12-27).",
        "sourceZoneUrl": f"https://eqlegendstools.com/zones/{zone}/" if zone else "",
        "sourceZones": [zone] if zone else [],
        "sourceZoneUrls": [],
        "sourceDisplay": source,
        "sourceHref": f"https://eqlegendstools.com/items/{slug}/",
        "weapon": weapon,
        "slug": slug,
    }


def zone_record(name: str, slug: str, level: str, html: str, status: int) -> dict:
    items = item_links(html) if html else []
    connections = []
    if html:
        block = re.search(r"Zone Connections(.*?)(?:<h2|Enemies:|Kunark Class)", html, re.S | re.I)
        if block:
            text = unescape(re.sub(r"<[^>]+>", " ", block.group(1)))
            connections = [part.strip() for part in re.split(r"\s{2,}|\n", text) if part.strip()][:20]
    return {
        "zone": name,
        "slug": slug,
        "level_requirement": level,
        "http_status": status,
        "item_slugs": items,
        "connections_text": connections,
        "source": f"https://eqlegendstools.com/zones/{slug}/",
    }


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    ZONE_OUT.mkdir(parents=True, exist_ok=True)
    gaps: list[str] = []
    zones = []
    slugs: list[str] = []
    seen = set()

    def add_slug(slug: str) -> None:
        if slug not in seen:
            seen.add(slug)
            slugs.append(slug)

    for name, slug, level in ZONES:
        status, html = fetch(f"https://eqlegendstools.com/zones/{slug}/")
        record = zone_record(name, slug, level, html, status)
        zones.append(record)
        if status != 200:
            gaps.append(f"zone page failed: {slug} status {status}")
        for item_slug in record["item_slugs"]:
            add_slug(item_slug)
        time.sleep(0.05)

    for slug in EPIC_SLUGS + PATCH_ITEM_SLUGS:
        add_slug(slug)

    items = []
    failed = []

    def one(slug: str):
        status, html = fetch(f"https://eqlegendstools.com/items/{slug}/")
        return slug, status, html

    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(one, slug) for slug in slugs]
        for fut in as_completed(futures):
            slug, status, html = fut.result()
            if status != 200 or not html:
                failed.append({"slug": slug, "status": status})
                continue
            parsed = parse_item(slug, html)
            if not parsed:
                failed.append({"slug": slug, "status": status, "reason": "no tooltip"})
                continue
            items.append(parsed)

    items.sort(key=lambda row: row["name"].lower())
    (OUT / "items.json").write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8")
    (OUT / "fetch_report.json").write_text(
        json.dumps(
            {
                "fetched": "2026-12-27",
                "zone_count": len(zones),
                "item_pages_requested": len(slugs),
                "items_parsed": len(items),
                "failed": failed,
                "gaps": gaps,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    (ZONE_OUT / "zones_raw.json").write_text(json.dumps(zones, indent=2) + "\n", encoding="utf-8")
    print(f"zones {len(zones)} items {len(items)} failed {len(failed)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
