"""1.1.21 catalog completeness and Best in Slot selection."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.engine import build_pool_for_classes, recommend_bis  # noqa: E402
from app.scoring import item_is_lore  # noqa: E402
from app.version import __version__  # noqa: E402

DECODED = ROOT / "desktop" / "resources" / "data" / "decoded"


def _slot(result: dict, slot: str) -> dict:
    return next(row for row in result["slots"] if row["slot"] == slot)


def _names(result: dict) -> dict[str, str]:
    return {row["slot"]: row["name"] for row in result["slots"]}


class Audit121Tests(unittest.TestCase):
    def test_version(self):
        self.assertEqual(__version__, "1.1.23")

    def test_catalog_has_audit_items_and_repaired_haste(self):
        rows = json.loads((DECODED / "aggregate.json").read_text(encoding="utf-8"))
        by_name = {row["name"]: row for row in rows}
        self.assertGreaterEqual(len(rows), 1361)
        for name in (
            "Greenmist Breastplate",
            "Will of Innoruuk",
            "Robe of the Foci",
            "Scaled Hierophant Breastplate",
            "Wurmslayer",
            "Crown of Rile",
        ):
            self.assertIn(name, by_name)
            self.assertTrue(by_name[name].get("stats") or by_name[name].get("slots"))
        cloak = by_name["Cloak of Flames"]
        self.assertEqual(cloak["stats"]["Haste"], 36)
        self.assertEqual(by_name["Belt of the Four Winds"]["stats"]["Haste"], 41)
        self.assertIn("Lore", str(by_name["Bracer of the Witless"].get("flags")))
        self.assertIn("Lore", str(by_name["Grey Suede Boots"].get("flags")))

    def test_bis_pool_includes_epics_missing_from_old_merged_list(self):
        warrior = {item["name"] for item in build_pool_for_classes(["Warrior"])}
        paladin = {item["name"] for item in build_pool_for_classes(["Paladin"])}
        wizard = {item["name"] for item in build_pool_for_classes(["Wizard"])}
        monk = {item["name"] for item in build_pool_for_classes(["Monk"])}
        self.assertIn("Jagged Blade of War", warrior)
        self.assertIn("Fiery Defender", paladin)
        self.assertIn("Staff of the Four", wizard)
        self.assertIn("Celestial Fists", monk)
        self.assertIn("Will of Innoruuk", {item["name"] for item in build_pool_for_classes(["Shadow Knight"])})

    def test_caster_and_monk_bis_picks(self):
        wizard = recommend_bis(["Wizard"], mode="ai", upgrade=10, character_level=55)
        self.assertEqual(_slot(wizard, "PRIMARY")["name"], "Staff of the Four")
        cleric = recommend_bis(["Cleric"], mode="ai", upgrade=10, character_level=55)
        self.assertEqual(_slot(cleric, "PRIMARY")["name"], "Water Sprinkler of Nem Ankh")
        monk = recommend_bis(["Monk"], mode="ai", upgrade=10, character_level=55)
        self.assertEqual(_slot(monk, "HANDS")["name"], "Celestial Fists")

    def test_single_haste_lore_and_any_slot(self):
        result = recommend_bis(["Warrior"], mode="ai", upgrade=10, character_level=55)
        haste_slots = [row for row in result["slots"] if row.get("haste")]
        self.assertEqual(len(result["haste_in_loadout"]), 1)
        self.assertLessEqual(len(haste_slots), 1)
        names = _names(result)
        self.assertNotEqual(names["WRIST1"], names["WRIST2"])
        lore_names = []
        for row in result["slots"]:
            if row["name"] and item_is_lore(row):
                lore_names.append(row["name"])
        self.assertEqual(len(lore_names), len(set(lore_names)))
        for slot in ("ANY1", "ANY2"):
            name = names[slot]
            if not name:
                continue
            item = next(r for r in result["slots"] if r["slot"] == slot)
            # Weapon-only epics stay out of Any Slot.
            self.assertNotIn(name, {"Jagged Blade of War", "Staff of the Four", "Water Sprinkler of Nem Ankh"})
            self.assertFalse(item.get("haste"))

    def test_upgrade_changes_scored_haste(self):
        at0 = recommend_bis(["Wizard"], mode="ai", upgrade=0, character_level=50)
        at11 = recommend_bis(["Wizard"], mode="ai", upgrade=11, character_level=55)
        self.assertEqual(at0["haste_in_loadout"][0]["haste"], 41)
        self.assertEqual(at11["haste_in_loadout"][0]["haste"], 57)
        self.assertNotEqual(
            _slot(at0, "HANDS")["name"],
            _slot(at11, "HANDS")["name"],
        )


if __name__ == "__main__":
    unittest.main()
