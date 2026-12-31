"""Keep Advisor dataset integrity, lookup, catalog cross-check, and loot matching."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.keep_advisor import (  # noqa: E402
    CLASSES,
    advise,
    annotate_loot_rows,
    class_items,
    class_list,
    load_dataset,
    lookup,
    match_log_loot_line,
    scan_names,
)
from app.parser.classify import classify_message  # noqa: E402
from app.version import __version__  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402

DATA = ROOT / "data" / "epic_quest_items.json"


class KeepAdvisorTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        load_dataset.cache_clear()
        from app import keep_advisor as ka
        ka._index.cache_clear()
        cls.client = TestClient(app)
        cls.data = json.loads(DATA.read_text(encoding="utf-8"))

    def test_version(self):
        self.assertEqual(__version__, "1.1.28")

    def test_all_sixteen_classes_present_with_items(self):
        self.assertEqual(list(CLASSES), [
            "Bard", "Beastlord", "Berserker", "Cleric", "Druid", "Enchanter",
            "Magician", "Monk", "Necromancer", "Paladin", "Ranger", "Rogue",
            "Shadow Knight", "Shaman", "Warrior", "Wizard",
        ])
        classes = self.data["classes"]
        self.assertEqual(sorted(classes), sorted(CLASSES))
        for cls in CLASSES:
            spec = classes[cls]
            items = spec["items"]
            self.assertGreaterEqual(len(items), 10, cls)
            names = []
            for row in items:
                name = (row.get("name") or "").strip()
                self.assertTrue(name, cls)
                self.assertTrue((row.get("note") or "").strip(), name)
                names.append(name.casefold())
            self.assertEqual(len(names), len(set(names)), cls)
            self.assertTrue(spec.get("epic"))
            self.assertTrue(spec.get("rewards"))
            self.assertIn("eqlwiki.com", spec.get("source") or "")

    def test_beastlord_and_berserker_are_eql_documented(self):
        bst = self.data["classes"]["Beastlord"]["verified"]
        ber = self.data["classes"]["Berserker"]["verified"]
        self.assertIn("EQ Legends", bst)
        self.assertIn("EQ Legends", ber)
        self.assertIn("Beastlord", bst)
        names = {row["name"] for row in self.data["classes"]["Beastlord"]["items"]}
        self.assertIn("Ancient War Commendation", names)
        self.assertIn("Jagged Claw of Rending", names)
        ber_names = {row["name"] for row in self.data["classes"]["Berserker"]["items"]}
        self.assertIn("Bloodbeast Tooth", ber_names)
        self.assertIn("Kerasian Axe of Ire", ber_names)

    def test_exact_and_fuzzy_lookup(self):
        exact = advise("Ragebringer")
        self.assertEqual(exact["badge"], "epic")
        self.assertIn("Rogue", exact["classes"])
        self.assertTrue(exact["verdict"].startswith("KEEP"))
        punct = advise("Faelin`s Ring")
        self.assertEqual(punct["badge"], "epic")
        self.assertTrue({"Druid", "Ranger"} & set(punct["classes"]))
        partial = lookup("ragebr")
        names = [row["name"] for row in partial["epic_matches"]]
        self.assertTrue(any("Ragebringer" == name for name in names))
        apostrophe = lookup("Innoruuk's Curse")
        self.assertEqual(apostrophe["advice"]["badge"], "epic")
        beast = advise("Ancient War Commendation")
        self.assertEqual(beast["classes"], ["Beastlord"])
        self.assertIn("No Trade", beast["flags"])

    def test_shared_epic_items_list_every_class(self):
        ghoul = advise("Ghoulbane")
        self.assertEqual(ghoul["badge"], "epic")
        self.assertIn("Paladin", ghoul["classes"])
        self.assertIn("Shadow Knight", ghoul["classes"])
        scales = advise("Red Dragon Scales")
        self.assertIn("Bard", scales["classes"])
        self.assertIn("Warrior", scales["classes"])

    def test_catalog_gear_is_keep_not_destroy(self):
        cloak = advise("Cloak of Flames")
        self.assertEqual(cloak["verdict"], "KEEP — Gear / Quest")
        self.assertTrue(cloak["catalog_gear"])
        self.assertTrue(cloak["catalog"]["slots"] or cloak["catalog"]["classes"])
        epic_reward = advise("Ragebringer")
        self.assertTrue(epic_reward["catalog_gear"] or epic_reward["badge"] == "epic")
        self.assertIn("No Trade", epic_reward["flags"])
        self.assertIn("Lore", epic_reward["flags"])

    def test_unknown_item_is_no_epic_match(self):
        miss = advise("Definitely Not An Epic Item 12345")
        self.assertEqual(miss["verdict"], "No Epic Match")
        self.assertFalse(miss["keep"])

    def test_class_browse(self):
        listing = class_list()
        self.assertEqual(len(listing["classes"]), 16)
        monk = class_items("Monk")
        names = [row["name"] for row in monk["items"]]
        self.assertIn("Celestial Fists", names)
        self.assertIn("Charred Scale", names)

    def test_loot_log_matching(self):
        event = classify_message("--You have looted a Manisi Herb from Grand Herbalist Mak`ha's corpse.--")
        self.assertEqual(event.kind, "loot")
        matched = match_log_loot_line("--You have looted a Manisi Herb from Grand Herbalist Mak`ha's corpse.--")
        self.assertIsNotNone(matched)
        self.assertEqual(matched["advice"]["badge"], "epic")
        self.assertIn("Necromancer", matched["advice"]["classes"])
        rows = annotate_loot_rows([
            {"item": "Manisi Herb", "ts": "2026-12-01T00:00:00"},
            {"item": "Definitely Not An Epic Item 12345", "ts": "2026-12-01T00:00:01"},
            {"item": "Cloak of Flames", "ts": "2026-12-01T00:00:02"},
        ], keep_only=True)
        kept = {row["item"] for row in rows}
        self.assertIn("Manisi Herb", kept)
        self.assertIn("Cloak of Flames", kept)
        self.assertNotIn("Definitely Not An Epic Item 12345", kept)
        article = match_log_loot_line("--You have looted a Manisi Herb from Grand Herbalist Mak`ha's corpse.--")
        self.assertEqual(article["advice"]["badge"], "epic")

    def test_inventory_scan(self):
        payload = scan_names(["Bloodbeast Tooth", "Cloak of Flames", "Bone Chips"])
        keep_names = {row["matched_name"] or row["query"] for row in payload["keep"]}
        self.assertIn("Bloodbeast Tooth", keep_names)
        self.assertTrue(any("Cloak of Flames" in (row.get("matched_name") or row.get("query") or "") for row in payload["keep"]))

    def test_api_routes(self):
        listing = self.client.get("/api/keep-advisor/classes")
        self.assertEqual(listing.status_code, 200)
        self.assertEqual(len(listing.json()["classes"]), 16)
        found = self.client.get("/api/keep-advisor", params={"q": "Kerasian Axe"})
        self.assertEqual(found.status_code, 200)
        self.assertEqual(found.json()["advice"]["badge"], "epic")
        klass = self.client.get("/api/keep-advisor/class", params={"name": "Wizard"})
        self.assertEqual(klass.status_code, 200)
        self.assertEqual(klass.json()["class"], "Wizard")
        scan = self.client.post("/api/keep-advisor/scan", json={"names": ["Blue Crystal Staff"]})
        self.assertEqual(scan.status_code, 200)
        self.assertTrue(scan.json()["keep"])
        loot = self.client.get("/api/keep-advisor/loot", params={"character": ""})
        self.assertEqual(loot.status_code, 200)
        self.assertEqual(loot.json()["source"], "eq-log")


if __name__ == "__main__":
    unittest.main()
