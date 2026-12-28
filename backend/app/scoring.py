"""Enhanced BiS scoring: multi-tier priority, class-aware max-all, AI choice, regen.

Canonical formulas used by engine via build_planner (vendor twin must stay in sync).
Item numeric stats come only from decoded JSON / tooltip-parsed regen — never invented.
"""
from __future__ import annotations

import re
from copy import deepcopy
from typing import Any

from . import ac_softcap
from . import class_roles as roles

PLANNER_SLOTS = [
    "HEAD", "FACE", "EAR1", "EAR2", "NECK", "SHOULDERS", "ARMS", "WRIST1", "WRIST2",
    "HANDS", "CHEST", "BACK", "WAIST", "LEGS", "FEET",
    "FINGER1", "FINGER2", "PRIMARY", "SECONDARY", "RANGE", "AMMO",
    "ANY1", "ANY2",
]

SLOT_ALIASES = {
    "HEAD": ["HEAD"], "FACE": ["FACE"], "EAR": ["EAR1", "EAR2"], "NECK": ["NECK"],
    "SHOULDERS": ["SHOULDERS"], "ARMS": ["ARMS"], "WRIST": ["WRIST1", "WRIST2"],
    "HANDS": ["HANDS"],
    "CHEST": ["CHEST"], "BACK": ["BACK"], "WAIST": ["WAIST"], "LEGS": ["LEGS"],
    "FEET": ["FEET"], "FINGER": ["FINGER1", "FINGER2"], "PRIMARY": ["PRIMARY"],
    "SECONDARY": ["SECONDARY"], "RANGE": ["RANGE"], "RANGED": ["RANGE"], "AMMO": ["AMMO"],
    # EQ Legends has two "Any Slot" worn slots (Inventory.txt Location: Any Slot).
    "ANY": ["ANY1", "ANY2"], "ANYSLOT": ["ANY1", "ANY2"], "CHARM": ["ANY1", "ANY2"],
}

# Paired worn slots. A lore item fills only one of the pair.
PAIRED_GROUPS = (
    ("EAR1", "EAR2"),
    ("WRIST1", "WRIST2"),
    ("FINGER1", "FINGER2"),
)
_LORE_RE = re.compile(r"\blore\b", re.I)

ANY_SLOTS = frozenset({"ANY1", "ANY2"})
WEAPON_SLOTS = frozenset({"PRIMARY", "SECONDARY", "RANGE", "AMMO"})

ATTR_KEYS = ["AC", "HP", "MANA", "STR", "STA", "AGI", "DEX", "WIS", "INT", "CHA"]
RESIST_KEYS = ["SVF", "SVC", "SVM", "SVP", "SVD", "SVV"]
OTHER_SCORE_KEYS = ATTR_KEYS + RESIST_KEYS
REGEN_KEYS = ("HP_REGEN", "MANA_REGEN", "END_REGEN")

PRIORITY_STATS = [
    ("AC", "AC"), ("HP", "HP"), ("MANA", "Mana"), ("END", "END"),
    ("STR", "STR"), ("STA", "STA"), ("AGI", "AGI"), ("DEX", "DEX"),
    ("WIS", "WIS"), ("INT", "INT"), ("CHA", "CHA"),
    ("HP_REGEN", "HP Regen"), ("MANA_REGEN", "Mana Regen"), ("END_REGEN", "End Regen"),
    ("SVF", "SV Fire"), ("SVC", "SV Cold"), ("SVM", "SV Magic"),
    ("SVP", "SV Poison"), ("SVD", "SV Disease"),
]

PRIORITY_LABELS = [lab for _, lab in PRIORITY_STATS]
LABEL_TO_KEY = {lab: key for key, lab in PRIORITY_STATS}
KEY_TO_LABEL = {key: lab for key, lab in PRIORITY_STATS}

_REGEN_RE = re.compile(r"(HP|Mana|End)\s*Regen:\s*\+?(\d+)", re.I)

# Tier multipliers for multi-stat priority mode
TIER_WEIGHTS = {"primary": 100.0, "secondary": 25.0, "tertiary": 6.0}


def num(v, default=0.0) -> float:
    if v is None or v == "":
        return default
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def positive(v: float) -> float:
    return v if v > 0 else 0.0


