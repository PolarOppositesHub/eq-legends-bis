"""Keep Advisor: Epic quest lookup, catalog cross-check, and loot advice.

Reads the bundled offline Epic dataset and the decoded item catalog.
Never talks to the game client, never reads memory, and never inspects
network traffic. Live loot comes from parsed EQ log lines already stored
by the parser.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable

from .item_names import owned_name_key
from .quest_links import data_path

DATA_FILE = "epic_quest_items.json"
CLASSES = (
    "Bard",
    "Beastlord",
    "Berserker",
    "Cleric",
    "Druid",
    "Enchanter",
    "Magician",
    "Monk",
    "Necromancer",
    "Paladin",
    "Ranger",
    "Rogue",
    "Shadow Knight",
    "Shaman",
    "Warrior",
    "Wizard",
)

_FILLER = frozenset({"of", "the", "a", "an", "and", "or", "to", "for", "in", "on"})
_ARTICLE = re.compile(r"^(?:a|an)\s+", re.I)


def strip_article(name: str) -> str:
    text = (name or "").strip()
    return _ARTICLE.sub("", text).strip() or text
_NO_TRADE_RE = re.compile(r"no\s*trade|no\s*drop", re.I)
_NO_VALUE_RE = re.compile(r"no\s*value", re.I)
_LORE_RE = re.compile(r"\blore\b", re.I)


def _tokens(text: str) -> list[str]:
    key = owned_name_key(text)
    if not key:
        return []
    return [part for part in key.split() if part and part not in _FILLER]


def _match_score(query: str, name: str) -> int:
    """Higher is better. 0 means no match."""
    q = owned_name_key(query)
    n = owned_name_key(name)
    if not q or not n:
        return 0
    if q == n:
        return 100
    if n.startswith(q):
        return 90
    if q in n:
        return 80
    q_tokens = _tokens(query)
    n_tokens = set(_tokens(name))
    if q_tokens and all(tok in n or tok in n_tokens for tok in q_tokens):
        return 70
    # Compact query with punctuation stripped, e.g. "ragebr" -> Ragebringer
    compact_q = q.replace(" ", "")
    compact_n = n.replace(" ", "")
    if compact_q and compact_q in compact_n:
        return 60
    return 0


def flags_from_text(flags: str | None) -> list[str]:
    text = str(flags or "")
    out: list[str] = []
    if _NO_TRADE_RE.search(text):
        out.append("No Trade")
    if _LORE_RE.search(text):
        out.append("Lore")
    if _NO_VALUE_RE.search(text):
        out.append("No Value")
    return out


@lru_cache(maxsize=1)
def load_dataset() -> dict[str, Any]:
    path = data_path(DATA_FILE)
    if path is None:
        return {"classes": {}, "counts": {}, "item_count": 0}
    try:
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    except Exception:
        return {"classes": {}, "counts": {}, "item_count": 0}
    return data if isinstance(data, dict) else {"classes": {}, "counts": {}, "item_count": 0}


@lru_cache(maxsize=1)
def _index() -> dict[str, list[dict[str, Any]]]:
    data = load_dataset()
    by_key: dict[str, list[dict[str, Any]]] = {}
    classes = data.get("classes") or {}
    for cls, spec in classes.items():
        if not isinstance(spec, dict):
            continue
        epic = spec.get("epic") or ""
        quest = spec.get("quest") or f"{cls} Epic Quest"
        for row in spec.get("items") or []:
            if not isinstance(row, dict):
                continue
            name = (row.get("name") or "").strip()
            if not name:
                continue
            entry = {
                "name": name,
                "class": cls,
                "epic": epic,
                "quest": quest,
                "note": row.get("note") or "",
                "kind": row.get("kind") or "quest",
                "no_trade": bool(row.get("no_trade")),
                "aliases": list(row.get("aliases") or []),
                "reward": (row.get("kind") == "reward") or name in (spec.get("rewards") or []),
            }
            keys = {owned_name_key(name)}
            for alias in entry["aliases"]:
                keys.add(owned_name_key(alias))
            for key in keys:
                if not key:
                    continue
                by_key.setdefault(key, []).append(entry)
    return by_key


def _catalog_row(name: str) -> dict[str, Any] | None:
    try:
        from .item_catalog import get_item_by_name
    except Exception:
        return None
    try:
        row = get_item_by_name(name, enrich=False)
    except Exception:
        return None
    if not isinstance(row, dict) or not row.get("name"):
        return None
    if not row.get("flags"):
        try:
            from .item_catalog import _lookup_flat_item
            raw = _lookup_flat_item(name)
        except Exception:
            raw = None
        if isinstance(raw, dict) and raw.get("flags"):
            row = {**row, "flags": raw.get("flags")}
    # Wiki-only stubs without slots/classes are not catalog gear.
    slots = row.get("slots") or []
    classes = row.get("classes") or []
    if not slots and not classes and not row.get("has_stats") and not (row.get("stats_plus0") or row.get("stats")):
        # Still return flags if present.
        if not row.get("flags"):
            return None
    return row


def _catalog_search(query: str, limit: int = 8) -> list[dict[str, Any]]:
    try:
        from .item_catalog import search_items
    except Exception:
        return []
    try:
        payload = search_items(query, limit=limit)
    except Exception:
        return []
    rows = payload.get("items") if isinstance(payload, dict) else None
    return [row for row in (rows or []) if isinstance(row, dict)]


def _epic_hits_for_name(name: str) -> list[dict[str, Any]]:
    key = owned_name_key(name)
    if not key:
        return []
    hits = list(_index().get(key) or [])
    # Deduplicate class+name
    seen: set[tuple[str, str]] = set()
    out = []
    for hit in hits:
        mark = (hit["class"], owned_name_key(hit["name"]))
        if mark in seen:
            continue
        seen.add(mark)
        out.append(hit)
    return out


def _search_epic(query: str, limit: int = 12) -> list[dict[str, Any]]:
    q = (query or "").strip()
    if not q:
        return []
    scored: list[tuple[int, dict[str, Any]]] = []
    seen: set[tuple[str, str]] = set()
    data = load_dataset()
    for cls, spec in (data.get("classes") or {}).items():
        for row in spec.get("items") or []:
            name = row.get("name") or ""
            score = _match_score(q, name)
            if score <= 0:
                for alias in row.get("aliases") or []:
                    score = max(score, _match_score(q, alias))
            if score <= 0:
                continue
            mark = (cls, owned_name_key(name))
            if mark in seen:
                continue
            seen.add(mark)
            scored.append((score, {
                "name": name,
                "class": cls,
                "epic": spec.get("epic") or "",
                "quest": spec.get("quest") or "",
                "note": row.get("note") or "",
                "kind": row.get("kind") or "quest",
                "no_trade": bool(row.get("no_trade")),
                "reward": row.get("kind") == "reward",
                "score": score,
            }))
    scored.sort(key=lambda pair: (-pair[0], pair[1]["name"].lower(), pair[1]["class"]))
    return [row for _, row in scored[:limit]]


def _class_phrase(classes: Iterable[str]) -> str:
    names = [c for c in classes if c]
    if not names:
        return "Epic"
    if len(names) == 1:
        return f"{names[0]} Epic"
    if len(names) == 2:
        return f"{names[0]} / {names[1]} Epic"
    return f"{', '.join(names[:-1])} / {names[-1]} Epic"


def advise(name: str) -> dict[str, Any]:
    """Verdict for one item name."""
    label = strip_article(name or "")
    epic_hits = _epic_hits_for_name(label)
    if not epic_hits and label:
        # Exact owned-name miss: try the best epic search hit if it is exact-enough.
        searched = _search_epic(label, limit=5)
        epic_hits = [row for row in searched if row.get("score", 0) >= 100]
    catalog = _catalog_row(label) if label else None
    flag_text = (catalog or {}).get("flags") or ""
    if not flag_text and catalog:
        flag_text = " ".join(str(line) for line in (catalog.get("tooltipLines") or [])[:6])
    flags = flags_from_text(flag_text)
    if any(hit.get("no_trade") for hit in epic_hits) and "No Trade" not in flags:
        flags.append("No Trade")
    catalog_info = None
    if catalog:
        catalog_info = {
            "name": catalog.get("name") or label,
            "slots": catalog.get("slots") or [],
            "classes": catalog.get("classes") or [],
            "flags": flag_text,
            "source": catalog.get("source") or catalog.get("sourceDisplay") or "",
        }
        for flag in flags_from_text(catalog.get("flags")):
            if flag not in flags:
                flags.append(flag)

    if epic_hits:
        classes = []
        for hit in epic_hits:
            if hit["class"] not in classes:
                classes.append(hit["class"])
        notes = []
        for hit in epic_hits:
            note = (hit.get("note") or "").strip()
            if note and note not in notes:
                notes.append(note)
        verdict = f"KEEP — {_class_phrase(classes)}"
        return {
            "query": label,
            "matched_name": epic_hits[0]["name"],
            "verdict": verdict,
            "badge": "epic",
            "keep": True,
            "classes": classes,
            "epics": [
                {
                    "class": hit["class"],
                    "epic": hit["epic"],
                    "quest": hit["quest"],
                    "note": hit["note"],
                    "kind": hit["kind"],
                    "reward": bool(hit.get("reward")),
                    "item": hit["name"],
                }
                for hit in epic_hits
            ],
            "note": notes[0] if notes else "",
            "flags": flags,
            "catalog": catalog_info,
            "catalog_gear": bool(catalog_info and (catalog_info["slots"] or catalog_info["classes"])),
        }

    if catalog_info and (catalog_info["slots"] or catalog_info["classes"]):
        slot_text = ", ".join(catalog_info["slots"]) if catalog_info["slots"] else "cataloged"
        class_text = ", ".join(catalog_info["classes"]) if catalog_info["classes"] else "unknown classes"
        return {
            "query": label,
            "matched_name": catalog_info["name"],
            "verdict": "KEEP — Gear / Quest",
            "badge": "gear",
            "keep": True,
            "classes": catalog_info["classes"],
            "epics": [],
            "note": f"Cataloged gear ({slot_text}; {class_text}).",
            "flags": flags,
            "catalog": catalog_info,
            "catalog_gear": True,
        }

    related = []
    try:
        from .quest_links import related_links_for_item
        related = related_links_for_item(label) or []
    except Exception:
        related = []
    if related:
        quest_names = [str(link.get("name") or "").strip() for link in related if link.get("name")]
        quest_names = [q for q in quest_names if q]
        return {
            "query": label,
            "matched_name": label,
            "verdict": "KEEP — Gear / Quest",
            "badge": "gear",
            "keep": True,
            "classes": [],
            "epics": [],
            "note": ("Quest item: " + "; ".join(quest_names[:3])) if quest_names else "Listed as a quest item.",
            "flags": flags,
            "catalog": catalog_info,
            "catalog_gear": False,
        }

    return {
        "query": label,
        "matched_name": label or None,
        "verdict": "No Epic Match",
        "badge": "none",
        "keep": False,
        "classes": [],
        "epics": [],
        "note": "No class Epic match in the bundled dataset.",
        "flags": flags,
        "catalog": catalog_info,
        "catalog_gear": False,
    }


def lookup(query: str, limit: int = 12) -> dict[str, Any]:
    q = strip_article(query or "")
    epic_matches = _search_epic(q, limit=limit) if q else []
    catalog_matches = []
    if q:
        for row in _catalog_search(q, limit=limit):
            catalog_matches.append({
                "name": row.get("name"),
                "slots": row.get("slots") or [],
                "classes": row.get("classes") or [],
                "flags": row.get("flags") or "",
            })
    primary = advise(q) if q else None
    if primary and primary.get("badge") == "none" and epic_matches:
        # Partial query: advise the best epic hit rather than a blank miss.
        primary = advise(epic_matches[0]["name"])
        primary["query"] = q
        primary["partial"] = True
    return {
        "query": q,
        "advice": primary,
        "epic_matches": epic_matches,
        "catalog_matches": catalog_matches,
    }


def class_list() -> dict[str, Any]:
    data = load_dataset()
    rows = []
    for cls in CLASSES:
        spec = (data.get("classes") or {}).get(cls) or {}
        rows.append({
            "class": cls,
            "epic": spec.get("epic") or "",
            "quest": spec.get("quest") or "",
            "rewards": spec.get("rewards") or [],
            "item_count": len(spec.get("items") or []),
            "verified": spec.get("verified") or "",
            "source": spec.get("source") or "",
        })
    return {
        "classes": rows,
        "item_count": data.get("item_count") or sum(r["item_count"] for r in rows),
        "fetched": data.get("fetched"),
        "attribution": data.get("attribution"),
    }


def class_items(class_name: str) -> dict[str, Any]:
    wanted = (class_name or "").strip()
    data = load_dataset()
    spec = None
    for cls in CLASSES:
        if cls.casefold() == wanted.casefold():
            spec = (data.get("classes") or {}).get(cls)
            wanted = cls
            break
    if not spec:
        return {"class": wanted, "items": [], "error": "unknown class"}
    items = []
    for row in spec.get("items") or []:
        flags = ["No Trade"] if row.get("no_trade") else []
        items.append({
            "name": row.get("name"),
            "note": row.get("note") or "",
            "kind": row.get("kind") or "quest",
            "flags": flags,
        })
    return {
        "class": wanted,
        "epic": spec.get("epic"),
        "quest": spec.get("quest"),
        "rewards": spec.get("rewards") or [],
        "verified": spec.get("verified"),
        "source": spec.get("source"),
        "items": items,
    }


def annotate_loot_rows(rows: list[dict[str, Any]], keep_only: bool = False) -> list[dict[str, Any]]:
    out = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        name = row.get("item") or row.get("name") or ""
        advice = advise(str(name))
        annotated = dict(row)
        annotated["keep"] = advice
        if keep_only and not advice.get("keep"):
            continue
        if keep_only and advice.get("badge") == "none":
            continue
        out.append(annotated)
    return out


def loot_feed(character: str, *, keep_only: bool = False, limit: int = 40) -> dict[str, Any]:
    character = (character or "").strip()
    rows: list[dict[str, Any]] = []
    error = None
    if character:
        try:
            from .parser.api import get_service
            payload = get_service().dashboard_loot(character, limit=max(limit, 80))
            rows = list(payload.get("loot") or [])
        except Exception as exc:
            error = str(exc)
            rows = []
    annotated = annotate_loot_rows(rows, keep_only=keep_only)[:limit]
    return {
        "character": character,
        "filter": "keep" if keep_only else "all",
        "loot": annotated,
        "error": error,
        "source": "eq-log",
    }


def scan_names(names: Iterable[str]) -> dict[str, Any]:
    results = []
    seen = set()
    for raw in names or []:
        name = str(raw or "").strip()
        key = owned_name_key(name)
        if not key or key in seen:
            continue
        seen.add(key)
        results.append(advise(name))
    keepers = [row for row in results if row.get("keep")]
    return {
        "checked": len(results),
        "keep": keepers,
        "results": results,
        "source": "inventory-file",
    }


def match_log_loot_line(message: str) -> dict[str, Any] | None:
    """Classify one log message and advise if it is a loot line."""
    try:
        from .parser.classify import classify_message
    except Exception:
        return None
    event = classify_message(message or "")
    if not event or getattr(event, "kind", None) != "loot":
        return None
    item = getattr(event, "item", None) or ""
    advice = advise(item)
    return {
        "item": item,
        "mob": getattr(event, "mob", None),
        "advice": advice,
    }
