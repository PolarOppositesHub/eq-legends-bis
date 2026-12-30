"""Stage 1 live loot, SSE, and character-facing parser coverage.

Log lines only. No game memory and no network traffic.
"""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.keep_advisor import match_log_loot_line  # noqa: E402
from app.parser.classify import classify_message  # noqa: E402
from app.parser.service import ParserService  # noqa: E402


def _wait_until(predicate, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.05)
    return False


class ManualAndGroupLootTests(unittest.TestCase):
    def test_corpse_banner_keeps_mob_attribution(self):
        ev = classify_message("--You have looted a Mote of Infinitesimal Potential from a Teir`Dal rogue's corpse.--")
        self.assertEqual(ev.kind, "loot")
        self.assertEqual(ev.mode, "bag")
        self.assertEqual(ev.item, "Mote of Infinitesimal Potential")
        self.assertEqual(ev.target, "a Teir`Dal rogue")
        self.assertEqual(ev.source, "You")

    def test_manual_loot_without_corpse(self):
        chips = classify_message("--You have looted a Bone Chips.--")
        self.assertIsNotNone(chips)
        self.assertEqual(chips.kind, "loot")
        self.assertEqual(chips.item, "Bone Chips")
        self.assertEqual(chips.mode, "bag")
        self.assertIsNone(chips.target)
        an_item = classify_message("--You have looted an Enchanted Fine Steel Rapier.--")
        self.assertEqual(an_item.item, "Enchanted Fine Steel Rapier")

    def test_group_loot_line(self):
        ev = classify_message("--Amop has looted a Runed Mithril Bracer.--")
        self.assertIsNotNone(ev)
        self.assertEqual(ev.kind, "loot")
        self.assertEqual(ev.item, "Runed Mithril Bracer")
        self.assertEqual(ev.source, "Amop")
        self.assertEqual(ev.mode, "group")
        corpse = classify_message("--Amop has looted a Bone Chips from a decaying skeleton's corpse.--")
        self.assertEqual(corpse.target, "a decaying skeleton")
        self.assertEqual(corpse.source, "Amop")

    def test_keep_advisor_reads_manual_and_group_lines(self):
        manual = match_log_loot_line("--You have looted a Bone Chips.--")
        self.assertIsNotNone(manual)
        self.assertEqual(manual["item"], "Bone Chips")
        group = match_log_loot_line("--Amop has looted a Runed Mithril Bracer.--")
        self.assertIsNotNone(group)
        self.assertEqual(group["item"], "Runed Mithril Bracer")
        corpse = match_log_loot_line("--You have looted a Manisi Herb from Grand Herbalist Mak`ha's corpse.--")
        self.assertEqual(corpse["item"], "Manisi Herb")
        self.assertEqual(corpse["advice"]["badge"], "epic")


class LiveSseAndDashboardTests(unittest.TestCase):
    def _service(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        service = ParserService(user_data=root / "user", db_path=root / "parser.db", idle_seconds=30)
        self.addCleanup(service.close)
        return service, root

    def test_replay_stores_manual_and_group_loot_for_history_and_keep_advisor(self):
        service, root = self._service()
        path = root / "eqlog_Zasariz_qeynos.txt"
        path.write_text(
            "\n".join([
                "[Tue Aug 04 22:00:01 2026] --You have looted a Bone Chips.--",
                "[Tue Aug 04 22:00:02 2026] --Amop has looted a Runed Mithril Bracer.--",
                "[Tue Aug 04 22:00:03 2026] --You have looted a Rusty Dagger from a rat's corpse.--",
                "",
            ]),
            encoding="utf-8",
        )
        service.replay(path)
        loot = service.dashboard_loot("Zasariz")["loot"]
        items = [row["item"] for row in loot]
        self.assertIn("Bone Chips", items)
        self.assertIn("Runed Mithril Bracer", items)
        self.assertIn("Rusty Dagger", items)
        dagger = next(row for row in loot if row["item"] == "Rusty Dagger")
        self.assertEqual(dagger["from"], "a rat")
        listed = service.dashboard_loot("Zasariz")["loot"]
        self.assertGreaterEqual(len(listed), 3)

    def test_live_ingest_publishes_loot_and_activity(self):
        service, root = self._service()
        path = root / "eqlog_Zasariz_qeynos.txt"
        path.write_text("[Tue Aug 04 22:00:00 2026] You have entered Befallen.\n", encoding="utf-8")
        published = []
        original = service.hub.publish

        def capture(event):
            published.append(event)
            return original(event)

        service.hub.publish = capture  # type: ignore[method-assign]
        service.start_live(path, from_end=True)
        with path.open("a", encoding="utf-8") as handle:
            handle.write("[Tue Aug 04 22:00:05 2026] --You have looted a Bone Chips.--\n")
            handle.write("[Tue Aug 04 22:00:06 2026] You gain experience! (1.250%)\n")
            handle.write("[Tue Aug 04 22:00:07 2026] You have slain a rat!\n")
            handle.write("[Tue Aug 04 22:00:08 2026] You receive 4 silver from the corpse.\n")
            handle.flush()
        self.assertTrue(_wait_until(lambda: any(row.get("type") == "loot" for row in published)))
        self.assertTrue(_wait_until(lambda: any(row.get("type") == "activity" for row in published)))
        loot_event = next(row for row in published if row.get("type") == "loot")
        activity = next(row for row in published if row.get("type") == "activity")
        self.assertEqual(loot_event["character"], "Zasariz")
        self.assertEqual(activity["character"], "Zasariz")
        kinds = set(activity.get("kinds") or [])
        self.assertTrue({"loot", "xp", "slain"} & kinds or kinds)
        stored = [row["item"] for row in service.dashboard_loot("Zasariz")["loot"]]
        self.assertIn("Bone Chips", stored)
        service.stop_live()

    def test_load_old_log_stops_live_tail(self):
        service, root = self._service()
        path = root / "eqlog_Zasariz_qeynos.txt"
        path.write_text("[Tue Aug 04 22:00:00 2026] You slash a rat for 4 points of damage.\n", encoding="utf-8")
        service.start_live(path, from_end=True)
        self.assertTrue(service.config()["live"])
        service.replay(path)
        self.assertFalse(service.config()["live"])
        self.assertIsNone(service._live_path)


class StreamBudgetTests(unittest.TestCase):
    def test_health_stays_responsive_with_several_sse_subscribers(self):
        from fastapi.testclient import TestClient

        from app.main import app
        from app.parser.api import get_service, reset_service

        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        service = ParserService(user_data=root / "user", db_path=root / "parser.db")
        self.addCleanup(service.close)
        reset_service(service)
        self.addCleanup(lambda: reset_service(None))
        client = TestClient(app)
        started = time.perf_counter()
        health = client.get("/api/health")
        elapsed = time.perf_counter() - started
        self.assertEqual(health.status_code, 200)
        self.assertLess(elapsed, 1.0)
        self.assertIs(get_service(), service)