def parse_regen_from_text(text: str) -> dict[str, float]:
    out: dict[str, float] = {}
    for kind, val in _REGEN_RE.findall(text or ""):
        key = {"hp": "HP_REGEN", "mana": "MANA_REGEN", "end": "END_REGEN"}[kind.lower()]
        out[key] = out.get(key, 0.0) + float(val)
    return out


def enrich_stats_with_regen(item: dict) -> dict:
    """Return stats_plus10-like dict including tooltip-parsed regen keys."""
    s10 = dict(item.get("stats_plus10") or {})
    chunks: list[str] = []
    tips = item.get("tooltipLines") or []
    if isinstance(tips, list):
        chunks.extend(str(x) for x in tips)
    special = item.get("special") or []
    if isinstance(special, list):
        chunks.extend(str(x) for x in special)
    elif special:
        chunks.append(str(special))
    effect = item.get("effect")
    if effect:
        chunks.append(str(effect))
    parsed = parse_regen_from_text("\n".join(chunks))
    for k, v in parsed.items():
        if num(s10.get(k)) <= 0:
            s10[k] = v
    return s10


def _haste_raw(stats: dict | None):
    if not isinstance(stats, dict):
        return None
    for key in ("Haste", "haste", "HASTE"):
        if key in stats and stats[key] is not None:
            return stats[key]
    return None


def item_haste(item: dict, level: int = 10) -> float:
    """Worn haste at an upgrade: tooltip base + integer level.

    Official tooltip scaling is ``Haste: +(base + upgradeLevel)%``, one point
    per tier, not the AC/HP floor curve. Decoded stats_plus10.Haste copies the
    +0 tooltip, so returning that value raw is the freeze. Scoring compares
    items on the +10 column unless ``level`` is passed. If plus10 haste
    actually differs from plus0, level 10 keeps that explicit value.
    """
    if not item:
        return 0.0
    s0 = item.get("stats_plus0") or {}
    s10 = item.get("stats_plus10") or {}
    b0 = _haste_raw(s0)
    b10 = _haste_raw(s10)
    if b0 is None and b10 is None:
        # Worn haste sometimes lives only on the tooltip line.
        for line in item.get("tooltipLines") or []:
            text = str(line).strip()
            if text.lower().startswith("haste:"):
                digits = "".join(ch for ch in text.split(":", 1)[1] if ch.isdigit())
                if digits:
                    b0 = float(digits)
                    break
        if b0 is None:
            return 0.0
    lvl = max(0, min(11, int(level)))
    if lvl == 10 and b0 is not None and b10 is not None and abs(num(b0) - num(b10)) > 1e-6:
        return num(b10)
    base = b0 if b0 is not None else b10
    if lvl >= 11:
        return num(base) + 16
    return num(base) + lvl


def haste_level_of(item: dict | None) -> int:
    """Owned +N, else the planner upgrade being scored, else +10."""
    raw = (item or {}).get("owned_upgrade")
    if raw is None or raw == "":
        raw = (item or {}).get("score_upgrade")
    if raw is None or raw == "":
        return 10
    try:
        return max(0, min(11, int(raw)))
    except (TypeError, ValueError):
        return 10


def haste_bonus(item: dict) -> float:
    h = item_haste(item, haste_level_of(item))
    return h * 2.0 if h > 0 else 0.0


_FOCUS_RANK = {"i": 1, "ii": 2, "iii": 3, "iv": 4, "v": 5, "vi": 6, "vii": 7, "viii": 8, "ix": 9}


def focus_bonus(item: dict | None) -> float:
    """Caster value for a sourced Focus line. Rank comes from the tooltip text."""
    if not isinstance(item, dict):
        return 0.0
    chunks = [str(item.get("effect") or "")]
    chunks.extend(str(x) for x in (item.get("tooltipLines") or []))
    best = 0
    for text in chunks:
        for match in re.finditer(r"focus(?: effect)?:\s*([^\n]+)", text, re.I):
            rank = 1
            tail = match.group(1).strip().split()
            if tail:
                rank = _FOCUS_RANK.get(tail[-1].lower().rstrip("."), 1)
            best = max(best, rank)
    return float(best * 12) if best else 0.0


