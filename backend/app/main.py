"""EQ Legends BiS + build-sim FastAPI - engine-backed, UI-compatible."""
from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import engine
from . import inventory as inventory_mod
from . import zones as zones_mod
from . import item_catalog as item_catalog_mod
from .races import get_races_payload

from .paths import APP_ROOT, decoded_dir, frontend_dist, legends_root, packaged_mode, xlsx_dir
from .parser.api import busy_response as parser_busy_response
from .parser.api import router as parser_router
from .currencies_api import router as currencies_router
from .requirements_api import router as requirements_router
from .sync_api import router as sync_router
from .parser.service import ParserBusy
from .version import __version__

LEGENDS = legends_root()
FRONTEND_DIST = frontend_dist()

app = FastAPI(title="EQ Legends BiS + Build Sim", version=__version__)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class BisRequest(BaseModel):
    classes: list[str] = Field(default_factory=list)
    mode: str = "priority"
    priority_stat: str = "INT"
    primary_stats: list[str] = Field(default_factory=list)
    secondary_stats: list[str] = Field(default_factory=list)
    tertiary_stats: list[str] = Field(default_factory=list)
    maximize_hp_regen: bool = False
    alts: int = 5
    upgrade: int = 10
    usable_by: str = "any"  # weapons/gear: any selected class (union)
    prefer_ranged_damage: bool = True
    character_level: int = 55
    # When set, BiS is re-ranked from these owned names. upgrade is the copy's +N, or null.
    owned_items: list[dict[str, Any]] | None = None


class SimulateRequest(BaseModel):
    classes: list[str] = Field(default_factory=list)
    race: str | None = "Human"
    upgrade: int = 10
    # Per-slot enchant overrides (0..10). Missing slots use ``upgrade``.
    slot_upgrades: dict[str, int] = Field(default_factory=dict)
    character_level: int | None = 55
    equipment: dict[str, Any] = Field(default_factory=dict)
    slots: dict[str, Any] | None = None
    equipped: dict[str, Any] | None = None
    # Cast Buffs: off | quick (max lines for trio) | manual
    cast_buffs: str = "off"
    active_buff_ids: list[str] = Field(default_factory=list)
    assume_max_aas: bool = True


class ExportRequest(BaseModel):
    classes: list[str] = Field(default_factory=list)


class InventoryParseRequest(BaseModel):
    text: str = ""


class UpgradeSuggestRequest(BaseModel):
    classes: list[str] = Field(default_factory=list)
    equipment: dict[str, Any] = Field(default_factory=dict)
    upgrade: int = 10
    slot_upgrades: dict[str, int] = Field(default_factory=dict)
    character_level: int = 55
    prefer_ranged_damage: bool = True
    inventory_text: str | None = None
    mode: str = "ai"
    primary_stats: list[str] = Field(default_factory=list)
    secondary_stats: list[str] = Field(default_factory=list)
    tertiary_stats: list[str] = Field(default_factory=list)
    maximize_hp_regen: bool = False
    priority_stat: str = "HP"
    fetch_quest_guides: bool = True


def _norm_classes(classes: list[str] | None, *, allow_empty: bool = True) -> list[str]:
    """Normalize class names. Empty list is allowed (UI starts with no selection).
    Does NOT force DEFAULT_TRIO into API responses / UI."""
    cleaned = []
    for c in classes or []:
        c = (c or "").strip()
        match = next((a for a in engine.ALL_CLASSES if a.lower() == c.lower()), None)
        if match and match not in cleaned:
            cleaned.append(match)
    if not cleaned and not allow_empty:
        raise HTTPException(400, "Select at least one class (up to 3)")
    if len(cleaned) > 3:
        raise HTTPException(400, "Select at most 3 classes")
    return cleaned


def _equipment_map(body: SimulateRequest) -> dict[str, str]:
    raw: dict[str, str] = {}
    for src in (body.equipment, body.slots, body.equipped):
        for k, v in (src or {}).items():
            if v is None or v == "":
                continue
            name = v.get("name") if isinstance(v, dict) else str(v)
            if name:
                raw[str(k).upper()] = name
    return raw


@app.get("/api/health")
def health():
    """Liveness for Electron. Includes instance nonce so the shell can reject foreign APIs."""
    return {
        "ok": True,
        "version": __version__,
        "instance": os.environ.get("EQ_INSTANCE_NONCE") or "",
    }


