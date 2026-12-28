#!/usr/bin/env python3
"""Copy tooltip-flags from eqlegendstools item pages onto catalog rows.

Flags are read from the page. A page that does not load leaves the stored
flags unchanged. Nothing is inferred.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from html import unescape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DECODED = ROOT / "desktop" / "resources" / "data" / "decoded"
UA = "EQLegendsBiS/1.1.21 (catalog flag refresh; sourced pages only)"


def fetch(url: str) -> tuple[int, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "text/html"})
    try:
        with urllib.request.urlopen(req, timeout=40) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as exc:
        return exc.code, ""
    except Exception:
        return 0, ""


def slug_of(row: dict) -> str:
    for key in ("sourceHref", "sourceUrl", "url"):
        text = str(row.get(key) or "")
        match = re.search(r"/items/([^/]+)/?", text)
        if match:
            return match.group(1)
    name = str(row.get("name") or "")
    slug = name.strip().lower().replace("`", "").replace("'", "")
    slug = re.sub(r"[^a-z0-9]+", "-", slug).strip("-")
    return slug


def page_flags(html: str) -> str:
    match = re.search(r'class="tooltip-flags"[^>]*>(.*?)</p>', html, re.S)
    if not match:
        return ""
    return unescape(re.sub(r"<[^>]+>", "", match.group(1))).strip()


def main() -> int:
    aggregate = json.loads((DECODED / "aggregate.json").read_text(encoding="utf-8"))
    wanted = []
    for row in aggregate:
        flags = row.get("flags")
        empty = flags in (None, "", []) or (isinstance(flags, list) and not any(str(x).strip() for x in flags))
        if empty:
            wanted.append(row)
    print(f"empty flags {len(wanted)}")

    def one(row):
        slug = slug_of(row)
        for attempt in range(4):
            status, html = fetch(f"https://eqlegendstools.com/items/{slug}/")
            if status != 429:
                return row.get("name"), slug, status, page_flags(html) if status == 200 else ""
            time.sleep(1.2 * (attempt + 1))
        return row.get("name"), slug, 429, ""

    found = {}
    failed = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        futs = [pool.submit(one, row) for row in wanted]
        for fut in as_completed(futs):
            name, slug, status, flags = fut.result()
            if status != 200:
                failed.append({"name": name, "slug": slug, "status": status})
                continue
            if flags:
                found[name] = flags

    updated = 0
    for row in aggregate:
        flags = found.get(row.get("name"))
        if flags:
            row["flags"] = flags
            updated += 1
    (DECODED / "aggregate.json").write_text(json.dumps(aggregate, indent=2) + "\n", encoding="utf-8")

    flat_updated = 0
    for path in sorted(DECODED.glob("flat_*.json")):
        rows = json.loads(path.read_text(encoding="utf-8"))
        dirty = False
        for row in rows:
            flags = found.get(row.get("name"))
            if flags and row.get("flags") != flags:
                row["flags"] = flags
                dirty = True
                flat_updated += 1
        if dirty:
            path.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")

    report = {
        "fetched": "2026-12-28",
        "requested": len(wanted),
        "flags_found": len(found),
        "aggregate_updated": updated,
        "flat_updated": flat_updated,
        "failed": failed,
    }
    out = ROOT / "packaging" / "item-updates" / "2026-12-audit" / "flags_report.json"
    out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in report if k != "failed"}))
    print("failed", len(failed))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