def expand_slots(slot_field) -> list[str]:
    if isinstance(slot_field, list):
        parts = [str(s).strip().upper() for s in slot_field if s]
    else:
        parts = [p.strip().upper() for p in str(slot_field or "").split("/") if p.strip()]
    out = []
    for p in parts:
        out.extend(SLOT_ALIASES.get(p, []))
    seen, uniq = set(), []
    for s in out:
        if s not in seen:
            seen.add(s)
            uniq.append(s)
    return uniq


def base_slots_from_item(item: dict) -> list[str]:
    slots = item.get("slots")
    if slots:
        return [str(s).strip().upper() for s in slots if s]
    slot = str(item.get("slot") or "")
    return [p.strip().upper() for p in slot.split("/") if p.strip()]


def other_positive_sum(s10: dict, exclude_keys: set[str] | None = None) -> float:
    exclude_keys = exclude_keys or set()
    total = 0.0
    for k in OTHER_SCORE_KEYS:
        if k in exclude_keys:
            continue
        total += positive(num(s10.get(k)))
    if "END" not in exclude_keys:
        total += positive(num(s10.get("END")))
    return total


def _norm_stat_list(stats: list[str] | None) -> list[str]:
    out: list[str] = []
    for s in stats or []:
        key = roles.normalize_stat_key(s) or str(s).strip().upper()
        if key and key not in out:
            out.append(key)
    return out[:3]


def default_score_opts(
    *,
    classes: list[str] | None = None,
    primary_stats: list[str] | None = None,
    secondary_stats: list[str] | None = None,
    tertiary_stats: list[str] | None = None,
    maximize_hp_regen: bool = False,
    priority_stat: str | None = None,
    character_level: int = 55,
    combat_stability_rank: int = 3,
    physical_enhancement: bool = True,
    current_worn_ac: float | None = None,
) -> dict[str, Any]:
    classes = [c for c in (classes or []) if c]
    primary = _norm_stat_list(primary_stats)
    secondary = _norm_stat_list(secondary_stats)
    tertiary = _norm_stat_list(tertiary_stats)
    # Back-compat: single priority_stat fills primary if tiers empty
    if not primary and priority_stat:
        key = roles.normalize_stat_key(priority_stat) or priority_stat
        if key in LABEL_TO_KEY:
            key = LABEL_TO_KEY[key]
        primary = [key]
    level = max(1, min(55, int(character_level or 55)))
    softcap = ac_softcap.softcap_target(
        level,
        combat_stability_rank=combat_stability_rank,
        physical_enhancement=physical_enhancement,
    )
    return {
        "classes": classes,
        "primary_stats": primary,
        "secondary_stats": secondary,
        "tertiary_stats": tertiary,
        "maximize_hp_regen": bool(maximize_hp_regen),
        "has_tank": roles.trio_has_tank(classes),
        "uses_mana": roles.trio_uses_mana(classes),
        "attr_weights": roles.trio_primary_attr_weights(classes) if classes else {
            k: 1.5 for k in ("STR", "STA", "AGI", "DEX", "WIS", "INT", "CHA")
        },
        "roles": roles.trio_roles(classes),
        "character_level": level,
        "combat_stability_rank": max(0, min(3, int(combat_stability_rank))),
        "physical_enhancement": bool(physical_enhancement),
        "ac_softcap": softcap,
        "ac_post_cap_return": ac_softcap.best_post_cap_return(classes),
        # When set (loadout greedy), AC is valued vs remaining softcap room.
        "current_worn_ac": current_worn_ac,
    }


def _item_ac(s10: dict) -> float:
    return num(s10.get("AC"))


