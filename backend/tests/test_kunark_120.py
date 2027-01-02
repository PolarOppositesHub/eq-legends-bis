"""1.1.21 Kunark catalog, level cap, and rank-11 scaling."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.currencies import all_currency_names  # noqa: E402
from app.engine import MAX_CHARACTER_LEVEL, scale_stats_to_level  # noqa: E402
from app.upgrade_scale import apply_rank11  # noqa: E402
from app.version import __version__  # noqa: E402

DECODED = ROOT / "desktop" / "resources" / "data" / "decoded"
ZONES = ROOT / "desktop" / "resources" / "data" / "zone-research" / "zones_index.json"


class Kunark120Tests(unittest.TestCase):
    def test_version_and_level_cap(self):
        self.assertEqual(__version__, "1.1.29")
        self.assertEqual(MAX_CHARACTER_LEVEL, 55)

    def test_rank11_cloak_haste_and_tunic_resources(self):
        cloak = scale_stats_to_level({"AC": 10, "Haste": 36}, 11)
        self.assertEqual(cloak["Haste"], 52)
        self.assertEqual(cloak["AC"], 23)
        self.assertEqual(cloak["heroic"]["AC"], 2)
        tunic = apply_rank11({"AC": 40, "HP": 60, "STR": 14, "STA": 10, "DEX": 12})
        self.assertEqual(tunic["STR"], 29)
        self.assertEqual(tunic["heroic"]["STR"], 2)
        self.assertEqual(tunic["AC"], 92)

    def test_plus10_curve_unchanged(self):
        scaled = scale_stats_to_level({"AC": 10, "Haste": 36}, 10)
        self.assertEqual(scaled["AC"], 20)
        self.assertEqual(scaled["Haste"], 46)

    def test_epics_and_patch_ac_are_catalogued(self):
        rows = json.loads((DECODED / "aggregate.json").read_text(encoding="utf-8"))
        by_name = {row["name"]: row for row in rows}
        for name in (
            "Fiery Defender",
            "Jagged Blade of War",
            "Celestial Fists",
            "Kerasian Axe of Ire",
            "Claw of the Savage Spirit (Primary)",
            "Claw of the Savage Spirit (Secondary)",
        ):
            self.assertIn(name, by_name)
            self.assertTrue(by_name[name].get("stats"))
        self.assertEqual(by_name["Idol of Forsaken Ideals"]["stats"]["AC"], 6)
        self.assertEqual(by_name["Signet Ring of Lord Everling"]["stats"]["AC"], 10)
        self.assertEqual(by_name["Handmaiden's Earring"]["stats"]["AC"], 3)

    def test_kunark_zones_and_currencies(self):
        index = json.loads(ZONES.read_text(encoding="utf-8"))
        slugs = {row["slug"] for row in index["zones"]}
        for slug in ("chardok", "karnors-castle", "veeshans-peak", "cabilis", "charasis"):
            self.assertIn(slug, slugs)
        names = all_currency_names()
        self.assertIn("Fragment of Infinite Potential", names)
        self.assertIn("Void Fragment of the Beyond", names)
        self.assertIn("Token of Reincarnation", names)