@app.get("/api/meta")
def meta():
    return engine.meta_payload()


@app.get("/api/classes")
def get_classes():
    m = engine.meta_payload()
    return {
        "classes": m["classes"],
        "default_trio": m["default_trio"],
        "ui_default_classes": m.get("ui_default_classes") or [],
        "priority_stats": m["priority_stats"],
        "slots": m["slots"],
        "planner_slots": m["slots"],
        "modes": m.get("modes") or [
            {"id": "priority", "label": "Priority Stat"},
            {"id": "max", "label": "Max All Stats"},
            {"id": "ai", "label": "AI Choice"},
        ],
        "haste_note": m["haste_rule"],
        "notes": {
            "haste": m["haste_rule"],
            "weapons": m.get("weapon_rule") or "Weapons ranked by ratio (any selected class).",
            "scoring": m.get("scoring") or {},
        },
        "races": m["races"],
        "class_roles": m.get("class_roles"),
        "upgrade_levels": m["upgrade_levels"],
        "character_levels": m.get("character_levels") or list(range(1, 56)),
        "prefer_ranged_damage_default": m.get("prefer_ranged_damage_default", True),
        "catalog_weapons": m["catalog_weapons"],
        "version": m.get("version") or __version__,
        "scoring": m.get("scoring"),
    }


@app.get("/api/races")
def get_races():
    return get_races_payload()


@app.post("/api/bis")
def post_bis(body: BisRequest):
    classes = _norm_classes(body.classes, allow_empty=True)
    if not classes:
        raise HTTPException(400, "Select at least one class (up to 3)")
    try:
        level = max(1, min(55, int(body.character_level or 55)))
        return engine.recommend_bis(
            classes,
            mode=body.mode,
            priority_stat=body.priority_stat,
            alts=body.alts,
            upgrade=body.upgrade,
            prefer_ranged_damage=body.prefer_ranged_damage,
            character_level=level,
            primary_stats=body.primary_stats,
            secondary_stats=body.secondary_stats,
            tertiary_stats=body.tertiary_stats,
            maximize_hp_regen=bool(body.maximize_hp_regen),
            owned_items=body.owned_items,
        )
    except AssertionError as e:
        raise HTTPException(500, f"BiS haste assertion failed: {e}") from e
    except Exception as e:
        raise HTTPException(500, f"BiS failed: {e}") from e


@app.get("/api/priority-defaults")
def api_priority_defaults(classes: Optional[list[str]] = Query(default=None)):
    """Suggested primary/secondary/tertiary priority stats for the selected trio."""
    cls_list: list[str] = []
    for entry in classes or []:
        for part in str(entry).split(","):
            part = part.strip()
            if part:
                cls_list.append(part)
    cleaned = _norm_classes(cls_list, allow_empty=True)
    from . import class_roles as cr
    tiers = cr.trio_default_priority_tiers(cleaned)
    return {
        "classes": cleaned,
        "primary_stats": tiers["primary"],
        "secondary_stats": tiers["secondary"],
        "tertiary_stats": tiers["tertiary"],
        "note": "Defaults from races.json classStats ranking across the trio; user may override.",
    }


@app.get("/api/item-search")
def api_item_search(
    q: str = Query(default=""),
    slot: Optional[str] = Query(default=None),
    type: Optional[str] = Query(default=None),
    usable_class: Optional[str] = Query(default=None),
    usable_classes: Optional[str] = Query(default=None),
    usable_match: Optional[str] = Query(default=None),
    compare_level: int = Query(default=0, ge=0, le=11),
    stat: Optional[str] = Query(default=None),
    stat_min: Optional[float] = Query(default=None),
    ratio_min: Optional[float] = Query(default=None),
    sort: Optional[str] = Query(default=None),
    sort_dir: Optional[str] = Query(default=None),
    sort2: Optional[str] = Query(default=None),
    sort2_dir: Optional[str] = Query(default=None),
    sort3: Optional[str] = Query(default=None),
    sort3_dir: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
):
    """Search all game items: eqlegendstools decoded union + every eqlwiki item name."""
    try:
        return item_catalog_mod.search_items(
            q,
            slot=slot,
            type_name=type,
            usable_class=usable_class,
            usable_classes=usable_classes,
            usable_match=usable_match,
            compare_level=compare_level,
            stat=stat,
            stat_min=stat_min,
            ratio_min=ratio_min,
            sort=sort,
            sort_dir=sort_dir,
            sort2=sort2,
            sort2_dir=sort2_dir,
            sort3=sort3,
            sort3_dir=sort3_dir,
            limit=limit,
            offset=offset,
        )
    except Exception as e:
        return {
            "total": 0,
            "offset": offset,
            "limit": limit,
            "query": q or "",
            "slot": str(slot).upper() if isinstance(slot, str) and slot else None,
            "items": [],
            "catalog_size": 0,
            "warning": f"item search failed: {e}",
        }