def max_all_stat_sum(s10: dict, opts: dict[str, Any] | None = None) -> float:
    """Class-aware Max All Stats weighting with AC soft-cap awareness.

    Hit the AA-raised soft cap first (full value under cap); overcap AC is lightly
    valued via class post-cap return so other stats compete.
    """
    opts = opts or default_score_opts()
    s10 = dict(s10)
    hp = num(s10.get("HP"))
    mana = num(s10.get("MANA"))
    ac = _item_ac(s10)
    resists = sum(num(s10.get(k)) for k in RESIST_KEYS)
    end = num(s10.get("END"))
    attr_w = opts.get("attr_weights") or {}
    attrs = sum(num(s10.get(k)) * float(attr_w.get(k, 1.5)) for k in ("STR", "STA", "AGI", "DEX", "WIS", "INT", "CHA"))

    # Survivability without drowning attrs: HP gets the tank bump; AC uses softcap model.
    hp_w = 1.55 if opts.get("has_tank") else (0.85 if opts.get("uses_mana") else 1.0)
    if opts.get("has_tank"):
        mana_w = 0.35 if opts.get("uses_mana") else 0.05
    elif opts.get("uses_mana"):
        mana_w = 1.8
    else:
        mana_w = 0.05

    softcap = float(opts.get("ac_softcap") or ac_softcap.softcap_target(opts.get("character_level") or 55))
    post = float(opts.get("ac_post_cap_return") or ac_softcap.best_post_cap_return(opts.get("classes") or []))
    # Standalone ranking (no running loadout AC): assume ~half softcap already worn
    # so mid-build pieces still help fill, but pure AC stacks don't dominate forever.
    if opts.get("current_worn_ac") is None:
        current = softcap * 0.45
    else:
        current = float(opts.get("current_worn_ac") or 0.0)
    ac_score = ac_softcap.valued_ac(ac, current, softcap, post)

    end_w = 0.25 if opts.get("uses_mana") and not opts.get("has_tank") else 0.5
    score = hp * hp_w + mana * mana_w + ac_score + attrs + resists * 1.0 + end * end_w
    if ac < 0:
        score += ac * 3.0

    if opts.get("maximize_hp_regen"):
        score += num(s10.get("HP_REGEN")) * 40.0
    if opts.get("uses_mana"):
        score += num(s10.get("MANA_REGEN")) * 18.0
        score += focus_bonus(opts.get("_item"))
    else:
        score += num(s10.get("MANA_REGEN")) * 0.5
    score += num(s10.get("END_REGEN")) * 4.0
    return score


def score_priority_tiers(item: dict, opts: dict[str, Any]) -> tuple[float, float, str]:
    s10 = enrich_stats_with_regen(item)
    primary = opts.get("primary_stats") or []
    secondary = opts.get("secondary_stats") or []
    tertiary = opts.get("tertiary_stats") or []
    hb = haste_bonus(item)
    weapon = item.get("is_weapon") and item.get("ratio_plus10") is not None

    tier_score = 0.0
    pval = 0.0
    labels = []
    used: set[str] = set()
    for tier, keys in (("primary", primary), ("secondary", secondary), ("tertiary", tertiary)):
        w = TIER_WEIGHTS[tier]
        for k in keys:
            used.add(k)
            v = num(s10.get(k))
            tier_score += v * w
            if tier == "primary":
                pval += v
            labels.append(f"{tier[0].upper()}:{KEY_TO_LABEL.get(k, k)}")
    other = other_positive_sum(s10, exclude_keys=used)
    if opts.get("maximize_hp_regen") and "HP_REGEN" not in used:
        tier_score += num(s10.get("HP_REGEN")) * 35.0

    if weapon and not opts.get("ignore_weapon_ratio"):
        ratio10 = num(item.get("ratio_plus10"))
        score = ratio10 * 10000.0 + tier_score * 0.1 + 0.15 * other + hb
        return score, pval, "best ratio"
    score = tier_score + 0.15 * other + hb
    why = "priority " + " > ".join(labels) if labels else "priority (none selected)"
    if opts.get("ignore_weapon_ratio"):
        why = f"{why}; any-slot (no DMG)"
    return score, pval, why


def score_priority(item: dict, stat_key: str) -> tuple[float, float, str]:
    opts = default_score_opts(primary_stats=[stat_key or "INT"])
    return score_priority_tiers(item, opts)


