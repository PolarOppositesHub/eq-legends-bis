"""Live UI reads must not answer 503 while the parser is not rebuilding (1.1.27).

1.1.26: read_guard took the shared db.lock and gave up after 1.5 s, answering
503 "rebuilding". Five overlays plus Overview polling a large parser.db while
the live tail wrote lines queued behind that one lock, so normal play produced
spurious 503s and the overlays backed off. Reads now use their own read-only
WAL snapshot connection. A real replay or rebuild still answers 503.
"""

from __future__ import annotations

import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402
from app.parser import api as parser_api  # noqa: E402
from app.parser.service import ParserService  # noqa: E402

READ_URLS = [
    "/api/parser/fights?character=Zasariz",
    "/api/parser/loot?character=Zasariz",
    "/api/parser/roster?character=Zasariz",
    "/api/parser/pets?character=Zasariz",
    "/api/parser/meters?character=Zasariz",
    "/api/parser/meters?character=Zasariz&scope=zone",
    "/api/parser/alerts",
    "/api/parser/alerts/recent",
    "/api/parser/dashboards/overview?character=Zasariz",
    "/api/parser/dashboards/overlay?character=Zasariz&kind=con",
    "/api/parser/dashboards/overlay?character=Zasariz&kind=xp",
    "/api/parser/dashboards/loot?character=Zasariz",
    "/api/parser/dashboards/leveling?character=Zasariz",
    "/api/parser/dashboards/considered?character=Zasariz",
    "/api/parser/dashboards/raids?character=Zasariz",
]


def _wait_until(predicate, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.05)
    return False


