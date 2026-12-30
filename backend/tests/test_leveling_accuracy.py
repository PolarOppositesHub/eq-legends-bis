"""Leveling tracker accuracy: sessions, trios, checkpoints, and live backfill."""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.parser.classify import classify_message  # noqa: E402
from app.parser.dashboards import leveling_summary  # noqa: E402
from app.parser.service import ParserService  # noqa: E402


def _write(path: Path, lines: list[str]) -> None:
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


class ClassifyProgressTests(unittest.TestCase):
    def test_login_double_bang_raid_and_prefixed_who(self):
        login = classify_message("Welcome to EverQuest Legends!")
        self.assertEqual(login.kind, "login")
        bang = classify_message("You gain experience!! (1.250%)")
        self.assertEqual(bang.kind, "xp")
        self.assertAlmostEqual(bang.xp_pct, 1.25)
        raid = classify_message("You gain raid experience! (2.000%)")
        self.assertEqual(raid.kind, "xp")
        self.assertTrue(raid.extra.get("raid"))
        who = classify_message("AFK [36 PAL/MNK/SHM] Zasariz (Human) ZONE: Befallen")
        self.assertEqual(who.kind, "who")
        self.assertEqual(who.player_classes, "PAL/MNK/SHM")
        ld = classify_message("LD [20 WAR/CLR/PAL] Amop (Human)")
        self.assertEqual(ld.player_name, "Amop")


