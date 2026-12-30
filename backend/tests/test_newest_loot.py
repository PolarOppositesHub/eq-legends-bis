"""Newest-first loot for Keep Advisor, Loot, and Overview recent drops."""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.keep_advisor import loot_feed  # noqa: E402
from app.parser.api import reset_service  # noqa: E402
from app.parser.service import ParserService  # noqa: E402


def _wait_until(predicate, timeout=4.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.05)
    return False


def _loot_line(index: int, item: str) -> str:
    minute, second = divmod(index, 60)
    hour = 22 + minute // 60
    minute = minute % 60
    return (
        f"[Tue Aug 04 {hour:02d}:{minute:02d}:{second:02d} 2026] "
        f"--You have looted a {item} from a rat's corpse.--"
    )


class NewestLootTests(unittest.TestCase):
    def _service(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        service = ParserService(user_data=root / "user", db_path=root / "parser.db", idle_seconds=30)
        self.addCleanup(service.close)
        reset_service(service)
        self.addCleanup(reset_service, None)
        return service, root

    def _seed_history(self, service, root, count=100):
        path = root / "eqlog_Zasariz_qeynos.txt"
        lines = ["[Tue Aug 04 21:59:59 2026] You have entered Befallen."]
        for index in range(count):
            item = "Manisi Herb" if index % 5 == 0 else f"Rusty Dagger {index:03d}"
            lines.append(_loot_line(index, item))
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        service.replay(path)
        stored = service.db.list_loot("Zasariz", limit=500)
        self.assertGreaterEqual(len(stored), count)
        return path

    def test_live_drop_is_first_for_keep_advisor_loot_and_overview(self):
        service, root = self._service()
        path = self._seed_history(service, root, count=100)
        service.start_live(path, from_end=True)
        with path.open("a", encoding="utf-8") as handle:
            handle.write(_loot_line(200, "Cloak of Flames") + "\n")
            handle.flush()
        self.assertTrue(
            _wait_until(lambda: any(row["item"] == "Cloak of Flames" for row in service.db.list_loot("Zasariz", limit=500)))
        )

        overlay = loot_feed("Zasariz", limit=20)
        tab = loot_feed("Zasariz", limit=40)
        keep_overlay = loot_feed("Zasariz", keep_only=True, limit=20)
        keep_tab = loot_feed("Zasariz", keep_only=True, limit=40)
        loot_tab = service.dashboard_loot("Zasariz", limit=40)["loot"]
        overview = service.dashboard_overview("Zasariz")

        self.assertEqual(overlay["loot"][0]["item"], "Cloak of Flames")
        self.assertEqual(tab["loot"][0]["item"], "Cloak of Flames")
        self.assertEqual(keep_overlay["loot"][0]["item"], "Cloak of Flames")
        self.assertEqual(keep_tab["loot"][0]["item"], "Cloak of Flames")
        self.assertEqual(loot_tab[0]["item"], "Cloak of Flames")
        self.assertEqual(overview["recent_loots"][0]["item"], "Cloak of Flames")
        self.assertEqual(len(overlay["loot"]), 20)
        self.assertEqual(len(tab["loot"]), 40)
        self.assertLessEqual(len(overview["recent_loots"]), 8)
        service.stop_live()

    def test_character_filter_is_case_insensitive_and_parser_loot_stays_chronological(self):
        service, root = self._service()
        self._seed_history(service, root, count=100)
        newest = service.dashboard_loot("zasariz", limit=20)["loot"]
        overview = service.dashboard_overview("ZASARIZ")
        chrono = service.list_economy("Zasariz", limit=3)["loot"]
        stored_newest = service.db.list_loot("zasariz", limit=3, newest=True)

        self.assertEqual(newest[0]["item"], "Rusty Dagger 099")
        self.assertEqual(overview["recent_loots"][0]["item"], "Rusty Dagger 099")
        self.assertEqual(chrono[0]["item"], "Manisi Herb")
        self.assertEqual(stored_newest[0]["item"], "Rusty Dagger 099")
        self.assertEqual(len(service.db.list_loot("ZaSaRiZ", limit=20, newest=True)), 20)


if __name__ == "__main__":
    unittest.main()