@app.get("/api/item-detail")
def api_item_detail(name: str = Query(...)):
    it = item_catalog_mod.get_item_by_name(name)
    if not it:
        raise HTTPException(404, f"Item not found: {name}")
    # Best-effort icon fetch/cache (non-fatal if wiki unavailable)
    try:
        img = item_catalog_mod.ensure_item_image(name, fetch=True)
        it = {**it, "image": img}
    except Exception as e:
        it = {**it, "image": {"error": str(e)}}
    return it


@app.get("/api/item-image")
def api_item_image(name: str = Query(...), fetch: bool = Query(default=True)):
    """Serve cached item icon; optionally look up on eqlwiki and save."""
    info = item_catalog_mod.ensure_item_image(name, fetch=fetch)
    path = item_catalog_mod.local_image_path(name)
    if path and path.is_file():
        return FileResponse(path)
    raise HTTPException(404, info.get("error") or f"No image for {name}")


@app.post("/api/item-image/ensure")
def api_ensure_item_image(name: str = Query(...)):
    return item_catalog_mod.ensure_item_image(name, fetch=True)


@app.get("/api/spell-icon")
def api_spell_icon(name: str = Query(...)):
    """Serve bundled Quick Buff / Cast Buff spell icons (eqlegendstools spellicons)."""
    from . import spell_buffs as sb

    path = sb.resolve_spell_icon(name)
    if path and path.is_file():
        return FileResponse(path)
    raise HTTPException(404, f"No spell icon for {name}")


@app.get("/api/items")
def get_items(
    classes: Optional[list[str]] = Query(default=None),
    c1: Optional[str] = Query(default=None),
    c2: Optional[str] = Query(default=None),
    c3: Optional[str] = Query(default=None),
    mode: str = Query(default="priority"),
    stat: str = Query(default="HP"),
    upgrade: int = Query(default=10),
    slot: Optional[str] = Query(default=None),
    q: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=500),
    usable_by: str = Query(default="any"),
    prefer_ranged: Optional[bool] = Query(default=True),
    prefer_ranged_damage: Optional[bool] = Query(default=None),
    character_level: int = Query(default=55, ge=1, le=55),
    include_loadout: bool = Query(default=False),
):
    cls_list: list[str] = []
    if classes:
        # Accept repeated ?classes=A&classes=B or a single comma-separated value
        for entry in classes:
            for part in str(entry).split(","):
                part = part.strip()
                if part:
                    cls_list.append(part)
    else:
        for c in (c1, c2, c3):
            if c:
                cls_list.append(c)
    cls = _norm_classes(cls_list, allow_empty=True)
    if not cls:
        raise HTTPException(400, "Select at least one class (up to 3)")

    prefer = prefer_ranged_damage if prefer_ranged_damage is not None else (
        True if prefer_ranged is None else prefer_ranged
    )

    if slot:
        items = engine.items_for_slot(
            cls,
            slot=slot,
            q=q,
            upgrade=upgrade,
            prefer_ranged_damage=bool(prefer),
        )[:limit]
        return {
            "classes": cls,
            "slot": slot.upper(),
            "upgrade": upgrade,
            "prefer_ranged_damage": bool(prefer),
            "items": items,
            "count": len(items),
        }

    mode_l = "max" if mode in ("max", "max_all", "weapons") else "priority"
    bis = engine.recommend_bis(
        cls,
        mode=mode_l,
        priority_stat=stat,
        alts=min(8, limit),
        upgrade=upgrade,
        prefer_ranged_damage=bool(prefer),
        character_level=character_level or 55,
    )
    by_slot: dict[str, list] = {}
    for row in bis["slots"]:
        s = row["slot"]
        primary = {k: v for k, v in row.items() if k != "alts"}
        by_slot[s] = [primary] + (row.get("alts") or [])[: max(0, limit - 1)]
    out: dict[str, Any] = {
        "classes": cls,
        "mode": mode,
        "stat": bis.get("priority_stat_key"),
        "upgrade": upgrade,
        "usable_by": usable_by,
        "prefer_ranged_damage": bool(prefer),
        "pool_size": bis["pool_size"],
        "by_slot": by_slot,
        "recommended": {r["slot"]: r for r in bis["slots"] if r.get("name")},
        "recommended_haste_items": bis.get("haste_in_loadout") or [],
        "recommended_haste_ok": len(bis.get("haste_in_loadout") or []) <= 1,
    }
    if include_loadout:
        out["suggested_loadout"] = out["recommended"]
    return out