def score_max_all(item: dict, opts: dict[str, Any] | None = None) -> tuple[float, float, str]:
    opts = dict(opts or default_score_opts())
    opts["_item"] = item
    s10 = enrich_stats_with_regen(item)
    bang = max_all_stat_sum(s10, opts)
    hb = haste_bonus(item)
    weapon = item.get("is_weapon") and item.get("ratio_plus10") is not None
    if weapon and not opts.get("ignore_weapon_ratio"):
        ratio10 = num(item.get("ratio_plus10"))
        score = ratio10 * 10000.0 + 0.2 * bang + hb
        return score, bang, "best ratio"
    why = "max all (class-weighted"
    if opts.get("has_tank"):
        why += "; tank HP/STA; AC to softcap"
    else:
        why += "; AC softcap-aware"
    if opts.get("maximize_hp_regen"):
        why += "; HP regen"
    if not opts.get("uses_mana"):
        why += "; mana de-emphasized"
    if opts.get("ignore_weapon_ratio"):
        why += "; any-slot (no DMG)"
    why += ")"
    return bang + hb, bang, why


def score_ai_choice(item: dict, opts: dict[str, Any]) -> tuple[float, float, str]:
    """AI choice: role-aware blend of class primaries, tank/mana, haste, regen."""
    opts = dict(opts or default_score_opts())
    classes = opts.get("classes") or []
    # Seed primary tiers from class creation bonuses when user didn't set priority tiers
    if not (opts.get("primary_stats") or opts.get("secondary_stats") or opts.get("tertiary_stats")):
        # Gather top attrs across trio
        weights = opts.get("attr_weights") or {}
        ranked = sorted(weights.items(), key=lambda kv: (-kv[1], kv[0]))
        opts["primary_stats"] = [k for k, v in ranked[:2] if v > 0]
        opts["secondary_stats"] = [k for k, v in ranked[2:4] if v > 0]
        # Prefer STA/HP as soft tertiary; AC handled via softcap-aware max_all.
        opts["tertiary_stats"] = ["STA", "HP"]
    s10 = enrich_stats_with_regen(item)
    bang = max_all_stat_sum(s10, opts)
    # Extra AI nudges from role tags
    role_bonus = 0.0
    tags = set(opts.get("roles") or [])
    if ("healer" in tags or "caster" in tags) and "tank" not in tags:
        role_bonus += num(s10.get("WIS")) * 3.0 + num(s10.get("INT")) * 3.0 + num(s10.get("MANA")) * 1.4
        role_bonus += num(s10.get("MANA_REGEN")) * 25.0
        role_bonus += focus_bonus(item)
        # Clicky / worn caster effects are real worn value, not a guessed proc rate.
        effect = str(item.get("effect") or "")
        if re.search(r"click|worn effect|focus", effect, re.I):
            role_bonus += 18.0
    if "tank" in tags:
        # Softcap model already values under-cap AC; prefer STA/HP/AC here.
        role_bonus += num(s10.get("HP")) * 1.5 + num(s10.get("STA")) * 2.5
        role_bonus += num(s10.get("AC")) * 1.6
        if num(s10.get("AC")) < 0:
            role_bonus += num(s10.get("AC")) * 2.0
    if "melee" in tags or "dps" in tags:
        role_bonus += num(s10.get("STR")) * 1.5 + num(s10.get("DEX")) * 1.2 + num(s10.get("AGI")) * 1.0
    if opts.get("maximize_hp_regen"):
        role_bonus += num(s10.get("HP_REGEN")) * 50.0
    else:
        role_bonus += num(s10.get("HP_REGEN")) * 12.0  # mild baseline value in AI mode

    hb = haste_bonus(item)
    weapon = item.get("is_weapon") and item.get("ratio_plus10") is not None
    if weapon and not opts.get("ignore_weapon_ratio"):
        ratio10 = num(item.get("ratio_plus10"))
        score = ratio10 * 10000.0 + 0.25 * bang + 0.15 * role_bonus + hb
        return score, bang + role_bonus, "AI choice (best ratio)"
    trio = "/".join(classes) if classes else "trio"
    why = f"AI choice for {trio}"
    if opts.get("ignore_weapon_ratio"):
        why = f"{why}; any-slot (no DMG)"
    return bang + role_bonus + hb, bang + role_bonus, why