class LiveReadSnapshotTests(unittest.TestCase):
    def _setup(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.log = root / "eqlog_Zasariz_qeynos.txt"
        self.log.write_text(
            "\n".join([
                "[Wed Dec 30 00:00:00 2026] You have entered The Ruins of Old Paineel.",
                "[Wed Dec 30 00:00:01 2026] You slash a goblin for 50 points of damage.",
                "[Wed Dec 30 00:00:02 2026] You have slain a goblin!",
                "[Wed Dec 30 00:00:03 2026] You gain experience! (1.250%)",
                "[Wed Dec 30 00:00:04 2026] a merchant judges you amiably -- looks like a safe win (Lvl: 20)",
            ]) + "\n",
            encoding="utf-8",
        )
        service = ParserService(user_data=root / "user", db_path=root / "parser.db", idle_seconds=30)
        self.addCleanup(service.close)
        service.replay(self.log)
        parser_api.reset_service(service)
        self.addCleanup(parser_api.reset_service, None)
        return service

    def _hold_lock(self, service):
        held = threading.Event()
        release = threading.Event()

        def hog():
            with service.db.lock:
                held.set()
                release.wait(30)

        worker = threading.Thread(target=hog, daemon=True)
        worker.start()
        self.addCleanup(release.set)
        self.assertTrue(held.wait(5))
        return release

    def test_every_ui_read_answers_200_while_db_lock_is_held_outside_a_replay(self):
        service = self._setup()
        self.assertFalse(service._replaying)
        release = self._hold_lock(service)
        client = TestClient(app)
        for url in READ_URLS:
            began = time.perf_counter()
            res = client.get(url)
            waited = time.perf_counter() - began
            self.assertEqual(res.status_code, 200, (url, res.text[:200]))
            self.assertLess(waited, 1.5, url)
        release.set()

    def test_concurrent_overlay_polls_during_live_tail_never_503(self):
        service = self._setup()
        service.start_live(self.log, from_end=True)
        self.addCleanup(service.stop_live)
        stop = threading.Event()
        statuses: list[int] = []
        errors: list[str] = []

        def poller(url):
            client = TestClient(app)
            while not stop.is_set():
                try:
                    statuses.append(client.get(url).status_code)
                except Exception as exc:  # pragma: no cover
                    errors.append(repr(exc))
                time.sleep(0.01)

        urls = [
            "/api/parser/dashboards/overview?character=Zasariz",
            "/api/parser/dashboards/overlay?character=Zasariz&kind=xp",
            "/api/parser/dashboards/overlay?character=Zasariz&kind=con",
            "/api/parser/meters?character=Zasariz",
            "/api/parser/meters?character=Zasariz&scope=zone",
            "/api/parser/fights?character=Zasariz",
        ]
        threads = [threading.Thread(target=poller, args=(u,), daemon=True) for u in urls]
        for t in threads:
            t.start()
        with self.log.open("a", encoding="utf-8") as handle:
            for i in range(40):
                sec = 10 + i
                handle.write(f"[Wed Dec 30 00:01:{sec % 60:02d} 2026] You slash a goblin for {20 + i} points of damage.\n")
                handle.write(f"[Wed Dec 30 00:01:{sec % 60:02d} 2026] An off duty Researcher scowls at you, ready to attack -- looks like it would wipe the floor with you! (Lvl: 56)\n")
                handle.flush()
                time.sleep(0.05)
        time.sleep(0.5)
        stop.set()
        for t in threads:
            t.join(5)
        self.assertEqual(errors, [])
        self.assertGreater(len(statuses), 50)
        self.assertEqual(set(statuses), {200})
        overlay = service.dashboard_overlay("Zasariz", "con")
        self.assertEqual(overlay["consider"]["mob"], "An off duty Researcher")

    def test_snapshot_read_does_not_see_uncommitted_writer_rows(self):
        service = self._setup()
        before = len(service.db.list_consider("Zasariz", limit=50))
        with service.db.lock:
            service.db.begin()
            service.db.conn.execute(
                "INSERT INTO consider_events(file_id, generation, offset, ts, character, mob, regard, con_text) "
                "SELECT id, generation, 999999, '2026-12-30T00:05:00', 'Zasariz', 'uncommitted mob', 'x', 'y' FROM log_files LIMIT 1"
            )
        try:
            rows = service.dashboard_considered("Zasariz", limit=50)["considered"]
            self.assertEqual(len(rows), before)
            self.assertNotIn("uncommitted mob", [r.get("mob") for r in rows])
        finally:
            with service.db.lock:
                service.db.conn.rollback()
        self.assertFalse(service.db.in_read_snapshot())

    def test_snapshot_read_never_prunes(self):
        service = self._setup()
        calls = []
        original = service.db.prune_fights

        def spy(now):
            calls.append(service.db.in_read_snapshot())
            return original(now)

        service.db.prune_fights = spy  # type: ignore[method-assign]
        service.list_fights("Zasariz")  # writer path still applies retention
        self.assertEqual(calls, [False])
        client = TestClient(app)
        self.assertEqual(client.get("/api/parser/fights?character=Zasariz").status_code, 200)
        self.assertEqual(calls, [False])

    def test_real_replay_still_answers_503(self):
        service = self._setup()
        service._replaying = True
        try:
            client = TestClient(app)
            for url in READ_URLS:
                res = client.get(url)
                self.assertEqual(res.status_code, 503, url)
                self.assertTrue(res.json().get("rebuilding"), url)
        finally:
            service._replaying = False
        self.assertEqual(TestClient(app).get("/api/parser/fights?character=Zasariz").status_code, 200)

    def test_live_consider_publishes_activity_and_updates_con_overlay(self):
        service = self._setup()
        published: list[dict] = []
        original = service.hub.publish

        def capture(event):
            published.append(event)
            return original(event)

        service.hub.publish = capture  # type: ignore[method-assign]
        service.start_live(self.log, from_end=True)
        self.addCleanup(service.stop_live)
        before = service.dashboard_overlay("Zasariz", "con")["consider"]["mob"]
        self.assertEqual(before, "a merchant")
        with self.log.open("a", encoding="utf-8") as handle:
            handle.write(
                "[Wed Dec 30 00:03:58 2026] An off duty Researcher scowls at you, ready to attack -- "
                "looks like it would wipe the floor with you! (Lvl: 56)\n"
            )
            handle.flush()
        self.assertTrue(
            _wait_until(lambda: any(
                row.get("type") == "activity" and "consider" in (row.get("kinds") or [])
                for row in published
            )),
            published,
        )
        activity = next(row for row in published if row.get("type") == "activity" and "consider" in row["kinds"])
        self.assertEqual(activity["character"], "Zasariz")
        client = TestClient(app)
        overlay = client.get("/api/parser/dashboards/overlay?character=Zasariz&kind=con").json()
        self.assertEqual(overlay["consider"]["mob"], "An off duty Researcher")
        self.assertEqual(overlay["consider"]["level"], 56)
        overview = client.get("/api/parser/dashboards/overview?character=Zasariz").json()
        self.assertEqual(overview["consider"]["mob"], "An off duty Researcher")

    def test_consider_spacing_variants_classify(self):
        from app.parser.classify import classify_log_line, classify_message

        for msg in [
            "An off duty Researcher scowls at you, ready to attack -- looks like it would wipe the floor with you! (Lvl: 56)",
            "An off duty Researcher scowls at you, ready to attack--looks like it would wipe the floor with you! (Lvl: 56)",
            "An off duty Researcher scowls at you, ready to attack  --  looks like it would wipe the floor with you!  (Lvl: 56)  ",
            "An off duty Researcher scowls at you, ready to attack — looks like it would wipe the floor with you! (Lvl: 56)",
            "An off duty Researcher scowls at you, ready to attack – looks like it would wipe the floor with you!(Lvl:56)",
        ]:
            event = classify_message(msg)
            self.assertIsNotNone(event, msg)
            self.assertEqual(event.kind, "consider", msg)
            self.assertEqual(event.target, "An off duty Researcher", msg)
            self.assertEqual(event.extra["mob_level"], 56, msg)
        ts, event = classify_log_line(
            "[Wed Dec 30 00:03:58 2026] An off duty Researcher scowls at you, ready to attack -- looks like it would wipe the floor with you! (Lvl: 56)   \r\n"
        )
        self.assertEqual(event.kind, "consider")
        no_level = classify_message("a rat scowls at you, ready to attack -- looks risky")
        self.assertEqual(no_level.kind, "consider")
        self.assertIsNone(no_level.extra["mob_level"])
