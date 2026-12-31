"""Mob hub, packaged data paths, and the other catalog loaders the UI reads.

A stalled eqlwiki fetch must not keep /api/mob-detail open. Local catalog
detail has to answer with fetch=false even when the wiki is unreachable.
"""
from __future__ import annotations

import json
import os
import socket
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402

from app import item_catalog as ic  # noqa: E402
from app import keep_advisor as ka  # noqa: E402
from app import mob_hub as mh  # noqa: E402
from app import quest_hub as qh  # noqa: E402
from app.main import app  # noqa: E402
from app.paths import cache_read_dirs, cache_write_dir, decoded_dir  # noqa: E402
from app.quest_links import data_path  # noqa: E402
from app.wiki_http import http_get  # noqa: E402
from app.zones import list_zones, zone_research_dir  # noqa: E402

DECODED = ROOT / "desktop" / "resources" / "data" / "decoded"


class WikiDeadlineTests(unittest.TestCase):
    def test_http_get_returns_when_the_peer_never_answers(self):
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        port = srv.getsockname()[1]

        def serve():
            try:
                conn, _ = srv.accept()
                time.sleep(8)
                conn.close()
            except OSError:
                pass

        threading.Thread(target=serve, daemon=True).start()
        started = time.time()
        try:
            blob = http_get(f"http://127.0.0.1:{port}/", timeout=1.0)
        finally:
            srv.close()
        self.assertIsNone(blob)
        self.assertLess(time.time() - started, 4.0)


class MobHubLoadTests(unittest.TestCase):
    def test_index_and_local_detail_do_not_need_the_wiki(self):
        payload = mh.search_mobs("Lord Nagafen", limit=5)
        self.assertGreaterEqual(payload["catalog_size"], 7000)
        self.assertTrue(any(row["name"] == "Lord Nagafen" for row in payload["mobs"]))
        self.assertTrue(payload.get("index_path"))
        self.assertTrue(Path(payload["index_path"]).is_file())

        with patch.object(mh, "_http_get", side_effect=AssertionError("wiki fetch")):
            detail = mh.mob_detail("Lord Nagafen", fetch=False)
        self.assertEqual(detail["name"], "Lord Nagafen")
        self.assertTrue(detail["in_index"])
        self.assertGreaterEqual(detail["drop_count"], 1)
        self.assertTrue(detail["drops"])

    def test_fetch_true_still_returns_catalog_drops_when_wiki_fails(self):
        with patch.object(mh, "_http_get", return_value=None):
            detail = mh.mob_detail("Lady Vox", fetch=True)
        self.assertEqual(detail["name"], "Lady Vox")
        self.assertTrue(detail["in_index"])
        self.assertGreaterEqual(detail["catalog_drop_count"], 1)

    def test_mob_detail_api_fetch_false(self):
        client = TestClient(app)
        listed = client.get("/api/mobs", params={"q": "Lady Vox", "limit": 5})
        self.assertEqual(listed.status_code, 200, listed.text[:400])
        body = listed.json()
        self.assertGreaterEqual(body["catalog_size"], 7000)
        self.assertTrue(any(row["name"] == "Lady Vox" for row in body["mobs"]))

        detail = client.post("/api/mob-detail", json={"name": "Lady Vox", "fetch": False})
        self.assertEqual(detail.status_code, 200, detail.text[:400])
        payload = detail.json()
        self.assertEqual(payload["name"], "Lady Vox")
        self.assertIn("drops", payload)
        self.assertGreaterEqual(payload["drop_count"], 1)
        self.assertNotIn("error", payload)