class SessionAndTrioTests(unittest.TestCase):
    def test_idle_gap_and_login_split_sessions(self):
        rows = [
            {"ts": datetime(2026, 10, 1, 12, 0, 0), "pct": 5, "offset": 1},
            {"ts": datetime(2026, 10, 1, 12, 5, 0), "pct": 5, "offset": 2},
            {"ts": datetime(2026, 10, 2, 12, 0, 0), "pct": 8, "offset": 3},
            {"ts": datetime(2026, 10, 2, 12, 4, 0), "pct": 8, "offset": 4},
        ]
        summary = leveling_summary(rows, [], classes="PAL/MNK/SHM", level=20)
        # Current session is the second day: first 8 starts the clock, second 8 counts.
        self.assertAlmostEqual(summary["pct_per_hour"], 8 / (4 / 60))
        self.assertIsNotNone(summary["all_time_pct_per_hour"])

        login_split = leveling_summary(
            [
                {"ts": datetime(2026, 10, 1, 12, 0, 0), "pct": 4, "offset": 2},
                {"ts": datetime(2026, 10, 1, 12, 3, 0), "pct": 4, "offset": 3},
                {"ts": datetime(2026, 10, 1, 12, 6, 0), "pct": 10, "offset": 5},
                {"ts": datetime(2026, 10, 1, 12, 9, 0), "pct": 10, "offset": 6},
            ],
            [],
            logins=[{"ts": datetime(2026, 10, 1, 12, 5, 0), "offset": 4}],
        )
        self.assertAlmostEqual(login_split["pct_per_hour"], 10 / (4 / 60))

    def test_who_does_not_reset_the_bar_and_trios_stay_apart(self):
        summary = leveling_summary(
            [
                {"ts": "2026-10-01T12:00:00", "pct": 10, "offset": 2},
                {"ts": "2026-10-01T12:02:00", "pct": 10, "offset": 3},
                {"ts": "2026-10-01T13:00:00", "pct": 7, "offset": 6},
            ],
            [
                {"ts": "2026-10-01T11:59:00", "level": 20, "classes": "PAL/MNK/SHM", "evidence": "who", "offset": 1},
                {"ts": "2026-10-01T12:03:00", "level": 20, "classes": "PAL/MNK/SHM", "evidence": "who", "offset": 4},
                {"ts": "2026-10-01T12:50:00", "level": 12, "classes": "WIZ/ENC/MAG", "evidence": "who", "offset": 5},
            ],
            classes="WIZ/ENC/MAG",
            level=12,
        )
        self.assertEqual(summary["progress_pct"], 7)
        pal = leveling_summary(
            [
                {"ts": "2026-10-01T12:00:00", "pct": 10, "offset": 2},
                {"ts": "2026-10-01T12:02:00", "pct": 10, "offset": 3},
                {"ts": "2026-10-01T13:00:00", "pct": 7, "offset": 6},
            ],
            [
                {"ts": "2026-10-01T11:59:00", "level": 20, "classes": "PAL/MNK/SHM", "evidence": "who", "offset": 1},
                {"ts": "2026-10-01T12:50:00", "level": 12, "classes": "WIZ/ENC/MAG", "evidence": "who", "offset": 5},
            ],
            classes="PAL/MNK/SHM",
            level=20,
        )
        self.assertEqual(pal["progress_pct"], 20)

    def test_percentless_death_checkpoint_and_unknown_progress(self):
        empty = leveling_summary([], [])
        self.assertTrue(empty["progress_unknown"])
        self.assertIsNone(empty["progress_pct"])
        partial = leveling_summary(
            [
                {"ts": "2026-10-01T12:00:00", "pct": 20, "offset": 1},
                {"ts": "2026-10-01T12:01:00", "pct": None, "offset": 2},
            ],
            [{"ts": "2026-10-01T11:00:00", "level": 10, "evidence": "level_line", "offset": 0}],
        )
        self.assertEqual(partial["progress_pct"], 20)
        self.assertIn("at least 20.0%", partial["bar_note"])
        died = leveling_summary(
            [{"ts": "2026-10-01T12:00:00", "pct": 20, "offset": 2}],
            [{"ts": "2026-10-01T11:00:00", "level": 10, "evidence": "level_line", "offset": 1}],
            deaths=[{"ts": "2026-10-01T12:05:00", "kind": "death", "target": "You", "offset": 3}],
        )
        self.assertTrue(died["death_uncertain"])
        self.assertIn("Death logged", died["bar_note"])
        checked = leveling_summary(
            [
                {"ts": "2026-10-01T12:00:00", "pct": 20, "offset": 2},
                {"ts": "2026-10-01T12:10:00", "pct": 5, "offset": 4},
            ],
            [{"ts": "2026-10-01T11:00:00", "level": 10, "evidence": "level_line", "offset": 1}],
            checkpoint={"pct": 40, "offset": 3, "file_id": 0, "generation": 0, "ts": "2026-10-01T12:05:00"},
        )
        self.assertEqual(checked["progress_pct"], 45)
        self.assertEqual(checked["baseline_source"], "From checkpoint")

    def test_nonsequential_jump_needs_recalibration(self):
        summary = leveling_summary(
            [{"ts": "2026-10-01T12:00:00", "pct": 15, "offset": 2}],
            [
                {"ts": "2026-10-01T11:00:00", "level": 12, "evidence": "level_line", "offset": 1},
                {"ts": "2026-10-01T12:10:00", "level": 21, "evidence": "level_line", "offset": 3},
            ],
        )
        self.assertTrue(summary["needs_recalibration"])