@app.get("/api/items/{item_key:path}")
def item_detail(item_key: str):
    pool = engine.build_pool_for_classes(list(engine.DEFAULT_TRIO), mode="any")
    item = engine.get_item_by_name(pool, item_key.replace("%20", " ").replace("+", " "))
    if not item:
        raise HTTPException(404, f"Item not found: {item_key}")
    return engine._public_item(item, 10)


@app.post("/api/simulate")
def post_simulate(body: SimulateRequest):
    classes = _norm_classes(body.classes, allow_empty=True)
    if not classes:
        raise HTTPException(400, "Select at least one class (up to 3)")
    equipment = _equipment_map(body)
    try:
        level = None if body.character_level is None else max(1, min(55, int(body.character_level)))
        return engine.simulate(
            classes,
            body.race,
            equipment,
            upgrade=body.upgrade,
            character_level=level if level is not None else 55,
            cast_buffs=body.cast_buffs or "off",
            active_buff_ids=list(body.active_buff_ids or []),
            assume_max_aas=bool(body.assume_max_aas),
            slot_upgrades=dict(body.slot_upgrades or {}),
        )
    except Exception as e:
        raise HTTPException(500, f"Simulate failed: {e}") from e


@app.get("/api/spell-buffs")
def api_spell_buffs(
    classes: Optional[list[str]] = Query(default=None),
    character_level: int = Query(default=55, ge=1, le=55),
):
    """Buff catalog filtered to selected trio classes at character_level."""
    from . import spell_buffs as sb

    cls_list: list[str] = []
    for entry in classes or []:
        for part in str(entry).split(","):
            part = part.strip()
            if part:
                cls_list.append(part)
    cleaned = _norm_classes(cls_list, allow_empty=True)
    return sb.cast_buffs_payload(
        cleaned,
        mode="off",
        character_level=character_level,
    )



@app.get("/api/stances")
def api_stances():
    """Sourced Kunark stances, invocations, and Artes. Not a combat score."""
    from .paths import APP_ROOT
    candidates = [
        APP_ROOT / "data" / "stances_artes.json",
        APP_ROOT / "resources" / "data" / "stances_artes.json",
        APP_ROOT / "desktop" / "resources" / "data" / "stances_artes.json",
    ]
    for path in candidates:
        if path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
    return {"artes": [], "kunark_stances": [], "kunark_invocations": [], "note": "Stance data is not packaged."}


@app.get("/api/zones")
def api_list_zones():
    return {
        "zones": zones_mod.list_zones(),
        "count": len(zones_mod.list_zones()),
        "research_dir": str(zones_mod.zone_research_dir()),
    }


@app.get("/api/zones/{name}")
def api_get_zone(name: str, drops_mobs: Optional[str] = Query(default=None)):
    if drops_mobs is not None:
        return zones_mod.zone_detail_for_item(name, drops_mobs)
    z = zones_mod.get_zone(name)
    if not z:
        raise HTTPException(404, f"Zone not in zone-research: {name}")
    return z


@app.get("/api/zone-detail")
def api_zone_detail(
    zone: str = Query(...),
    drops_mobs: str = Query(default=""),
):
    return zones_mod.zone_detail_for_item(zone, drops_mobs)


@app.post("/api/inventory/parse")
def api_inventory_parse(body: InventoryParseRequest):
    if not (body.text or "").strip():
        raise HTTPException(400, "Provide Inventory.txt contents in text")
    try:
        return inventory_mod.parse_inventory_tsv(body.text)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/inventory/import")