def score_item(item: dict, mode: str, stat_key: str | None, opts: dict[str, Any] | None = None) -> tuple[float, float, str]:
    opts = opts or default_score_opts(priority_stat=stat_key)
    mode_n = normalize_mode(mode)
    if mode_n == "priority":
        if opts.get("primary_stats") or opts.get("secondary_stats") or opts.get("tertiary_stats"):
            return score_priority_tiers(item, opts)
        return score_priority(item, stat_key or "INT")
    if mode_n == "ai":
        return score_ai_choice(item, opts)
    return score_max_all(item, opts)


def normalize_mode(mode: str | None) -> str:
    m = (mode or "priority").strip().lower()
    if m in ("max", "max_all", "max-all", "max all stats"):
        return "max"
    if m in ("ai", "ai_choice", "ai-choice", "ai choice"):
        return "ai"
    return "priority"


def prefer_multi_class(ranked: list[dict], within_pct: float = 0.05) -> list[dict]:
    if not ranked:
        return ranked
    best = ranked[0]["score"]
    top_band = [r for r in ranked if r["score"] >= best * (1 - within_pct)]
    rest = [r for r in ranked if r["score"] < best * (1 - within_pct)]
    top_band.sort(key=lambda r: (-r.get("bis_overlap", 0), -r.get("tri_classes", 0), -r["score"], r["name"]))
    return top_band + rest


def is_weapon_item(item: dict) -> bool:
    if item.get("is_weapon"):
        return True
    bases = set(base_slots_from_item(item))
    if bases & {"PRIMARY", "SECONDARY", "RANGE", "AMMO"} and (
        item.get("ratio_plus10") is not None
        or num((item.get("stats_plus0") or {}).get("DMG")) > 0
        or num((item.get("stats_plus10") or {}).get("DMG")) > 0
    ):
        if "AMMO" in bases and not (bases & {"PRIMARY", "SECONDARY", "RANGE"}):
            return True
        if item.get("ratio_plus10") is not None or (
            num((item.get("stats_plus0") or {}).get("DMG")) > 0
            and num((item.get("stats_plus0") or {}).get("DLY")) > 0
        ):
            return True
    return False


def prepare_item(raw: dict, selected: set[str]) -> dict | None:
    classes = list(raw.get("classes") or [])
    cl = {str(c) for c in classes}
    if "ALL" not in cl and not (cl & selected):
        return None
    item = deepcopy(raw)
    item["planner_slots"] = expand_slots(item.get("slots") or item.get("slot"))
    item["is_weapon"] = is_weapon_item(item)
    item["classes_str"] = item.get("classes_str") or ", ".join(classes)
    bis_for = set(item.get("bis_for") or [])
    item["bis_overlap"] = len(bis_for & selected) if bis_for else 0
    if "ALL" in cl:
        item["tri_classes"] = len(selected)
    else:
        item["tri_classes"] = len(cl & selected)
    return item


def rank_for_slot(
    pool: list[dict],
    planner_slot: str,
    mode: str,
    stat_key: str | None,
    score_opts: dict[str, Any] | None = None,
) -> list[dict]:
    any_slot = planner_slot in ANY_SLOTS
    if any_slot:
        # EQ Legends Any Slot accepts general worn gear; catalog has no ANY token.
        match_slots = None
    elif planner_slot in ("EAR1", "EAR2"):
        match_slots = {"EAR1", "EAR2"}
    elif planner_slot in ("FINGER1", "FINGER2"):
        match_slots = {"FINGER1", "FINGER2"}
    elif planner_slot in ("WRIST1", "WRIST2"):
        match_slots = {"WRIST1", "WRIST2"}
    else:
        match_slots = {planner_slot}

    opts = dict(score_opts or default_score_opts(priority_stat=stat_key))
    if any_slot:
        # Damage/weapon ratio does not matter in Any Slot; other stats still score.
        opts["ignore_weapon_ratio"] = True
    candidates = []
    for item in pool:
        pslots = set(item.get("planner_slots") or [])
        if match_slots is None:
            if not pslots:
                continue
            # Weapon-only items stay in PRIMARY/SECONDARY/RANGE/AMMO.
            if pslots <= WEAPON_SLOTS:
                continue
        elif not (pslots & match_slots):
            continue
        score, pval, why = score_item(item, mode, stat_key, opts)
        if (
            item.get("is_weapon")
            and item.get("ratio_plus10") is not None
            and not opts.get("ignore_weapon_ratio")
        ):
            why = "best ratio" if normalize_mode(mode) != "ai" else why
        s10 = enrich_stats_with_regen(item)
        candidates.append({
            "name": item["name"],
            "score": score,
            "pval": pval,
            "why": why,
            "zone": item.get("zone") or "",
            "drops_mobs": item.get("drops_mobs") or "",
            "quest_source": item.get("quest_source") or item.get("source") or "",
            "classes_str": item.get("classes_str") or "",
            "classes": item.get("classes") or [],
            "bis_for": item.get("bis_for") or [],
            "ratio0": item.get("ratio_plus0"),
            "ratio10": item.get("ratio_plus10"),
            "url": item.get("url") or "",
            "bis_overlap": item.get("bis_overlap", 0),
            "tri_classes": item.get("tri_classes", 0),
            "is_weapon": item.get("is_weapon", False),
            "stats_plus0": item.get("stats_plus0") or {},
            "stats_plus10": s10,
            "haste": item_haste(item, haste_level_of(item)),
            "planner_slots": item.get("planner_slots") or [],
            "slot": item.get("slot") or "",
            "image_url": item.get("image_url") or "",
            "item": item,
        })
    candidates.sort(key=lambda r: (-r["score"], -r["bis_overlap"], r["name"]))
    return prefer_multi_class(candidates, 0.05)


