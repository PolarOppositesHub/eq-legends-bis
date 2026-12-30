"""Monk Mend, Paladin Lay on Hands, and other self or ability heals."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.parser.classify import classify_message  # noqa: E402
from app.parser.service import ParserService  # noqa: E402


class HealClassifyTests(unittest.TestCase):
    def test_numeric_self_and_classic_heals(self):
        cases = [
            ("You healed yourself for 80 hit points by Mend.", "You", "You", 80, "Mend"),
            ("You have healed yourself for 40 points of damage.", "You", "You", 40, None),
            ("You heal yourself for 22 points of damage.", "You", "You", 22, None),
            ("You healed Zasariz for 15 points of damage. (Lay on Hands)", "You", "Zasariz", 15, "Lay on Hands"),
            ("Amop heals you for 12 hit points by Light Healing.", "Amop", "you", 12, "Light Healing"),
            ("You mend your wounds and heal 55 points of damage.", "You", "You", 55, "Mend"),
            ("You lay hands on Amop and heal 90 hit points.", "You", "Amop", 90, "Lay on Hands"),
            ("Amop's Lay on Hands heals you for 120 hit points.", "Amop", "you", 120, "Lay on Hands"),
            ("You perform an exceptional heal! (77)", "You", "You", 77, None),
            ("You healed Zasariz over time for 10 (40) hit points by Regeneration.", "You", "Zasariz", 10, "Regeneration"),
        ]
        for line, source, target, amount, spell in cases:
            event = classify_message(line)
            self.assertIsNotNone(event, line)
            self.assertEqual(event.kind, "heal", line)
            self.assertEqual(event.source, source, line)
            self.assertEqual(event.target, target, line)
            self.assertEqual(event.amount, amount, line)
            self.assertEqual(event.spell, spell, line)

    def test_mend_and_lay_on_hands_triggers_do_not_invent_amounts(self):
        mend = classify_message("You mend your wounds and heal some damage.")
        self.assertEqual(mend.kind, "heal")
        self.assertEqual(mend.spell, "Mend")
        self.assertIsNone(mend.amount)
        self.assertTrue(mend.extra.get("amount_unknown"))
        crit = classify_message("You magically mend your wounds and heal considerable damage.")
        self.assertEqual(crit.spell, "Mend")
        self.assertIsNone(crit.amount)
        self.assertIn("Critical", crit.modifiers)
        loh = classify_message("You feel a healing touch.")
        self.assertEqual(loh.spell, "Lay on Hands")
        self.assertEqual(loh.source, "You")
        self.assertEqual(loh.target, "You")
        self.assertIsNone(loh.amount)
        other = classify_message("Amop feels a healing touch.")
        self.assertEqual(other.target, "Amop")
        self.assertIsNone(other.amount)


class HealFightTests(unittest.TestCase):
    def test_mend_and_lay_on_hands_count_in_healing_and_meters(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        log = root / "eqlog_Zasariz_qeynos.txt"
        log.write_text(
            "\n".join([
                "[Wed Oct 01 12:00:00 2026] You have entered Befallen.",
                "[Wed Oct 01 12:00:01 2026] You slash a rat for 10 points of damage.",
                "[Wed Oct 01 12:00:02 2026] You mend your wounds and heal some damage.",
                "[Wed Oct 01 12:00:03 2026] You feel a healing touch.",
                "[Wed Oct 01 12:00:04 2026] You healed yourself for 40 hit points by Mend.",
                "[Wed Oct 01 12:00:05 2026] You healed Zasariz for 90 hit points by Lay on Hands.",
                "[Wed Oct 01 12:00:06 2026] You healed yourself for 12 hit points by Light Healing.",
                "[Wed Oct 01 12:00:07 2026] You have slain a rat!",
            ]) + "\n",
            encoding="utf-8",
        )
        service = ParserService(user_data=root / "user", db_path=root / "parser.db")
        self.addCleanup(service.close)
        service.replay(log)
        fights = service.list_fights("Zasariz")["fights"]
        self.assertTrue(fights)
        detail = service.fight_detail(int(fights[0]["id"]))
        rows = detail["healing"]["rows"]
        spells = {(row["source"], row["spell"], row["actual"], row["hits"]) for row in rows}
        self.assertIn(("Zasariz", "Mend", 40, 1), spells)
        self.assertIn(("Zasariz", "Lay on Hands", 90, 1), spells)
        self.assertIn(("Zasariz", "Light Healing", 12, 1), spells)
        meters = service.meters("Zasariz", "fight")
        you = next(row for row in meters["rows"] if row["source"] == "Zasariz")
        self.assertGreaterEqual(you["heals"], 142)
        self.assertGreaterEqual(you["heal_hits"], 3)

    def test_unknown_amount_mend_still_counts_as_a_hit(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        log = root / "eqlog_Zasariz_qeynos.txt"
        log.write_text(
            "\n".join([
                "[Wed Oct 01 12:00:01 2026] You slash a rat for 10 points of damage.",
                "[Wed Oct 01 12:00:02 2026] You mend your wounds and heal some damage.",
                "[Wed Oct 01 12:00:03 2026] You feel a healing touch.",
                "[Wed Oct 01 12:00:04 2026] You have slain a rat!",
            ]) + "\n",
            encoding="utf-8",
        )
        service = ParserService(user_data=root / "user", db_path=root / "parser.db")
        self.addCleanup(service.close)
        service.replay(log)
        fight_id = int(service.list_fights("Zasariz")["fights"][0]["id"])
        detail = service.fight_detail(fight_id)
        by_spell = {row["spell"]: row for row in detail["healing"]["rows"]}
        self.assertEqual(by_spell["Mend"]["hits"], 1)
        self.assertTrue(by_spell["Mend"]["amount_unknown"])
        self.assertEqual(by_spell["Lay on Hands"]["hits"], 1)
        meters = service.meters("Zasariz", "fight")
        you = next(row for row in meters["rows"] if row["source"] == "Zasariz")
        self.assertEqual(you["unknown_heals"], 2)
        self.assertEqual(you["heal_hits"], 2)
