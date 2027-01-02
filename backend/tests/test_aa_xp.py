"""AA experience ticks, ability-point lines, and overlay session stats."""

from __future__ import annotations

import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.parser.classify import classify_message  # noqa: E402
from app.parser.dashboards import leveling_summary  # noqa: E402
from app.parser.service import ParserService  # noqa: E402


class AaClassifyTests(unittest.TestCase):
    def test_alternate_experience_ticks_and_percents(self):
        tick = classify_message("You have gained alternate experience!!")
        self.assertEqual(tick.kind, "aa_xp")
        self.assertIsNone(tick.xp_pct)
        self.assertFalse(tick.party_xp)

        short = classify_message("You gain alternate experience!")
        self.assertEqual(short.kind, "aa_xp")

        pct = classify_message("You have gained alternate experience!! (2.500%)")
        self.assertEqual(pct.kind, "aa_xp")
        self.assertAlmostEqual(pct.xp_pct, 2.5)

        party = classify_message("You gain party alternate experience!!")
        self.assertEqual(party.kind, "aa_xp")
        self.assertTrue(party.party_xp)

        bonus = classify_message("You have gained alternate experience (with a bonus)!")
        self.assertEqual(bonus.kind, "aa_xp")
        self.assertTrue(bonus.extra.get("bonus"))

        regular = classify_message("You gain experience! (1.250%)")
        self.assertEqual(regular.kind, "xp")
        self.assertAlmostEqual(regular.xp_pct, 1.25)

    def test_ability_point_lines_with_and_without_totals(self):
        one = classify_message("You have gained an ability point!  You now have 3 ability points.")
        self.assertEqual(one.kind, "level")
        self.assertEqual(one.ability_points, 1)
        self.assertEqual(one.ability_total, 3)

        bare = classify_message("You have gained an ability point!")
        self.assertEqual(bare.ability_points, 1)
        self.assertIsNone(bare.ability_total)

        many = classify_message("You have gained 2 ability points!  You now have 5 ability points.")
        self.assertEqual(many.ability_points, 2)
        self.assertEqual(many.ability_total, 5)

        alt = classify_message("You have gained 2 alternate ability points!")
        self.assertEqual(alt.ability_points, 2)

        singular = classify_message("You have gained an ability point! You now have 1 ability point.")
        self.assertEqual(singular.ability_points, 1)
        self.assertEqual(singular.ability_total, 1)


class AaSessionTests(unittest.TestCase):
    def test_aa_pace_counts_ticks_points_and_optional_percents(self):
        t0 = datetime(2026, 10, 1, 12, 0, 0)
        t1 = datetime(2026, 10, 1, 12, 5, 0)
        t2 = datetime(2026, 10, 1, 12, 10, 0)
        summary = leveling_summary(
            [
                {"ts": t0, "pct": 10, "offset": 1},
                {"ts": t2, "pct": 10, "offset": 4},
            ],
            [
                {"ts": t0, "ability_points": 1, "ability_total": 10, "evidence": "ability", "offset": 2},
                {"ts": t2, "ability_points": 1, "ability_total": 11, "evidence": "ability", "offset": 5},
            ],
            classes="PAL/MNK/SHM",
            level=20,
            aa_xp_rows=[
                {"ts": t0, "pct": None, "offset": 1},
                {"ts": t1, "pct": None, "offset": 3},
                {"ts": t2, "pct": None, "offset": 4},
            ],
        )
        self.assertEqual(summary["aa_total"], 11)
        self.assertEqual(summary["aa_session_points"], 2)
        self.assertEqual(summary["aa_session_gains"], 3)
        self.assertAlmostEqual(summary["aa_per_hour"], 6.0)
        # First tick starts the clock; two later ticks across 10 minutes is 12/hr.
        self.assertAlmostEqual(summary["aa_gains_per_hour"], 12.0)
        self.assertIsNone(summary["aa_pct_per_hour"])
        self.assertIsNone(summary["aa_progress_pct"])
        self.assertFalse(summary["aa_bar_known"])

        with_pct = leveling_summary(
            [{"ts": t0, "pct": 10, "offset": 1}],
            [{"ts": t0, "ability_points": 1, "ability_total": 4, "evidence": "ability", "offset": 2}],
            aa_xp_rows=[
                {"ts": t1, "pct": 20, "offset": 3},
                {"ts": t2, "pct": 20, "offset": 4},
            ],
        )
        self.assertAlmostEqual(with_pct["aa_pct_per_hour"], 120.0)
        self.assertEqual(with_pct["aa_progress_pct"], 40)
        self.assertTrue(with_pct["aa_bar_known"])
        self.assertEqual(with_pct["aa_latest"]["pct"], 20)


class AaOverlayServiceTests(unittest.TestCase):
    def test_replay_stores_aa_ticks_and_overlay_payload(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        log = root / "eqlog_Zasariz_qeynos.txt"
        log.write_text(
            "\n".join([
                "[Wed Oct 01 12:00:00 2026] Welcome to EverQuest Legends!",
                "[Wed Oct 01 12:00:01 2026] You gain experience! (10.000%)",
                "[Wed Oct 01 12:00:01 2026] You have gained alternate experience!!",
                "[Wed Oct 01 12:00:02 2026] You have gained an ability point!  You now have 4 ability points.",
                "[Wed Oct 01 12:05:00 2026] You gain experience! (10.000%)",
                "[Wed Oct 01 12:05:00 2026] You have gained alternate experience!!",
                "[Wed Oct 01 12:10:00 2026] You gain party experience! (5.000%)",
                "[Wed Oct 01 12:10:00 2026] You gain party alternate experience!!",
                "[Wed Oct 01 12:10:01 2026] You have gained an ability point!  You now have 5 ability points.",
            ]) + "\n",
            encoding="utf-8",
        )
        service = ParserService(user_data=root / "user", db_path=root / "parser.db")
        self.addCleanup(service.close)
        service.replay(log)
        overlay = service.dashboard_overlay("Zasariz", "xp")
        self.assertEqual(overlay["kind"], "xp")
        self.assertEqual(overlay["aa_total"], 5)
        self.assertEqual(overlay["aa_session_points"], 2)
        self.assertEqual(overlay["aa_session_gains"], 3)
        self.assertEqual(overlay["aa_xp_lines"], 3)
        self.assertEqual(overlay["aa_xp_lines_without_percent"], 3)
        self.assertIsNone(overlay["aa_progress_pct"])
        self.assertIsNotNone(overlay["aa_latest"])
        self.assertEqual(overlay["aa_latest_point"]["ability_total"], 5)
        self.assertAlmostEqual(overlay["progress_pct"], 25.0)
        leveling = service.dashboard_leveling("Zasariz")
        self.assertEqual(leveling["aa_session_gains"], 3)
        self.assertEqual(service.db.count_where("aa_xp_events"), 3)