def api_inventory_import(body: InventoryParseRequest):
    """Alias for parse — UI/desktop call this after file picker reads Inventory.txt."""
    if not (body.text or "").strip():
        raise HTTPException(
            400,
            "Provide Inventory.txt contents in text. "
            "Use Inventory.txt from in-game /outputfile inventory "
            "(not inventory.exe or other binaries).",
        )
    try:
        parsed = inventory_mod.parse_inventory_tsv(body.text)
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:
        return {
            "ok": False,
            "equipment": {},
            "upgrade_hints": {},
            "worn": [],
            "rows": [],
            "keyring": [],
            "unknown_rows": [],
            "motes": [],
            "void_touched": {},
            "wind_runes": [],
            "all_items": [],
            "unmatched": [],
            "unmatched_count": 0,
            "skipped_count": 0,
            "skipped": [],
            "warnings": [f"inventory import failed: {e}"],
            "note": "Import failed; check Inventory.txt from /outputfile inventory.",
        }
    return {
        "ok": True,
        "equipment": parsed.get("equipment") or {},
        "upgrade_hints": parsed.get("upgrade_hints") or {},
        "worn": parsed.get("worn") or [],
        "rows": parsed.get("rows") or [],
        "keyring": parsed.get("keyring") or [],
        "unknown_rows": parsed.get("unknown_rows") or [],
        "motes": parsed.get("motes") or [],
        "void_touched": parsed.get("void_touched") or {},
        "wind_runes": parsed.get("wind_runes") or [],
        "character": parsed.get("character"),
        "server": parsed.get("server"),
        "file_name": parsed.get("file_name"),
        "file_mtime": parsed.get("file_mtime"),
        "imported_at": parsed.get("imported_at"),
        "all_items": parsed.get("all_items") or [],
        "unmatched": parsed.get("unmatched") or [],
        "unmatched_count": parsed.get("unmatched_count", 0),
        "skipped_count": parsed.get("skipped_count", 0),
        "skipped": parsed.get("skipped") or [],
        "catalog_coverage": parsed.get("catalog_coverage") or {},
        "warnings": parsed.get("warnings") or [],
        "note": parsed.get("note") or "",
    }


@app.post("/api/inventory/upgrade-suggestions")
def api_upgrade_suggestions(body: UpgradeSuggestRequest):
    classes = _norm_classes(body.classes, allow_empty=True)
    if not classes:
        raise HTTPException(400, "Select at least one class (up to 3)")
    equipment = dict(body.equipment or {})
    parsed = None
    if body.inventory_text:
        try:
            parsed = inventory_mod.parse_inventory_tsv(body.inventory_text)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        equipment = {**equipment, **(parsed.get("equipment") or {})}
    level = max(1, min(55, int(body.character_level or 55)))
    try:
        out = inventory_mod.suggest_upgrades(
            classes,
            equipment,
            upgrade=max(0, min(11, int(body.upgrade))),
            slot_upgrades=dict(body.slot_upgrades or {}),
            character_level=level,
            prefer_ranged_damage=bool(body.prefer_ranged_damage),
            mode=body.mode or "ai",
            priority_stat=body.priority_stat or "HP",
            primary_stats=body.primary_stats,
            secondary_stats=body.secondary_stats,
            tertiary_stats=body.tertiary_stats,
            maximize_hp_regen=bool(body.maximize_hp_regen),
            fetch_quest_guides=bool(body.fetch_quest_guides),
        )
    except Exception as e:
        # Never 500 the UI after inventory import — return empty suggestions with note
        out = {
            "suggestions": [],
            "equipment_compare": [],
            "bis_summary": None,
            "equipment": {str(k).upper(): v for k, v in (equipment or {}).items() if v},
            "error": f"Upgrade suggestions unavailable: {e}",
            "note": (
                "Quest wiki / zone research failures should not block this; "
                "retry after selecting classes. No invented stats."
            ),
        }
    if parsed is not None:
        out["parsed"] = {
            "equipment": parsed.get("equipment"),
            "upgrade_hints": parsed.get("upgrade_hints"),
            "worn_count": len(parsed.get("worn") or []),
            "skipped_count": parsed.get("skipped_count"),
        }
    return out


@app.get("/api/quest-guide")
def api_quest_guide(name: str = Query(...), fetch: bool = Query(default=True)):
    """Quest steps from cache/eqlwiki for a quest name (never invented)."""
    from . import quest_guides as qg
    return qg.ensure_quest_guide(name, fetch=fetch)