class PackagedDataReferenceTests(unittest.TestCase):
    def test_decoded_dir_finds_mob_and_item_indexes(self):
        decoded = decoded_dir()
        self.assertTrue((decoded / "eqlwiki_mob_names.json").is_file(), decoded)
        self.assertTrue((decoded / "eqlwiki_item_names.json").is_file(), decoded)
        self.assertTrue((decoded / "catalog.json").is_file(), decoded)
        self.assertTrue((DECODED / "eqlwiki_mob_names.json").is_file())

    def test_quest_keep_zone_and_item_loaders(self):
        for name in (
            "eqlwiki_quest_names.json",
            "eqlwiki_item_related_quests.json",
            "epic_quest_items.json",
            "pos_class_tests.json",
        ):
            path = data_path(name)
            self.assertIsNotNone(path, name)
            self.assertTrue(path.is_file(), name)

        quests = qh.search_quests("Worker", limit=5)
        self.assertGreaterEqual(quests["catalog_size"], 1)
        self.assertIn("quests", quests)

        advisor = ka.class_list()
        self.assertGreaterEqual(advisor.get("item_count") or 0, 1)
        self.assertTrue(advisor.get("classes"))

        zones = list_zones()
        self.assertGreaterEqual(len(zones), 56)
        self.assertTrue((zone_research_dir() / "zones_index.json").is_file())

        found = ic.search_items("Cloak of Flames", limit=5)
        names = [row["name"] for row in found.get("items") or []]
        self.assertIn("Cloak of Flames", names)

    def test_cache_write_dir_uses_user_data_when_set(self):
        with tempfile.TemporaryDirectory() as tmp:
            with patch.dict(os.environ, {"EQ_USER_DATA": tmp}, clear=False):
                written = cache_write_dir("eqlwiki-mob-cache")
                # Windows temp dirs can be 8.3 paths (RUNNER~1) while resolve() expands them.
                self.assertEqual(written.resolve(), (Path(tmp) / "eqlwiki-mob-cache").resolve())
                self.assertTrue(written.is_dir())
                reads = cache_read_dirs("eqlwiki-mob-cache")
                self.assertEqual(reads[0].resolve(), written.resolve())

    def test_api_routes_for_audited_views(self):
        client = TestClient(app)
        checks = [
            ("GET", "/api/meta", None),
            ("GET", "/api/item-search?q=cloak%20of%20flames&limit=3", None),
            ("GET", "/api/quests?limit=3", None),
            ("GET", "/api/zones", None),
            ("GET", "/api/zone-detail?zone=Befallen", None),
            ("GET", "/api/keep-advisor", None),
            ("GET", "/api/keep-advisor/classes", None),
            ("GET", "/api/spell-buffs?classes=Wizard", None),
            ("GET", "/api/stances", None),
            ("GET", "/api/races", None),
            ("POST", "/api/quest-detail", {"name": "Worker Scrip Quest", "fetch": False}),
            ("GET", "/api/parser/dashboards/mob?character=Zasariz&name=Lady%20Vox", None),
            ("GET", "/api/parser/companion/maps?character=Zasariz", None),
            ("GET", "/api/parser/dashboards/overlay?character=Zasariz&kind=con", None),
            ("GET", "/api/parser/dashboards/overlay?character=Zasariz&kind=xp", None),
        ]
        for method, path, body in checks:
            if method == "GET":
                response = client.get(path)
            else:
                response = client.post(path, json=body)
            self.assertEqual(response.status_code, 200, f"{path} -> {response.status_code} {response.text[:300]}")
            payload = response.json()
            self.assertIsInstance(payload, dict, path)

        mob = client.get("/api/parser/dashboards/mob", params={"character": "Zasariz", "name": "Lady Vox"})
        hub = mob.json().get("hub") or {}
        self.assertEqual(hub.get("name"), "Lady Vox")
        self.assertGreaterEqual(hub.get("drop_count") or 0, 1)


class IndexFileShapeTests(unittest.TestCase):
    def test_mob_index_rows_have_names(self):
        raw = json.loads((DECODED / "eqlwiki_mob_names.json").read_text(encoding="utf-8"))
        mobs = raw.get("mobs") or []
        self.assertGreaterEqual(len(mobs), 7000)
        self.assertTrue(all(isinstance(row, dict) and row.get("name") for row in mobs[:50]))


if __name__ == "__main__":
    unittest.main()
