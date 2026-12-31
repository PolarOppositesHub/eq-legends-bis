"""Consider faction standing, will_attack, and item-name catalog size."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.parser.classify import classify_message  # noqa: E402
from app.parser.consider import enrich_consider, faction_from_regard  # noqa: E402
from app.parser.service import ParserService  # noqa: E402
from app.version import __version__  # noqa: E402

FACTIONS = (
    (
        "a gnoll scowls at you, ready to attack -- what would you like your tombstone to say? (Lvl: 12)",
        "Scowls",
        True,
        "tombstone",
    ),
    (
        "a decaying skeleton glares at you threateningly -- looks risky (Lvl: 18)",
        "Threateningly",
        True,
        "looks risky",
    ),
    (
        "a snake regards you dubiously -- looks like an even fight (Lvl: 10)",
        "Dubiously",
        False,
        "even fight",
    ),
    (
        "a bat looks upon you apprehensively -- looks like you would have the upper hand (Lvl: 8)",
        "Apprehensively",
        False,
        "upper hand",
    ),
    (
        "Key Master regards you indifferently -- looks like he would wipe the floor with you! (Lvl: 55)",
        "Indifferently",
        False,
        "wipe the floor",
    ),
    (
        "a merchant judges you amiably -- looks like a safe win (Lvl: 20)",
        "Amiably",
        False,
        "safe win",
    ),
    (
        "a priest kindly considers you -- looks weak enough to handle easily (Lvl: 15)",
        "Kindly",
        False,
        "handle easily",
    ),
    (
        "a monk looks upon you warmly -- could probably win (Lvl: 14)",
        "Warmly",
        False,
        "could probably win",
    ),
    (
        "a guard regards you as an ally -- looks like a safe win (Lvl: 30)",
        "Ally",
        False,
        "safe win",
    ),
)


class ConsiderFactionTests(unittest.TestCase):
    def test_version_is_1_1_26(self):
        self.assertEqual(__version__, "1.1.28")

    def test_all_nine_faction_levels_and_will_attack(self):
        for line, faction, will_attack, difficulty in FACTIONS:
            event = classify_message(line)
            self.assertIsNotNone(event, line)
            self.assertEqual(event.kind, "consider", line)
            self.assertEqual(event.extra["faction"], faction, line)
            self.assertEqual(event.extra["will_attack"], will_attack, line)
            self.assertIn(difficulty, event.extra["con"], line)
            self.assertTrue(event.extra["regard"], line)

    def test_difficulty_and_faction_are_both_kept_without_level(self):
        event = classify_message(
            "a rat scowls at you, ready to attack -- looks like it would wipe the floor with you!"
        )
        self.assertEqual(event.kind, "consider")
        self.assertEqual(event.extra["faction"], "Scowls")
        self.assertTrue(event.extra["will_attack"])
        self.assertIn("wipe the floor", event.extra["con"])
        self.assertIsNone(event.extra["mob_level"])

    def test_unknown_regard_does_not_invent_a_faction(self):
        derived = faction_from_regard("looks your way")
        self.assertIsNone(derived["faction"])
        self.assertIsNone(derived["will_attack"])
        event = classify_message("a rat looks your way -- looks risky (Lvl: 4)")
        self.assertEqual(event.kind, "consider")
        self.assertIsNone(event.extra["faction"])
        self.assertIsNone(event.extra["will_attack"])
        self.assertEqual(event.extra["con"], "looks risky")

    def test_stored_consider_rows_include_faction(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        log = root / "eqlog_Zasariz_qeynos.txt"
        log.write_text(
            "[Wed Oct 01 12:00:20 2026] a gnoll scowls at you, ready to attack -- looks risky (Lvl: 12)\n"
            "[Wed Oct 01 12:00:21 2026] a merchant judges you amiably -- looks like a safe win (Lvl: 20)\n",
            encoding="utf-8",
        )
        service = ParserService(user_data=root / "user", db_path=root / "parser.db")
        self.addCleanup(service.close)
        service.replay(log)
        rows = service.dashboard_considered("Zasariz")["considered"]
        self.assertEqual(rows[0]["faction"], "Amiably")
        self.assertIs(rows[0]["will_attack"], False)
        self.assertEqual(rows[1]["faction"], "Scowls")
        self.assertIs(rows[1]["will_attack"], True)
        overlay = service.dashboard_overlay("Zasariz", "con")
        self.assertEqual(overlay["consider"]["faction"], "Amiably")
        overview = service.dashboard_overview("Zasariz")
        self.assertEqual(overview["consider"]["mob"], "a merchant")
        stale = enrich_consider({"regard": "scowls at you, ready to attack", "mob": "a gnoll"})
        self.assertTrue(stale["will_attack"])


class ItemNameCatalogTests(unittest.TestCase):
    def test_bundled_and_seed_item_names_keep_kunark_rows(self):
        for rel in (
            Path("desktop/resources/data/decoded/eqlwiki_item_names.json"),
            Path("packaging/required-decoded/eqlwiki_item_names.json"),
        ):
            path = ROOT / rel
            data = json.loads(path.read_text(encoding="utf-8"))
            names = data["names"] if isinstance(data, dict) else data
            self.assertGreaterEqual(len(names), 11962, rel)
            self.assertEqual(data.get("count", len(names)), len(names))

    def test_bundler_refuses_to_drop_below_11962(self):
        sys.path.insert(0, str(ROOT / "scripts"))
        import bundle_desktop_resources as bundle

        bundled = ROOT / "desktop/resources/data/decoded/eqlwiki_item_names.json"
        seed = ROOT / "packaging/required-decoded/eqlwiki_item_names.json"
        self.assertGreaterEqual(bundle.item_name_count(bundled), 11962)
        self.assertGreaterEqual(bundle.item_name_count(seed), 11962)
        chosen = bundle.best_decoded_source("eqlwiki_item_names.json", bundled)
        self.assertGreaterEqual(bundle.item_name_count(chosen), 11962)