def item_is_lore(item: dict | None) -> bool:
    """True only when a flags string contains the word lore.

    Blank or missing flags are not lore. Tooltip prose is not a lore flag.
    """
    if not isinstance(item, dict):
        return False
    flags = item.get("flags")
    if (flags is None or str(flags).strip() == "") and isinstance(item.get("item"), dict):
        flags = item["item"].get("flags")
    if flags is None or str(flags).strip() == "":
        return False
    return bool(_LORE_RE.search(str(flags)))


def owned_copy_count(item: dict | None) -> int | None:
    """Owned-only copy count. None means the recommend is not limited by Count."""
    if not isinstance(item, dict):
        return None
    raw = item.get("owned_count")
    if raw is None and isinstance(item.get("item"), dict):
        raw = item["item"].get("owned_count")
    if raw is None or raw == "":
        return None
    try:
        return max(0, int(raw))
    except (TypeError, ValueError):
        return None


def is_paired_group(group: list[str]) -> bool:
    return tuple(group) in PAIRED_GROUPS


def allows_another_copy(cand: dict, picks: list[dict]) -> bool:
    """A second copy inside one paired group.

    Lore is once, even when Count is 2 or more. A non-lore item can fill both
    slots. Owned-only still needs Count at least 2 for that second copy.
    """
    already = sum(1 for pick in picks if pick.get("name") == cand.get("name"))
    if already <= 0:
        return True
    source = cand.get("item") if isinstance(cand.get("item"), dict) else cand
    if item_is_lore(source):
        return False
    count = owned_copy_count(source)
    if count is None:
        return True
    return count >= already + 1


