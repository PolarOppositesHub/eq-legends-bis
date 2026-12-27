#!/usr/bin/env python3
"""Second pass: keep item-index pages whose sourced drop or quest is Kunark."""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from fetch_kunark_catalog import EPIC_SLUGS, fetch, parse_item

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "packaging" / "item-updates" / "2026-12-kunark"
KUNARK = (
    "field of bone", "swamp of no hope", "lake of ill omen", "kurn", "cabilis",
    "overthere", "timorous", "warslik", "firiona", "tomar", "dalnir", "frontier",
    "nurga", "kaesora", "droga", "emerald jungle", "dreadlands", "trakanon",
    "burning wood", "city of mist", "karnor", "charasis", "howling stones",
    "skyfire", "chardok", "sebilis", "veeshan", "kunark", "epic",
)


def index_slugs() -> list[str]:
    status, html = fetch("https://eqlegendstools.com/items/")
    if status != 200:
        raise SystemExit(f"item index status {status}")
    slugs = []
    seen = set()
    for slug in re.findall(r'href="/items/([^"/]+)/"', html):
        if slug in seen or slug in {"weapons", "gear"}:
            continue
        seen.add(slug)
        slugs.append(slug)
    return slugs


def kunark_item(row: dict) -> bool:
    blob = " ".join(
        [
            str(row.get("source") or ""),
            str(row.get("sourceZone") or ""),
            " ".join(row.get("tooltipLines") or []),
        ]
    ).casefold()
    return any(token in blob for token in KUNARK)


def fetch_retry(slug: str) -> tuple[str, int, str]:
    url = f"https://eqlegendstools.com/items/{slug}/"
    for attempt in range(4):
        status, html = fetch(url)
        if status != 429:
            return slug, status, html
        time.sleep(1.5 * (attempt + 1))
    return slug, 429, ""


def main() -> int:
    existing = json.loads((OUT / "items.json").read_text(encoding="utf-8"))
    have = {row.get("slug") for row in existing}
    slugs = index_slugs()
    extra = [
        "claw-of-the-savage-spirit-primary",
        "claw-of-the-savage-spirit-secondary",
        "handmaidens-wristwraps",
        "handmaidens-earring",
    ]
    wanted = []
    seen = set(have)
    for slug in slugs + extra + EPIC_SLUGS:
        if slug not in seen:
            seen.add(slug)
            wanted.append(slug)
    added = []
    failed = []
    scanned = 0
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(fetch_retry, slug) for slug in wanted]
        for fut in as_completed(futures):
            slug, status, html = fut.result()
            scanned += 1
            if status != 200 or not html:
                failed.append({"slug": slug, "status": status})
                continue
            parsed = parse_item(slug, html)
            if not parsed:
                failed.append({"slug": slug, "status": status, "reason": "no tooltip"})
                continue
            if slug in extra or kunark_item(parsed):
                added.append(parsed)
    by_slug = {row["slug"]: row for row in existing}
    for row in added:
        by_slug[row["slug"]] = row
    items = sorted(by_slug.values(), key=lambda row: str(row.get("name") or "").lower())
    (OUT / "items.json").write_text(json.dumps(items, indent=2) + "\n", encoding="utf-8")
    report = {
        "index_slugs": len(slugs),
        "requested_new": len(wanted),
        "added_or_replaced": len(added),
        "items_total": len(items),
        "failed": failed,
    }
    (OUT / "index_pass_report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in report if k != "failed"}))
    print("failed", len(failed))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
