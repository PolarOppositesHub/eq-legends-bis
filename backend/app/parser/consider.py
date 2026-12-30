"""Faction standing from a classic EQ / EQ Legends consider line.

The regard phrase is stored as written. Faction and will_attack are derived
from that phrase. An unrecognized regard stays unknown: no invented faction.
"""

from __future__ import annotations

# Longest / most specific first. Scowls and threateningly are the only
# standings the Con card treats as willing to attack.
_FACTION_RULES: tuple[tuple[tuple[str, ...], str, str, bool], ...] = (
    (("scowls at you", "ready to attack", "scowls"), "Scowls", "Scowls (Ready to attack)", True),
    (("threateningly", "glares at you threateningly"), "Threateningly", "Threateningly", True),
    (("dubiously",), "Dubiously", "Dubiously", False),
    (("apprehensively",), "Apprehensively", "Apprehensively", False),
    (("indifferently",), "Indifferently", "Indifferently", False),
    (("amiably",), "Amiably", "Amiably", False),
    (("kindly considers you", "kindly"), "Kindly", "Kindly", False),
    (("warmly",), "Warmly", "Warmly", False),
    (("as an ally", "ally"), "Ally", "Ally", False),
)


def faction_from_regard(regard: str | None) -> dict:
    """Return faction fields for a consider regard phrase.

    ``will_attack`` is True for scowls / threateningly, False for the other
    eight classic standings, and None when the phrase is missing or unknown.
    """
    text = " ".join(str(regard or "").casefold().split())
    empty = {
        "faction": None,
        "faction_label": None,
        "will_attack": None,
        "aggro": None,
    }
    if not text:
        return empty
    for needles, faction, label, will_attack in _FACTION_RULES:
        if any(needle in text for needle in needles):
            return {
                "faction": faction,
                "faction_label": label,
                "will_attack": will_attack,
                "aggro": "hostile" if will_attack else "peaceful",
            }
    return empty


def faction_status_text(consider: dict | None) -> str | None:
    """Short status for the Con card. None when faction was not recognized."""
    if not consider:
        return None
    label = consider.get("faction_label") or consider.get("faction")
    will_attack = consider.get("will_attack")
    if not label or will_attack is None:
        derived = faction_from_regard(consider.get("regard"))
        label = derived.get("faction_label")
        will_attack = derived.get("will_attack")
    if not label or will_attack is None:
        return None
    attack = "Will attack" if will_attack else "Won't attack"
    return f"{label} · {attack}"


def enrich_consider(row: dict | None) -> dict | None:
    """Attach faction fields derived from the stored regard phrase."""
    if not row:
        return row
    derived = faction_from_regard(row.get("regard"))
    out = dict(row)
    out["faction"] = derived["faction"]
    out["faction_label"] = derived["faction_label"]
    out["will_attack"] = derived["will_attack"]
    out["aggro"] = derived["aggro"]
    out["faction_status"] = faction_status_text(out)
    return out