def pick_loadout(
    pool: list[dict],
    mode: str,
    stat_key: str | None,
    score_opts: dict[str, Any] | None = None,
) -> dict[str, dict]:
    used_names: set[str] = set()
    loadout: dict[str, dict] = {}
    groups = [
        ["HEAD"], ["FACE"], ["EAR1", "EAR2"], ["NECK"], ["SHOULDERS"], ["ARMS"],
        ["WRIST1", "WRIST2"], ["HANDS"], ["CHEST"], ["BACK"], ["WAIST"], ["LEGS"], ["FEET"],
        ["FINGER1", "FINGER2"], ["PRIMARY"], ["SECONDARY"], ["RANGE"], ["AMMO"],
        # Fill dedicated slots first; Any Slot uses leftover best-stat gear (no DMG).
        ["ANY1", "ANY2"],
    ]
    opts = dict(score_opts or default_score_opts(priority_stat=stat_key))
    mode_n = normalize_mode(mode)
    softcap_aware = mode_n in ("max", "ai")
    worn_ac = 0.0

    # Pick the haste item whose slot cost is worth the haste. Highest % still
    # wins when the displaced piece is close; a weak haste item does not burn a
    # slot whose non-haste BiS is far better if another haste item is near BiS.
    best_haste_cand = None
    best_haste_slot_group = None
    best_haste_value = None
    for group in groups:
        if group[0] in WEAPON_SLOTS:
            continue
        ranked = rank_for_slot(pool, group[0], mode, stat_key, opts)
        best_non = next(
            (
                cand for cand in ranked
                if item_haste(cand.get("item") or {}, haste_level_of(cand.get("item") or {})) <= 0
            ),
            None,
        )
        best_non_score = float(best_non["score"]) if best_non else 0.0
        for cand in ranked:
            h = item_haste(cand.get("item") or {}, haste_level_of(cand.get("item") or {}))
            if h <= 0:
                continue
            opportunity = max(0.0, best_non_score - float(cand["score"]))
            # One haste point is worth more than a small stat gap, but not a
            # slot whose non-haste piece wins by a wide margin.
            value = h * 25.0 - opportunity
            cand_h = dict(cand)
            cand_h["_haste"] = h
            cand_h["_haste_value"] = value
            if best_haste_value is None or (value, h, cand["score"]) > (
                best_haste_value, best_haste_cand["_haste"], best_haste_cand["score"]
            ):
                best_haste_cand = cand_h
                best_haste_slot_group = group
                best_haste_value = value

    reserved_haste_name = best_haste_cand["name"] if best_haste_cand else None
    reserved_haste_group = best_haste_slot_group

    for group in groups:
        # Re-score this slot with remaining softcap room so we fill AC to the
        # AA-raised soft cap first, then prefer other stats.
        slot_opts = dict(opts)
        if softcap_aware:
            slot_opts["current_worn_ac"] = worn_ac
        ranked = rank_for_slot(pool, group[0], mode, stat_key, slot_opts)
        picks = []
        if reserved_haste_name and group == reserved_haste_group:
            for cand in ranked:
                if cand["name"] == reserved_haste_name and cand["name"] not in used_names:
                    c = dict(cand)
                    c["why"] = f"best haste +{int(best_haste_cand['_haste'])}%"
                    picks.append(c)
                    break
        for cand in ranked:
            if len(picks) >= len(group):
                break
            if cand["name"] in used_names:
                continue
            h = item_haste(cand.get("item") or {}, haste_level_of(cand.get("item") or {}))
            if h > 0 and cand["name"] != reserved_haste_name:
                continue
            while len(picks) < len(group):
                if any(p["name"] == cand["name"] for p in picks):
                    if not (is_paired_group(group) and allows_another_copy(cand, picks)):
                        break
                picks.append(dict(cand))
                if not is_paired_group(group) or not allows_another_copy(cand, picks):
                    break
        for slot, cand in zip(group, picks):
            used_names.add(cand["name"])
            why = cand["why"]
            if softcap_aware and opts.get("ac_softcap"):
                if worn_ac < float(opts["ac_softcap"]):
                    why = f"{why}; AC→softcap"
                else:
                    why = f"{why}; past AC softcap"
            if slot.endswith("2") and not cand.get("is_weapon"):
                if mode_n == "priority":
                    why = "2nd priority tier"
                elif mode_n == "max":
                    why = "2nd total score"
                elif mode_n == "ai":
                    why = "2nd AI choice"
            row = dict(cand)
            row["why"] = why
            row["slot"] = slot
            # Keep nested item for engine.recommend_bis (stats / ratio / haste).
            loadout[slot] = row
            if softcap_aware:
                s10 = cand.get("stats_plus10") or enrich_stats_with_regen(cand.get("item") or {})
                worn_ac += _item_ac(s10 if isinstance(s10, dict) else {})
        for slot in group:
            if slot not in loadout:
                loadout[slot] = {
                    "slot": slot, "name": "", "score": 0, "pval": 0, "why": "no item",
                    "zone": "", "drops_mobs": "", "classes_str": "", "ratio10": None,
                    "url": "", "stats_plus0": {}, "stats_plus10": {}, "haste": 0,
                    "is_weapon": False, "image_url": "", "item": None,
                }
    return loadout


def serialize_ranked(cands: list[dict], limit: int = 15) -> list[dict]:
    out = []
    for c in cands[:limit]:
        row = {k: v for k, v in c.items() if k != "item"}
        out.append(row)
    return out
