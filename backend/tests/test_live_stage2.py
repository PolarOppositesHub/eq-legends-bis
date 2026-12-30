"""Stage 2 live status, diagnose, and isolated test events.

Log files and eqclient.ini only. No game memory and no network traffic.
"""

from __future__ import annotations

import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from app.parser.eqclient import parse_log_flag, read_eq_log_flag  # noqa: E402
from app.parser.service import ParserService  # noqa: E402
from app.version import __version__  # noqa: E402


def _wait_until(predicate, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if predicate():
            return True
        time.sleep(0.05)
    return False


class EqClientLogFlagTests(unittest.TestCase):
    def test_log_true_false_and_missing(self):
        self.assertEqual(parse_log_flag("Log=TRUE")["enabled"], True)
        self.assertEqual(parse_log_flag("Log=FALSE")["enabled"], False)
        self.assertEqual(parse_log_flag("[Defaults]\nFoo=1\n")["found"], False)

    def test_missing_ini_asks_for_log_on(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        body = read_eq_log_flag(tmp.name)
        self.assertTrue(body["missing"])
        self.assertIn("/log on", body["reminder"])


class LiveStatusAndDiagnoseTests(unittest.TestCase):
    def _service(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        install = root / "EverQuest Legends"
        logs = install / "Logs"
        logs.mkdir(parents=True)
        (install / "eqclient.ini").write_text("[Defaults]\nLog=TRUE\n", encoding="utf-8")
        path = logs / "eqlog_Zasariz_qeynos.txt"
        path.write_text("[Tue Aug 04 22:00:00 2026] You have entered Befallen.\n", encoding="utf-8")
        service = ParserService(user_data=root / "user", db_path=root / "parser.db", idle_seconds=30)
        self.addCleanup(service.close)
        service.set_eq_folder(str(install))
        return service, path

    def test_version_is_1_1_26(self):
        self.assertEqual(__version__, "1.1.27")

    def test_live_status_waiting_then_event_age(self):
        service, path = self._service()
        idle = service.live_status(str(path))
        self.assertFalse(idle["live"])
        self.assertEqual(idle["character"], "Zasariz")
        self.assertEqual(idle["server"], "qeynos")
        self.assertTrue(idle["file"]["exists"])
        self.assertTrue(idle["log_flag"]["enabled"])
        service.start_live(path, from_end=True)
        waiting = service.live_status()
        self.assertTrue(waiting["live"])
        self.assertEqual(waiting["live_lines"], 0)
        with path.open("a", encoding="utf-8") as handle:
            handle.write("[Tue Aug 04 22:00:05 2026] You slash a rat for 4 points of damage.\n")
            handle.flush()
        self.assertTrue(_wait_until(lambda: service.live_status()["live_lines"] > 0))
        live = service.live_status()
        self.assertIsNotNone(live["last_event_at"])
        self.assertGreaterEqual(live["last_event_age"], 0)
        service.stop_live()

    def test_diagnose_reports_log_false_and_file_stat(self):
        service, path = self._service()
        ini = Path(service.eq_folder()) / "eqclient.ini"
        ini.write_text("[Defaults]\nLog=FALSE\n", encoding="utf-8")
        body = service.live_diagnose(str(path))
        checks = {row["id"]: row for row in body["checks"]}
        self.assertTrue(checks["log_file"]["ok"])
        self.assertFalse(checks["eqclient_log"]["ok"])
        self.assertIn("/log on", checks["eqclient_log"]["detail"] + checks["eqclient_log"].get("reminder", ""))
        self.assertTrue(checks["file_stat"]["ok"])
        self.assertIsNotNone(checks["file_stat"]["size"])
        self.assertIn("sse", checks)

    def test_isolated_test_event_does_not_store_fights_or_loot(self):
        service, path = self._service()
        published = []
        original = service.hub.publish

        def capture(event):
            published.append(event)
            return original(event)

        service.hub.publish = capture  # type: ignore[method-assign]
        before = service.list_fights(character="Zasariz")
        payload = service.live_test("abc123")
        self.assertEqual(payload["type"], "live_test")
        self.assertEqual(payload["nonce"], "abc123")
        self.assertTrue(payload["isolated"])
        self.assertTrue(any(row.get("type") == "live_test" for row in published))
        after = service.list_fights(character="Zasariz")
        self.assertEqual(before.get("fights"), after.get("fights"))
        loot = service.dashboard_loot("Zasariz")["loot"]
        self.assertEqual(loot, [])
        verify = service.verify_tail()
        self.assertFalse(verify["ok"])
        service.start_live(path, from_end=True)
        self.assertTrue(service.verify_tail()["ok"])
        service.stop_live()

    def test_live_status_api(self):
        from fastapi.testclient import TestClient

        from app.main import app
        from app.parser.api import reset_service

        service, path = self._service()
        reset_service(service)
        self.addCleanup(lambda: reset_service(None))
        client = TestClient(app)
        status = client.get("/api/parser/live-status", params={"path": str(path)})
        self.assertEqual(status.status_code, 200)
        self.assertEqual(status.json()["character"], "Zasariz")
        diagnose = client.get("/api/parser/live-diagnose", params={"path": str(path)})
        self.assertEqual(diagnose.status_code, 200)
        self.assertGreaterEqual(len(diagnose.json()["checks"]), 4)
        tested = client.post("/api/parser/live-test", json={"nonce": "api-1"})
        self.assertEqual(tested.status_code, 200)
        self.assertEqual(tested.json()["nonce"], "api-1")
        verified = client.post("/api/parser/live-verify")
        self.assertEqual(verified.status_code, 200)
        self.assertTrue(verified.json()["isolated"])