class ServiceLevelingTests(unittest.TestCase):
    def _service(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        service = ParserService(user_data=root / "user", db_path=root / "parser.db")
        self.addCleanup(service.close)
        return service, root

    def test_who_mid_level_live_backfill_scope_and_overlay_parity(self):
        service, root = self._service()
        log = root / "eqlog_Zasariz_qeynos.txt"
        _write(log, [
            "[Wed Oct 01 12:00:00 2026] Welcome to EverQuest Legends!",
            "[Wed Oct 01 12:00:01 2026] [20 PAL/MNK/SHM] Zasariz (Human) ZONE: Befallen",
            "[Wed Oct 01 12:00:02 2026] You have gained a level! Welcome to level 20!",
            "[Wed Oct 01 12:00:10 2026] You gain experience! (10.000%)",
            "[Wed Oct 01 12:00:20 2026] [20 PAL/MNK/SHM] Zasariz (Human) ZONE: Befallen",
            "[Wed Oct 01 12:00:30 2026] You gain experience! (5.000%)",
        ])
        service.replay(log)
        summary = service.dashboard_leveling("Zasariz")
        self.assertEqual(summary["progress_pct"], 15)
        overlay = service.dashboard_overlay("Zasariz", "xp")
        overview = service.dashboard_overview("Zasariz")
        self.assertEqual(overlay["progress_pct"], summary["progress_pct"])
        self.assertEqual(overview["leveling"]["progress_pct"], summary["progress_pct"])
        self.assertEqual(overlay["pct_per_hour"], summary["pct_per_hour"])

        service.set_xp_checkpoint("Zasariz", 40)
        with log.open("a", encoding="utf-8") as handle:
            handle.write("[Wed Oct 01 12:01:00 2026] You gain experience! (3.000%)\n")
        service.replay(log)
        after = service.dashboard_leveling("Zasariz")
        self.assertEqual(after["progress_pct"], 43)
        self.assertEqual(after["baseline_source"], "From checkpoint")

        live = root / "eqlog_Zasariz_qeynos.txt"
        with live.open("a", encoding="utf-8") as handle:
            handle.write("[Wed Oct 01 12:02:00 2026] You gain experience! (2.000%)\n")
            handle.write("[Wed Oct 01 12:02:01 2026] You have gained a level! Welcome to level 21!\n")
        service.start_live(live, from_end=True)
        time.sleep(0.4)
        live_summary = service.dashboard_leveling("Zasariz")
        service.stop_live()
        self.assertEqual(live_summary["level"], 21)
        self.assertEqual(live_summary["progress_pct"], 0)

    def test_duplicate_and_truncated_logs_and_server_scope(self):
        service, root = self._service()
        first = root / "eqlog_Zasariz_qeynos.txt"
        copy = root / "copy" / "eqlog_Zasariz_qeynos.txt"
        copy.parent.mkdir()
        other = root / "eqlog_Zasariz_freeport.txt"
        lines = [
            "[Wed Oct 01 12:00:00 2026] You have gained a level! Welcome to level 10!",
            "[Wed Oct 01 12:00:10 2026] You gain experience! (10.000%)",
        ]
        _write(first, lines)
        _write(copy, lines)
        _write(other, [
            "[Wed Oct 01 12:00:00 2026] You have gained a level! Welcome to level 10!",
            "[Wed Oct 01 12:00:10 2026] You gain experience! (50.000%)",
        ])
        service.replay(first)
        service.replay(copy)
        service.replay(other)
        qeynos = service.dashboard_leveling("Zasariz")
        self.assertLess(qeynos["progress_pct"], 60)
        copy.unlink()
        first.write_text(
            "[Wed Oct 01 13:00:00 2026] You have gained a level! Welcome to level 11!\n"
            "[Wed Oct 01 13:00:10 2026] You gain experience! (4.000%)\n",
            encoding="utf-8",
        )
        service.replay(first)
        truncated = service.dashboard_leveling("Zasariz")
        self.assertEqual(truncated["progress_pct"], 4)

    def test_reset_session_and_kills_to_level(self):
        service, root = self._service()
        log = root / "eqlog_Zasariz_qeynos.txt"
        _write(log, [
            "[Wed Oct 01 12:00:00 2026] You have gained a level! Welcome to level 10!",
            "[Wed Oct 01 12:00:05 2026] You have slain a rat!",
            "[Wed Oct 01 12:00:06 2026] You gain experience! (10.000%)",
            "[Wed Oct 01 12:00:15 2026] You have slain a rat!",
            "[Wed Oct 01 12:00:16 2026] You gain experience! (10.000%)",
        ])
        service.replay(log)
        summary = service.dashboard_leveling("Zasariz")
        self.assertIsNotNone(summary["kills_to_level"])
        reset = service.reset_xp_session("Zasariz")
        self.assertIsNone(reset["pct_per_hour"])