@app.get("/api/mobs")
def api_mobs(
    q: str = Query(default=""),
    kind: Optional[str] = Query(default=None),
    era: Optional[str] = Query(default=None),
    limit: int = Query(default=120, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    """Mobs hub index — eqlwiki NPC categories (raid / mini boss / named / standard) + era tags."""
    from . import mob_hub as mh
    try:
        return mh.search_mobs(q, kind=kind, era=era, limit=limit, offset=offset)
    except Exception as e:
        return {
            "total": 0,
            "offset": offset,
            "limit": limit,
            "query": q or "",
            "kind": kind or "all",
            "era": era or "all",
            "mobs": [],
            "catalog_size": 0,
            "counts": {},
            "kinds": [],
            "eras": [],
            "warning": f"mob list unavailable: {e}",
        }


class MobDetailRequest(BaseModel):
    name: str
    fetch: bool = True


@app.post("/api/mob-detail")
def api_mob_detail(body: MobDetailRequest):
    """Mobs hub detail: eqlwiki Known Loot union catalog drop reverse-index."""
    from . import mob_hub as mh
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(400, "Provide a mob name")
    try:
        return mh.mob_detail(name, fetch=bool(body.fetch))
    except Exception as e:
        return {
            "name": name,
            "kinds": [],
            "kind_labels": [],
            "fields": {},
            "drops": [],
            "drop_count": 0,
            "error": f"mob detail unavailable: {e}",
            "note": "Local catalog lookup failed. No invented mob stats.",
        }


@app.get("/api/keep-advisor")
def api_keep_advisor(
    q: str = Query(default=""),
    limit: int = Query(default=12, ge=1, le=40),
):
    """Lookup one item, or search the bundled Epic dataset."""
    from . import keep_advisor as ka
    if (q or "").strip():
        return ka.lookup(q, limit=limit)
    return ka.class_list()


@app.get("/api/keep-advisor/classes")
def api_keep_advisor_classes():
    from . import keep_advisor as ka
    return ka.class_list()


@app.get("/api/keep-advisor/class")
def api_keep_advisor_class(name: str = Query(...)):
    from . import keep_advisor as ka
    payload = ka.class_items(name)
    if payload.get("error"):
        raise HTTPException(404, payload["error"])
    return payload


@app.get("/api/keep-advisor/loot")
def api_keep_advisor_loot(
    character: str = Query(default=""),
    keep_only: bool = Query(default=False),
    limit: int = Query(default=40, ge=1, le=200),
):
    """Recent loot from parsed EQ logs, annotated with keep advice."""
    from . import keep_advisor as ka
    return ka.loot_feed(character, keep_only=keep_only, limit=limit)


class KeepAdvisorScanRequest(BaseModel):
    names: list[str] = Field(default_factory=list)


@app.post("/api/keep-advisor/scan")
def api_keep_advisor_scan(body: KeepAdvisorScanRequest):
    """Check names from an imported inventory file. Does not read the game."""
    from . import keep_advisor as ka
    return ka.scan_names(body.names or [])


@app.get("/api/quests")
def api_quests(
    q: str = Query(default=""),
    limit: int = Query(default=200, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
):
    """Quest Hub index — names from decoded catalog rewardFromQuests / quest_source."""
    from . import quest_hub as qh
    try:
        return qh.search_quests(q, limit=limit, offset=offset)
    except Exception as e:
        return {
            "total": 0,
            "offset": offset,
            "limit": limit,
            "query": q or "",
            "quests": [],
            "catalog_size": 0,
            "warning": f"quest list unavailable: {e}",
        }


class QuestDetailRequest(BaseModel):
    name: str
    fetch: bool = True
    # Imported inventory rows or names for ownership check against components.
    inventory_items: list[Any] = Field(default_factory=list)
    # Enchant level for reward item stats (+0..+10). Full stats_by_upgrade is also returned.
    upgrade: int = Field(default=0, ge=0, le=11)


@app.post("/api/quest-detail")
def api_quest_detail(body: QuestDetailRequest):
    """Quest Hub detail: guide + rewards + prerequisites + inventory ownership."""
    from . import quest_hub as qh
    name = (body.name or "").strip()
    if not name:
        raise HTTPException(400, "Provide a quest name")
    try:
        return qh.quest_detail(
            name,
            fetch=bool(body.fetch),
            inventory_items=list(body.inventory_items or []),
            upgrade=int(body.upgrade),
        )
    except Exception as e:
        return {
            "quest": name,
            "steps": [],
            "components": [],
            "prerequisites": [],
            "rewards": [],
            "error": f"quest detail unavailable: {e}",
            "note": "No invented steps.",
        }


@app.get("/api/help/inventory")
def api_help_inventory():
    """Serve HELP_BUTTON.md content from data/ or frontend/public."""
    for cand in (
        APP_ROOT / "data" / "HELP_BUTTON.md",
        APP_ROOT / "frontend" / "public" / "HELP_BUTTON.md",
        APP_ROOT / "data" / "log-research" / "HELP_BUTTON.md",
        Path("/workspace/eq-legends/log-research/HELP_BUTTON.md"),
    ):
        if cand.exists():
            return {"markdown": cand.read_text(encoding="utf-8"), "path": str(cand)}
    raise HTTPException(404, "HELP_BUTTON.md not found")


@app.post("/api/export/xlsx")
def export_xlsx(body: ExportRequest | None = None):
    classes = _norm_classes(body.classes if body else None, allow_empty=True)
    if not classes:
        classes = list(engine.DEFAULT_TRIO)  # export convenience only — not UI default
    helper = APP_ROOT / "scripts" / "run_planner_export.py"
    venv_py = APP_ROOT / ".venv" / "bin" / "python"
    py = str(venv_py) if venv_py.exists() else sys.executable
    cmd = [py, str(helper), *classes] if helper.exists() else [py, str(LEGENDS / "build_planner.py")]
    try:
        export_cwd = str(LEGENDS) if (LEGENDS / "build_planner.py").exists() else str(APP_ROOT)
        proc = subprocess.run(cmd, cwd=export_cwd, capture_output=True, text=True, timeout=300)
    except subprocess.TimeoutExpired as e:
        raise HTTPException(504, f"Export timed out: {e}") from e
    xlsx = xlsx_dir() / "EQ_Legends_BiS.xlsx"
    return {
        "ok": proc.returncode == 0,
        "path": str(xlsx) if xlsx.exists() else None,
        "classes": classes,
        "returncode": proc.returncode,
        "stdout_tail": (proc.stdout or "")[-2000:],
        "stderr_tail": (proc.stderr or "")[-1500:],
        "download": "/api/export/xlsx/file" if xlsx.exists() else None,
        "outputs": {
            "xlsx": str(xlsx) if xlsx.exists() else None,
            "xlsx_fixed": str(xlsx_dir() / "EQ_Legends_BiS_fixed.xlsx")
            if (xlsx_dir() / "EQ_Legends_BiS_fixed.xlsx").exists()
            else None,
            "xlsx_size": xlsx.stat().st_size if xlsx.exists() else None,
        },
    }


@app.get("/api/export/xlsx/file")
def download_xlsx():
    xlsx = xlsx_dir() / "EQ_Legends_BiS.xlsx"
    if not xlsx.exists():
        raise HTTPException(404, "XLSX not found")
    return FileResponse(
        xlsx,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename="EQ_Legends_BiS.xlsx",
    )


def _mount_spa() -> None:
    """Serve built frontend when EQ_PACKAGED=1 or frontend/dist exists."""
    dist = frontend_dist()
    if not dist.exists() or not (dist / "index.html").exists():
        return
    assets = dist / "assets"
    if assets.exists():
        app.mount("/assets", StaticFiles(directory=str(assets)), name="assets")

    @app.get("/")
    def spa_index():
        # Avoid stale Electron/Chromium caches of the SPA shell after updates
        return FileResponse(
            dist / "index.html",
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
            },
        )

    @app.get("/{full_path:path}")
    def spa_fallback(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("assets/"):
            raise HTTPException(404, "Not found")
        candidate = dist / full_path
        if candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(
            dist / "index.html",
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate",
                "Pragma": "no-cache",
            },
        )


app.include_router(parser_router)
app.include_router(currencies_router)
app.include_router(requirements_router)
app.include_router(sync_router)


@app.exception_handler(ParserBusy)
async def _parser_busy(_request, exc: ParserBusy):
    # Parser reads answer 503 during a rebuild instead of holding a connection.
    return parser_busy_response(exc)

if packaged_mode() or FRONTEND_DIST.exists():
    _mount_spa()
