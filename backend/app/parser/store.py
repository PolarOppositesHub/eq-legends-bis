"""SQLite storage for parser events, fights, and roster.

Keys are ``(file, generation, byte offset)``. Re-reading a log inserts nothing
new. A truncation bumps ``generation`` so the recycled offsets are a new session.
Raw log lines are not stored. Drill-down re-reads the fight's byte range from
the log file.

Fight rows in this same database are the saved history. ``fight_retention_days``
in ``settings`` prunes closed fights (0 keeps everything). Clearing deletes one
character's fights and combat events. It leaves settings, manual and automatic
pet bindings, dismissed pet prompts, the group allowlist, /who loadouts, and
other characters in place.
"""

from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timedelta
from contextlib import contextmanager
from pathlib import Path

from .breakdown import Breakdown
from .consider import enrich_consider, faction_from_regard
from .fights import FightState, SourceAgg
from .models import ParsedEvent

# 1 is a 1.1.0 database: fights exist, fight breakdowns do not. Bump this when
# derived aggregates change so the next launch rebuilds them from the logs.
# 4 stores AA experience ticks separately from regular XP.
SCHEMA_VERSION = 4
SCHEMA_VERSION_KEY = "schema_version"
# 0 keeps every closed fight. A positive value is a maximum age in days.
RETENTION_DAYS_KEY = "fight_retention_days"

_DERIVED_TABLES = (
    "events",
    "fight_sources",
    "fight_breakdown",
    "fights",
    "loot_events",
    "give_events",
    "merge_events",
    "xp_events",
    "aa_xp_events",
    "level_events",
    "consider_events",
)

_SCHEMA = """
CREATE TABLE IF NOT EXISTS log_files (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL UNIQUE,
    character TEXT,
    server TEXT,
    generation INTEGER NOT NULL DEFAULT 1,
    last_offset INTEGER NOT NULL DEFAULT 0,
    last_size INTEGER NOT NULL DEFAULT 0,
    mtime REAL,
    zone TEXT,
    instance_json TEXT
);

CREATE TABLE IF NOT EXISTS events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    kind TEXT NOT NULL,
    source TEXT,
    target TEXT,
    amount INTEGER,
    amount_full INTEGER,
    spell TEXT,
    verb TEXT,
    damage_type TEXT,
    modifiers TEXT,
    extra TEXT,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS fights (
    id INTEGER PRIMARY KEY,
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    character TEXT,
    zone TEXT,
    instance_json TEXT,
    start_ts TEXT,
    end_ts TEXT,
    start_offset INTEGER,
    end_offset INTEGER,
    last_combat_ts TEXT,
    targets_json TEXT,
    open INTEGER NOT NULL DEFAULT 1,
    player_died INTEGER NOT NULL DEFAULT 0,
    UNIQUE (file_id, generation, start_offset)
);

CREATE TABLE IF NOT EXISTS fight_breakdown (
    fight_id INTEGER PRIMARY KEY,
    payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fight_sources (
    fight_id INTEGER NOT NULL,
    source TEXT NOT NULL,
    source_kind TEXT,
    owner TEXT,
    damage INTEGER NOT NULL DEFAULT 0,
    damage_taken INTEGER NOT NULL DEFAULT 0,
    hits INTEGER NOT NULL DEFAULT 0,
    misses INTEGER NOT NULL DEFAULT 0,
    crits INTEGER NOT NULL DEFAULT 0,
    max_hit INTEGER NOT NULL DEFAULT 0,
    heals INTEGER NOT NULL DEFAULT 0,
    heals_full INTEGER NOT NULL DEFAULT 0,
    heal_hits INTEGER NOT NULL DEFAULT 0,
    unknown_heals INTEGER NOT NULL DEFAULT 0,
    melee INTEGER NOT NULL DEFAULT 0,
    spell_dmg INTEGER NOT NULL DEFAULT 0,
    dot INTEGER NOT NULL DEFAULT 0,
    ds INTEGER NOT NULL DEFAULT 0,
    first_ts TEXT,
    last_ts TEXT,
    PRIMARY KEY (fight_id, source)
);

CREATE TABLE IF NOT EXISTS loot_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    item TEXT,
    qty INTEGER,
    from_name TEXT,
    mode TEXT,
    coin_copper INTEGER,
    coin_text TEXT,
    is_mote INTEGER NOT NULL DEFAULT 0,
    is_wind_rune INTEGER NOT NULL DEFAULT 0,
    result_item TEXT,
    result_tier INTEGER,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS give_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    item TEXT,
    qty INTEGER,
    npc TEXT,
    is_mote INTEGER NOT NULL DEFAULT 0,
    is_wind_rune INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS merge_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    result_item TEXT,
    result_tier INTEGER,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS xp_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    pct REAL,
    party INTEGER NOT NULL DEFAULT 0,
    bonus INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS aa_xp_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    pct REAL,
    party INTEGER NOT NULL DEFAULT 0,
    bonus INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS level_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    level INTEGER,
    classes TEXT,
    evidence TEXT,
    ability_points INTEGER,
    ability_total INTEGER,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS pet_bindings (
    character TEXT NOT NULL,
    pet TEXT NOT NULL,
    owner TEXT,
    evidence TEXT,
    manual INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (character, pet)
);

CREATE TABLE IF NOT EXISTS group_members (
    character TEXT NOT NULL,
    member TEXT NOT NULL,
    PRIMARY KEY (character, member)
);

CREATE TABLE IF NOT EXISTS known_players (
    character TEXT NOT NULL,
    name TEXT NOT NULL,
    class_line TEXT,
    level INTEGER,
    PRIMARY KEY (character, name)
);

CREATE TABLE IF NOT EXISTS pet_candidates (
    character TEXT NOT NULL,
    pet TEXT NOT NULL,
    evidence TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    seen_ts TEXT,
    PRIMARY KEY (character, pet)
);

CREATE TABLE IF NOT EXISTS group_allowlist (
    character TEXT NOT NULL,
    member TEXT NOT NULL,
    PRIMARY KEY (character, member)
);

CREATE TABLE IF NOT EXISTS class_loadouts (
    character TEXT NOT NULL,
    name TEXT NOT NULL,
    classes TEXT NOT NULL,
    level INTEGER,
    seen_ts TEXT,
    PRIMARY KEY (character, name, classes)
);

CREATE TABLE IF NOT EXISTS class_overrides (
    character TEXT PRIMARY KEY,
    classes TEXT,
    level INTEGER,
    ts TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_rules (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS alert_fires (
    rule_id TEXT NOT NULL,
    file_id INTEGER NOT NULL,
    line_offset INTEGER NOT NULL,
    ts TEXT,
    message TEXT,
    PRIMARY KEY (rule_id, file_id, line_offset)
);

CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS consider_events (
    file_id INTEGER NOT NULL,
    generation INTEGER NOT NULL,
    offset INTEGER NOT NULL,
    ts TEXT,
    character TEXT,
    mob TEXT,
    regard TEXT,
    con_text TEXT,
    mob_level INTEGER,
    zone TEXT,
    faction TEXT,
    faction_label TEXT,
    will_attack INTEGER,
    PRIMARY KEY (file_id, generation, offset)
);

CREATE TABLE IF NOT EXISTS favourites (
    character TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    ts TEXT,
    PRIMARY KEY (character, kind, name)
);

CREATE TABLE IF NOT EXISTS user_lockouts (
    character TEXT NOT NULL,
    mob TEXT NOT NULL,
    note TEXT,
    ts TEXT,
    PRIMARY KEY (character, mob)
);
"""


def _iso(ts: datetime | None) -> str | None:
    if ts is None:
        return None
    return ts.strftime("%Y-%m-%dT%H:%M:%S")


def _parse_iso(text: str | None) -> datetime | None:
    if not text:
        return None
    return datetime.strptime(text, "%Y-%m-%dT%H:%M:%S")


class ParserDB:
    def __init__(self, path: str | Path) -> None:
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        # One writer connection, guarded by ``self.lock``. UI reads use their
        # own thread-local read-only connections (see ``read_snapshot``), so a
        # slow dashboard query or a live write no longer blocks other readers.
        self._writer = sqlite3.connect(str(self.path), check_same_thread=False)
        self._writer.row_factory = sqlite3.Row
        self._writer.execute("PRAGMA journal_mode=WAL")
        self._writer.execute("PRAGMA synchronous=NORMAL")
        self._readers = threading.local()
        self._reader_conns: list[sqlite3.Connection] = []
        self._reader_conns_lock = threading.Lock()
        self._closed = False
        self._writer.executescript(_SCHEMA)
        self._migrate()
        self._writer.commit()

    def _migrate(self) -> None:
        """Add loadout columns when a database was created before them."""
        cols = {row[1] for row in self.conn.execute("PRAGMA table_info(level_events)")}
        if "classes" not in cols:
            self.conn.execute("ALTER TABLE level_events ADD COLUMN classes TEXT")
        if "evidence" not in cols:
            self.conn.execute("ALTER TABLE level_events ADD COLUMN evidence TEXT")
        source_cols = {row[1] for row in self.conn.execute("PRAGMA table_info(fight_sources)")}
        if "heal_hits" not in source_cols:
            self.conn.execute("ALTER TABLE fight_sources ADD COLUMN heal_hits INTEGER NOT NULL DEFAULT 0")
        if "unknown_heals" not in source_cols:
            self.conn.execute("ALTER TABLE fight_sources ADD COLUMN unknown_heals INTEGER NOT NULL DEFAULT 0")
        consider_cols = {row[1] for row in self.conn.execute("PRAGMA table_info(consider_events)")}
        if "faction" not in consider_cols:
            self.conn.execute("ALTER TABLE consider_events ADD COLUMN faction TEXT")
        if "faction_label" not in consider_cols:
            self.conn.execute("ALTER TABLE consider_events ADD COLUMN faction_label TEXT")
        if "will_attack" not in consider_cols:
            self.conn.execute("ALTER TABLE consider_events ADD COLUMN will_attack INTEGER")
        self.conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_fights_retention ON fights(open, end_ts, start_ts)"
        )

    @property
    def conn(self) -> sqlite3.Connection | None:
        """Connection for the current thread.

        Inside ``read_snapshot`` on this thread it is that thread's read-only
        connection; everywhere else it is the shared writer connection.
        """
        reader = getattr(self._readers, "conn", None)
        if reader is not None:
            return reader
        return self._writer

    @conn.setter
    def conn(self, value: sqlite3.Connection | None) -> None:
        self._writer = value

    def in_read_snapshot(self) -> bool:
        """True while this thread is inside read_snapshot."""
        return getattr(self._readers, "conn", None) is not None

    def _reader_connection(self) -> sqlite3.Connection:
        conn = getattr(self._readers, "cached", None)
        if conn is None:
            conn = sqlite3.connect(str(self.path), check_same_thread=False, timeout=5.0)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA query_only=ON")
            conn.execute("PRAGMA busy_timeout=5000")
            self._readers.cached = conn
            with self._reader_conns_lock:
                self._reader_conns.append(conn)
        return conn

    @contextmanager
    def read_snapshot(self):
        """Route this thread's reads to a private read-only WAL connection.

        The snapshot starts at the first read and stays consistent until the
        block ends, so a multi-query dashboard sees one committed state even
        while the live tail commits new lines. Readers never wait on
        ``self.lock`` and never block the writer. Re-entrant on one thread.
        """
        depth = getattr(self._readers, "depth", 0)
        if depth:
            self._readers.depth = depth + 1
            try:
                yield
            finally:
                self._readers.depth -= 1
            return
        conn = self._reader_connection()
        self._readers.conn = conn
        self._readers.depth = 1
        try:
            conn.execute("BEGIN")
            yield
        finally:
            self._readers.depth = 0
            self._readers.conn = None
            try:
                conn.rollback()
            except sqlite3.Error:
                pass

    def close(self) -> None:
        with self.lock:
            self._closed = True
            conn = self._writer
            if conn is not None:
                conn.close()
            self._writer = None
        with self._reader_conns_lock:
            readers = list(self._reader_conns)
            self._reader_conns.clear()
        for reader in readers:
            try:
                reader.close()
            except sqlite3.Error:
                pass

    def begin(self) -> None:
        self._writer.execute("BEGIN IMMEDIATE")

    def commit(self) -> None:
        self._writer.commit()

    def get_setting(self, key: str, default: str | None = None) -> str | None:
        if getattr(self._readers, "conn", None) is not None:
            # UI read on its own snapshot connection: never queue behind a writer.
            row = self.conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        else:
            with self.lock:
                row = self.conn.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
        if row is None:
            return default
        return row["value"]

    def set_setting(self, key: str, value: str) -> None:
        with self.lock:
            self._writer.execute(
                "INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, value),
            )
            self._writer.commit()

    def stored_schema_version(self) -> int | None:
        """Aggregate version stored with this database.

        ``None`` means the key was never written (a 1.1.0 database).
        """
        raw = self.get_setting(SCHEMA_VERSION_KEY)
        if raw is None or str(raw).strip() == "":
            return None
        try:
            return int(raw)
        except ValueError:
            return None

    def set_schema_version(self, version: int) -> None:
        self.set_setting(SCHEMA_VERSION_KEY, str(int(version)))

    def retention_days(self) -> int:
        """How long closed fights are kept. 0 means keep everything."""
        raw = self.get_setting(RETENTION_DAYS_KEY)
        if raw is None or str(raw).strip() == "":
            return 0
        try:
            days = int(raw)
        except ValueError:
            return 0
        return days if days > 0 else 0

    def set_retention_days(self, days: int) -> int:
        stored = int(days)
        if stored < 0:
            stored = 0
        self.set_setting(RETENTION_DAYS_KEY, str(stored))
        return stored

    def prune_fights(self, now: datetime) -> int:
        """Delete closed fights older than the retention window.

        Open fights stay. Child rows and the combat events inside the fight's
        byte range go with the fight. Pet bindings, dismissed prompts, the
        group allowlist, /who loadouts, loot, and settings stay. Returns the
        number of fights removed. A retention of 0 removes nothing.
        """
        days = self.retention_days()
        if days <= 0:
            return 0
        cutoff = (now - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M:%S")
        with self.lock:
            rows = list(self._writer.execute(
                """
                SELECT id, file_id, generation, start_offset, end_offset
                FROM fights
                WHERE open=0
                  AND COALESCE(end_ts, start_ts) IS NOT NULL
                  AND COALESCE(end_ts, start_ts) < ?
                """,
                (cutoff,),
            ))
            if not rows:
                return 0
            own_tx = not self._writer.in_transaction
            if own_tx:
                self._writer.execute("BEGIN IMMEDIATE")
            try:
                for row in rows:
                    fight_id = int(row["id"])
                    self._writer.execute("DELETE FROM fight_sources WHERE fight_id=?", (fight_id,))
                    self._writer.execute("DELETE FROM fight_breakdown WHERE fight_id=?", (fight_id,))
                    start = row["start_offset"]
                    end = row["end_offset"]
                    if start is not None and end is not None:
                        self._writer.execute(
                            """
                            DELETE FROM events
                            WHERE file_id=? AND generation=? AND offset>=? AND offset<=?
                            """,
                            (int(row["file_id"]), int(row["generation"]), int(start), int(end)),
                        )
                    self._writer.execute("DELETE FROM fights WHERE id=?", (fight_id,))
                if own_tx:
                    self._writer.commit()
            except Exception:
                if own_tx:
                    self._writer.rollback()
                raise
        return len(rows)

    def clear_character_fights(self, character: str) -> dict:
        """Drop one character's saved fights and the combat events behind them.

        Other characters and settings (including fight retention) stay. So do
        pet bindings, whether they were set by hand or read from the log,
        dismissed "is this your pet?" prompts, the group allowlist, /who
        loadouts, group members, and economy rows. Clearing saved fights does
        not forget who a pet belongs to. The log file registration stays so a
        later replay can read the log again.
        """
        character = character.strip()
        with self.lock:
            fights = list(self._writer.execute(
                "SELECT id, file_id FROM fights WHERE character=?",
                (character,),
            ))
            file_ids = {int(row["file_id"]) for row in fights}
            for row in self._writer.execute("SELECT id FROM log_files WHERE character=?", (character,)):
                file_ids.add(int(row["id"]))
            own_tx = not self._writer.in_transaction
            if own_tx:
                self._writer.execute("BEGIN IMMEDIATE")
            try:
                for fight in fights:
                    fight_id = int(fight["id"])
                    self._writer.execute("DELETE FROM fight_sources WHERE fight_id=?", (fight_id,))
                    self._writer.execute("DELETE FROM fight_breakdown WHERE fight_id=?", (fight_id,))
                self._writer.execute("DELETE FROM fights WHERE character=?", (character,))
                events_removed = 0
                for file_id in file_ids:
                    cur = self._writer.execute("DELETE FROM events WHERE file_id=?", (file_id,))
                    events_removed += int(cur.rowcount or 0)
                if own_tx:
                    self._writer.commit()
            except Exception:
                if own_tx:
                    self._writer.rollback()
                raise
        return {
            "character": character,
            "fights_removed": len(fights),
            "events_removed": events_removed,
        }

    def list_log_paths(self) -> list[str]:
        if getattr(self._readers, "conn", None) is not None:
            rows = self.conn.execute("SELECT path FROM log_files ORDER BY id").fetchall()
        else:
            with self.lock:
                rows = self.conn.execute("SELECT path FROM log_files ORDER BY id").fetchall()
        return [str(row["path"]) for row in rows]

    def clear_derived(self) -> None:
        """Drop rebuilt parser output and rewind known logs to offset 0.

        Settings (including fight retention), the chosen log paths, group/player
        notes, the manual group allowlist, dismissed pet prompts, and manual
        pet bindings stay. Automatic pet bindings are removed so the replay can
        derive them again. Open prompts are left in place; a replay will not
        reopen one the user dismissed, and a stronger binding closes an open
        prompt.
        """
        with self.lock:
            self._writer.execute("BEGIN IMMEDIATE")
            try:
                for table in _DERIVED_TABLES:
                    self._writer.execute(f"DELETE FROM {table}")
                self._writer.execute("UPDATE log_files SET last_offset=0")
                self._writer.execute("DELETE FROM pet_bindings WHERE manual=0")
                self._writer.commit()
            except Exception:
                self._writer.rollback()
                raise

    def upsert_file(self, path: str, character: str, server: str, size: int, mtime: float) -> sqlite3.Row:
        with self.lock:
            self._writer.execute(
                """
                INSERT INTO log_files(path, character, server, last_size, mtime)
                VALUES(?, ?, ?, ?, ?)
                ON CONFLICT(path) DO UPDATE SET
                    character=excluded.character,
                    server=excluded.server,
                    last_size=excluded.last_size,
                    mtime=excluded.mtime
                """,
                (path, character, server, size, mtime),
            )
            self._writer.commit()
            row = self._writer.execute("SELECT * FROM log_files WHERE path=?", (path,)).fetchone()
        return row

    def mark_offset(self, file_id: int, offset: int, size: int) -> None:
        self._writer.execute(
            "UPDATE log_files SET last_offset=?, last_size=? WHERE id=?",
            (offset, size, file_id),
        )

    def bump_generation(self, file_id: int) -> int:
        with self.lock:
            self._writer.execute(
                "UPDATE log_files SET generation=generation+1, last_offset=0 WHERE id=?",
                (file_id,),
            )
            self._writer.commit()
            row = self._writer.execute("SELECT generation FROM log_files WHERE id=?", (file_id,)).fetchone()
        return int(row["generation"])

    def file_row(self, file_id: int) -> sqlite3.Row:
        return self.conn.execute("SELECT * FROM log_files WHERE id=?", (file_id,)).fetchone()

    def insert_event(self, file_id: int, generation: int, offset: int, event: ParsedEvent) -> bool:
        cur = self._writer.execute(
            """
            INSERT OR IGNORE INTO events(
                file_id, generation, offset, ts, kind, source, target, amount, amount_full,
                spell, verb, damage_type, modifiers, extra
            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                file_id,
                generation,
                offset,
                _iso(event.ts),
                event.kind,
                event.source,
                event.target,
                event.amount,
                event.amount_full,
                event.spell,
                event.verb,
                event.damage_type,
                " ".join(event.modifiers),
                json.dumps(event.extra) if event.extra else None,
            ),
        )
        changed = self._writer.execute("SELECT changes()").fetchone()[0]
        return int(changed) == 1

    def insert_specialized(self, file_id: int, generation: int, offset: int, character: str, event: ParsedEvent) -> None:
        extra = event.extra or {}
        if event.kind == "loot":
            self._writer.execute(
                """
                INSERT OR IGNORE INTO loot_events(
                    file_id, generation, offset, ts, character, item, qty, from_name, mode,
                    coin_copper, coin_text, is_mote, is_wind_rune, result_item, result_tier
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character, event.item, event.qty,
                    event.target, event.mode, event.coin_copper, event.coin_text,
                    1 if extra.get("is_mote") else 0,
                    1 if extra.get("is_wind_rune") else 0,
                    event.result_item, event.result_tier,
                ),
            )
        elif event.kind == "give":
            self._writer.execute(
                """
                INSERT OR IGNORE INTO give_events(
                    file_id, generation, offset, ts, character, item, qty, npc, is_mote, is_wind_rune
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character, event.item, event.qty,
                    event.target, 1 if extra.get("is_mote") else 0, 1 if extra.get("is_wind_rune") else 0,
                ),
            )
        elif event.kind == "merge":
            self._writer.execute(
                """
                INSERT OR IGNORE INTO merge_events(
                    file_id, generation, offset, ts, character, result_item, result_tier
                ) VALUES(?, ?, ?, ?, ?, ?, ?)
                """,
                (file_id, generation, offset, _iso(event.ts), character, event.result_item, event.result_tier),
            )
        elif event.kind == "xp":
            self._writer.execute(
                """
                INSERT OR IGNORE INTO xp_events(
                    file_id, generation, offset, ts, character, pct, party, bonus
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character, event.xp_pct,
                    1 if event.party_xp else 0, 1 if extra.get("bonus") else 0,
                ),
            )
        elif event.kind == "aa_xp":
            self._writer.execute(
                """
                INSERT OR IGNORE INTO aa_xp_events(
                    file_id, generation, offset, ts, character, pct, party, bonus
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character, event.xp_pct,
                    1 if event.party_xp else 0, 1 if extra.get("bonus") else 0,
                ),
            )
        elif event.kind == "level":
            # A drop from 50 to 29 is a class-loadout swap, not a bad parse.
            # Welcome lines name no trio, so classes stays null.
            evidence = "ability" if event.level is None and event.ability_points is not None else "level_line"
            self._writer.execute(
                """
                INSERT OR IGNORE INTO level_events(
                    file_id, generation, offset, ts, character, level, classes, evidence,
                    ability_points, ability_total
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character,
                    event.level, None, evidence, event.ability_points, event.ability_total,
                ),
            )
        elif (
            event.kind == "who"
            and event.player_name
            and event.player_name.lower() == character.lower()
            and event.player_classes
        ):
            # /who is the log's evidence of which trio is on, and at what level.
            self._writer.execute(
                """
                INSERT OR IGNORE INTO level_events(
                    file_id, generation, offset, ts, character, level, classes, evidence,
                    ability_points, ability_total
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character,
                    event.player_level, event.player_classes, "who", None, None,
                ),
            )
        elif event.kind == "consider":
            extra = event.extra or {}
            faction = faction_from_regard(extra.get("regard"))
            will_attack = extra.get("will_attack")
            if will_attack is None:
                will_attack = faction["will_attack"]
            stored_attack = None if will_attack is None else (1 if will_attack else 0)
            self._writer.execute(
                """
                INSERT OR IGNORE INTO consider_events(
                    file_id, generation, offset, ts, character, mob, regard, con_text, mob_level, zone,
                    faction, faction_label, will_attack
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, offset, _iso(event.ts), character,
                    event.target, extra.get("regard"), extra.get("con") or event.text,
                    extra.get("mob_level"), event.zone,
                    extra.get("faction") or faction["faction"],
                    extra.get("faction_label") or faction["faction_label"],
                    stored_attack,
                ),
            )

    def save_fight(self, file_id: int, generation: int, fight: FightState) -> int:
        payload = (
            fight.zone,
            json.dumps(fight.instance) if fight.instance else None,
            _iso(fight.start_ts),
            _iso(fight.end_ts),
            fight.start_offset,
            fight.end_offset,
            _iso(fight.last_combat_ts),
            json.dumps({name: bool(alive) for name, alive in fight.targets.items()}),
            1 if fight.open else 0,
            1 if fight.player_died else 0,
        )
        if fight.db_id:
            self._writer.execute(
                """
                UPDATE fights SET zone=?, instance_json=?, start_ts=?, end_ts=?, start_offset=?,
                    end_offset=?, last_combat_ts=?, targets_json=?, open=?, player_died=?
                WHERE id=?
                """,
                (*payload, fight.db_id),
            )
            fight_id = fight.db_id
        else:
            cur = self._writer.execute(
                """
                INSERT INTO fights(
                    file_id, generation, character, zone, instance_json, start_ts, end_ts,
                    start_offset, end_offset, last_combat_ts, targets_json, open, player_died
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    file_id, generation, fight.character, *payload,
                ),
            )
            fight_id = int(cur.lastrowid)
            fight.db_id = fight_id
        self._writer.execute("DELETE FROM fight_sources WHERE fight_id=?", (fight_id,))
        for agg in fight.sources.values():
            self._writer.execute(
                """
                INSERT INTO fight_sources(
                    fight_id, source, source_kind, owner, damage, damage_taken, hits, misses,
                    crits, max_hit, heals, heals_full, heal_hits, unknown_heals, melee, spell_dmg, dot, ds, first_ts, last_ts
                ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    fight_id, agg.source, agg.source_kind, agg.owner, agg.damage, agg.damage_taken,
                    agg.hits, agg.misses, agg.crits, agg.max_hit, agg.heals, agg.heals_full,
                    agg.heal_hits, agg.unknown_heals,
                    agg.melee, agg.spell_dmg, agg.dot, agg.ds, _iso(agg.first_ts), _iso(agg.last_ts),
                ),
            )
        self._writer.execute(
            """
            INSERT INTO fight_breakdown(fight_id, payload) VALUES(?, ?)
            ON CONFLICT(fight_id) DO UPDATE SET payload=excluded.payload
            """,
            (fight_id, json.dumps(fight.breakdown.to_state())),
        )
        return fight_id

    def load_open_fight(self, file_id: int, generation: int) -> FightState | None:
        row = self.conn.execute(
            "SELECT * FROM fights WHERE file_id=? AND generation=? AND open=1 ORDER BY id DESC LIMIT 1",
            (file_id, generation),
        ).fetchone()
        if row is None:
            return None
        fight = FightState(
            character=row["character"],
            zone=row["zone"],
            instance=json.loads(row["instance_json"]) if row["instance_json"] else None,
            start_ts=_parse_iso(row["start_ts"]),
            end_ts=_parse_iso(row["end_ts"]),
            start_offset=row["start_offset"],
            end_offset=row["end_offset"],
            last_combat_ts=_parse_iso(row["last_combat_ts"]),
            player_died=bool(row["player_died"]),
            open=True,
            db_id=row["id"],
        )
        raw_targets = json.loads(row["targets_json"] or "{}")
        if isinstance(raw_targets, dict):
            fight.targets = {name: bool(alive) for name, alive in raw_targets.items()}
        else:
            fight.targets = {name: True for name in raw_targets}
        for src in self.conn.execute("SELECT * FROM fight_sources WHERE fight_id=?", (row["id"],)):
            fight.sources[src["source"]] = SourceAgg(
                source=src["source"],
                source_kind=src["source_kind"] or "unknown",
                owner=src["owner"],
                damage=src["damage"],
                damage_taken=src["damage_taken"],
                hits=src["hits"],
                misses=src["misses"],
                crits=src["crits"],
                max_hit=src["max_hit"],
                heals=src["heals"],
                heals_full=src["heals_full"],
                heal_hits=int(src["heal_hits"] or 0) if "heal_hits" in src.keys() else 0,
                unknown_heals=int(src["unknown_heals"] or 0) if "unknown_heals" in src.keys() else 0,
                melee=src["melee"],
                spell_dmg=src["spell_dmg"],
                dot=src["dot"],
                ds=src["ds"],
                first_ts=_parse_iso(src["first_ts"]),
                last_ts=_parse_iso(src["last_ts"]),
            )
        fight.breakdown = Breakdown.from_state(self.breakdown_state(row["id"]))
        return fight

    def load_roster(self, character: str) -> dict:
        group = {
            row["member"].lower(): row["member"]
            for row in self.conn.execute("SELECT member FROM group_members WHERE character=?", (character,))
        }
        pets: dict[str, str | None] = {}
        evidence: dict[str, str] = {}
        manual: set[str] = set()
        for row in self.conn.execute(
            "SELECT pet, owner, evidence, manual FROM pet_bindings WHERE character=?",
            (character,),
        ):
            pets[row["pet"]] = row["owner"]
            if row["evidence"]:
                evidence[row["pet"]] = row["evidence"]
            if row["manual"]:
                manual.add(row["pet"])
        players = {
            row["name"]
            for row in self.conn.execute("SELECT name FROM known_players WHERE character=?", (character,))
        }
        allowlist = {
            row["member"].lower(): row["member"]
            for row in self.conn.execute(
                "SELECT member FROM group_allowlist WHERE character=? ORDER BY member",
                (character,),
            )
        }
        candidates = {
            row["pet"]: (row["evidence"] or "nominate")
            for row in self.conn.execute(
                "SELECT pet, evidence FROM pet_candidates WHERE character=? AND status='open'",
                (character,),
            )
        }
        dismissed = {
            row["pet"]
            for row in self.conn.execute(
                "SELECT pet FROM pet_candidates WHERE character=? AND status='dismissed'",
                (character,),
            )
        }
        return {
            "group": group,
            "pets": pets,
            "evidence": evidence,
            "manual": manual,
            "players": players,
            "allowlist": allowlist,
            "candidates": candidates,
            "dismissed": dismissed,
        }

    def add_group(self, character: str, member: str) -> None:
        self._writer.execute(
            "INSERT OR IGNORE INTO group_members(character, member) VALUES(?, ?)",
            (character, member),
        )

    def clear_group(self, character: str) -> None:
        self._writer.execute("DELETE FROM group_members WHERE character=?", (character,))

    def remove_group(self, character: str, member: str) -> None:
        self._writer.execute(
            "DELETE FROM group_members WHERE character=? AND lower(member)=lower(?)",
            (character, member),
        )

    def note_player(self, character: str, name: str, classes: str | None = None, level: int | None = None) -> None:
        self._writer.execute(
            """
            INSERT INTO known_players(character, name, class_line, level) VALUES(?, ?, ?, ?)
            ON CONFLICT(character, name) DO UPDATE SET
                class_line=COALESCE(excluded.class_line, known_players.class_line),
                level=COALESCE(excluded.level, known_players.level)
            """,
            (character, name, classes, level),
        )

    def bind_pet(self, character: str, pet: str, owner: str | None, evidence: str, manual: bool) -> bool:
        row = self._writer.execute(
            "SELECT manual FROM pet_bindings WHERE character=? AND pet=?",
            (character, pet),
        ).fetchone()
        if row is not None and row["manual"] and not manual:
            return False
        self._writer.execute(
            """
            INSERT INTO pet_bindings(character, pet, owner, evidence, manual)
            VALUES(?, ?, ?, ?, ?)
            ON CONFLICT(character, pet) DO UPDATE SET
                owner=excluded.owner,
                evidence=excluded.evidence,
                manual=excluded.manual
            """,
            (character, pet, owner, evidence, 1 if manual else 0),
        )
        return True

    def clear_pet(self, character: str, pet: str) -> None:
        row = self._writer.execute(
            "SELECT manual FROM pet_bindings WHERE character=? AND pet=?",
            (character, pet),
        ).fetchone()
        if row is not None and row["manual"]:
            return
        self._writer.execute("DELETE FROM pet_bindings WHERE character=? AND pet=?", (character, pet))

    def note_candidate(self, character: str, pet: str, evidence: str, seen_ts: str | None = None) -> bool:
        """Insert an open prompt. A dismissed or confirmed row stays as the user left it."""
        row = self._writer.execute(
            "SELECT status FROM pet_candidates WHERE character=? AND pet=?",
            (character, pet),
        ).fetchone()
        if row is not None and row["status"] != "open":
            return False
        self._writer.execute(
            """
            INSERT INTO pet_candidates(character, pet, evidence, status, seen_ts)
            VALUES(?, ?, ?, 'open', ?)
            ON CONFLICT(character, pet) DO UPDATE SET
                evidence=excluded.evidence,
                seen_ts=COALESCE(excluded.seen_ts, pet_candidates.seen_ts)
            WHERE pet_candidates.status='open'
            """,
            (character, pet, evidence, seen_ts),
        )
        return row is None

    def dismiss_candidate(self, character: str, pet: str) -> None:
        self._writer.execute(
            """
            INSERT INTO pet_candidates(character, pet, evidence, status)
            VALUES(?, ?, 'nominate', 'dismissed')
            ON CONFLICT(character, pet) DO UPDATE SET status='dismissed'
            """,
            (character, pet),
        )

    def confirm_candidate(self, character: str, pet: str) -> None:
        self._writer.execute(
            """
            INSERT INTO pet_candidates(character, pet, evidence, status)
            VALUES(?, ?, 'manual', 'confirmed')
            ON CONFLICT(character, pet) DO UPDATE SET status='confirmed'
            """,
            (character, pet),
        )

    def close_open_candidate(self, character: str, pet: str) -> None:
        """A stronger rule bound this name, so the prompt is no longer open."""
        self._writer.execute(
            """
            UPDATE pet_candidates SET status='bound'
            WHERE character=? AND pet=? AND status='open'
            """,
            (character, pet),
        )

    def list_candidates(self, character: str, status: str = "open") -> list[dict]:
        rows = self.conn.execute(
            """
            SELECT pet, evidence, status, seen_ts FROM pet_candidates
            WHERE character=? AND status=?
            ORDER BY pet
            """,
            (character, status),
        ).fetchall()
        return [
            {
                "pet": row["pet"],
                "evidence": row["evidence"],
                "status": row["status"],
                "seen_ts": row["seen_ts"],
            }
            for row in rows
        ]

    def add_allowlist(self, character: str, member: str) -> None:
        self._writer.execute(
            "INSERT OR IGNORE INTO group_allowlist(character, member) VALUES(?, ?)",
            (character, member),
        )

    def remove_allowlist(self, character: str, member: str) -> None:
        self._writer.execute(
            "DELETE FROM group_allowlist WHERE character=? AND lower(member)=lower(?)",
            (character, member),
        )

    def list_allowlist(self, character: str) -> list[str]:
        rows = self.conn.execute(
            "SELECT member FROM group_allowlist WHERE character=? ORDER BY member",
            (character,),
        ).fetchall()
        return [row["member"] for row in rows]

    def list_group(self, character: str) -> list[str]:
        rows = self.conn.execute(
            "SELECT member FROM group_members WHERE character=? ORDER BY member",
            (character,),
        ).fetchall()
        return [row["member"] for row in rows]

    def upsert_loadout(
        self,
        character: str,
        name: str,
        classes: str,
        level: int | None,
        seen_ts: str | None = None,
    ) -> None:
        """One row per 3-class trio. A different trio is not a higher level of the first."""
        self._writer.execute(
            """
            INSERT INTO class_loadouts(character, name, classes, level, seen_ts)
            VALUES(?, ?, ?, ?, ?)
            ON CONFLICT(character, name, classes) DO UPDATE SET
                level=excluded.level,
                seen_ts=COALESCE(excluded.seen_ts, class_loadouts.seen_ts)
            """,
            (character, name, classes, level, seen_ts),
        )

    def get_override(self, character: str) -> dict | None:
        row = self.conn.execute(
            "SELECT classes, level, ts FROM class_overrides WHERE character=?",
            (character,),
        ).fetchone()
        if row is None:
            return None
        return {"classes": row["classes"], "level": row["level"], "ts": row["ts"]}

    def set_override(self, character: str, classes: str | None, level: int | None, ts: str) -> None:
        self._writer.execute(
            """
            INSERT INTO class_overrides(character, classes, level, ts)
            VALUES(?, ?, ?, ?)
            ON CONFLICT(character) DO UPDATE SET
                classes=excluded.classes,
                level=excluded.level,
                ts=excluded.ts
            """,
            (character, classes, level, ts),
        )

    def clear_override(self, character: str) -> None:
        self._writer.execute("DELETE FROM class_overrides WHERE character=?", (character,))

    def list_loadouts(self, character: str) -> list[dict]:
        rows = self.conn.execute(
            """
            SELECT name, classes, level, seen_ts FROM class_loadouts
            WHERE character=?
            ORDER BY name, classes
            """,
            (character,),
        ).fetchall()
        return [
            {
                "name": row["name"],
                "classes": row["classes"],
                "level": row["level"],
                "seen_ts": row["seen_ts"],
            }
            for row in rows
        ]

    def relabel_source(self, character: str, source: str, kind: str, owner: str | None) -> None:
        """Point stored fight rows at a manual pet owner without rewriting the log."""
        self._writer.execute(
            """
            UPDATE fight_sources
            SET source_kind=?, owner=?
            WHERE lower(source)=lower(?)
              AND fight_id IN (SELECT id FROM fights WHERE character=?)
            """,
            (kind, owner, source, character),
        )

    def relabel_kind(self, character: str, source: str, kind: str, skip: tuple[str, ...] = ("self", "pet")) -> None:
        marks = ",".join("?" for _ in skip) or "''"
        self._writer.execute(
            f"""
            UPDATE fight_sources
            SET source_kind=?
            WHERE lower(source)=lower(?)
              AND source_kind NOT IN ({marks})
              AND fight_id IN (SELECT id FROM fights WHERE character=?)
            """,
            (kind, source, *skip, character),
        )

    def has_log_file(self) -> bool:
        row = self.conn.execute("SELECT 1 FROM log_files LIMIT 1").fetchone()
        return row is not None

    def list_alert_rules(self) -> list[dict]:
        rows = self.conn.execute("SELECT payload FROM alert_rules").fetchall()
        out = []
        for row in rows:
            try:
                out.append(json.loads(row["payload"]))
            except json.JSONDecodeError:
                continue
        return out

    def save_alert_rule(self, rule: dict) -> None:
        self._writer.execute(
            "INSERT INTO alert_rules(id, payload) VALUES(?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload",
            (rule["id"], json.dumps(rule)),
        )

    def alert_already_fired(self, rule_id: str, file_id: int, offset: int) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM alert_fires WHERE rule_id=? AND file_id=? AND line_offset=?",
            (rule_id, file_id, offset),
        ).fetchone()
        return row is not None

    def record_alert_fire(self, rule_id: str, file_id: int, offset: int, ts: str | None, message: str) -> None:
        self._writer.execute(
            """
            INSERT OR IGNORE INTO alert_fires(rule_id, file_id, line_offset, ts, message)
            VALUES(?, ?, ?, ?, ?)
            """,
            (rule_id, file_id, offset, ts, message[:500]),
        )

    def last_alert_ts(self, rule_id: str) -> str | None:
        row = self.conn.execute(
            "SELECT ts FROM alert_fires WHERE rule_id=? AND ts IS NOT NULL ORDER BY ts DESC LIMIT 1",
            (rule_id,),
        ).fetchone()
        return row["ts"] if row else None

    def recent_alerts(self, limit: int = 30) -> list[dict]:
        rows = self.conn.execute(
            """
            SELECT rule_id, ts, message FROM alert_fires
            ORDER BY rowid DESC LIMIT ?
            """,
            (limit,),
        ).fetchall()
        return [{"rule_id": row["rule_id"], "ts": row["ts"], "message": row["message"]} for row in rows]

    def count_events(self, file_id: int | None = None) -> int:
        if file_id is None:
            row = self.conn.execute("SELECT COUNT(*) AS n FROM events").fetchone()
        else:
            row = self.conn.execute("SELECT COUNT(*) AS n FROM events WHERE file_id=?", (file_id,)).fetchone()
        return int(row["n"])

    def count_where(self, table: str, file_id: int | None = None) -> int:
        if table not in {"loot_events", "give_events", "merge_events", "xp_events", "aa_xp_events", "level_events", "fights", "consider_events"}:
            raise ValueError(table)
        if file_id is None:
            row = self.conn.execute(f"SELECT COUNT(*) AS n FROM {table}").fetchone()
        else:
            row = self.conn.execute(f"SELECT COUNT(*) AS n FROM {table} WHERE file_id=?", (file_id,)).fetchone()
        return int(row["n"])

    def scoped_log_files(self, character: str, server: str | None = None) -> list[dict]:
        """Current-generation files for one character, optionally one server.

        Duplicate copies of the same character+server log keep the newest file
        so experience is not counted twice. Older generations after truncation
        stay out of the result.
        """
        sql = "SELECT id, path, character, server, generation, last_offset, mtime FROM log_files WHERE character=? COLLATE NOCASE"
        args: list = [character]
        if server:
            sql += " AND server=? COLLATE NOCASE"
            args.append(server)
        rows = [dict(row) for row in self.conn.execute(sql, args)]
        best: dict[tuple[str, str], dict] = {}
        for row in rows:
            key = (str(row.get("character") or "").casefold(), str(row.get("server") or "").casefold())
            current = best.get(key)
            if current is None or float(row.get("mtime") or 0) >= float(current.get("mtime") or 0):
                best[key] = row
        if server:
            return list(best.values())
        if not best:
            return []
        newest = max(best.values(), key=lambda row: float(row.get("mtime") or 0))
        server_key = str(newest.get("server") or "").casefold()
        return [row for row in best.values() if str(row.get("server") or "").casefold() == server_key]

    def list_level_events(self, character: str | None = None, server: str | None = None) -> list[dict]:
        """Level observations in log order. ``classes`` is set only from /who evidence."""
        if character:
            files = self.scoped_log_files(character, server)
            if not files:
                return []
            clauses = []
            args: list = []
            for row in files:
                clauses.append("(file_id=? AND generation=?)")
                args.extend([int(row["id"]), int(row["generation"])])
            sql = f"""
                SELECT ts, character, level, classes, evidence, ability_points, ability_total,
                       offset, file_id, generation
                FROM level_events
                WHERE character=? COLLATE NOCASE AND ({" OR ".join(clauses)})
                ORDER BY file_id, generation, offset
            """
            args = [character, *args]
            return [dict(row) for row in self.conn.execute(sql, args)]
        sql = """
            SELECT ts, character, level, classes, evidence, ability_points, ability_total, offset,
                   file_id, generation
            FROM level_events
            ORDER BY COALESCE(ts, ''), offset
        """
        return [dict(row) for row in self.conn.execute(sql)]

    def list_fights(self, character: str | None = None, limit: int = 200, offset: int = 0) -> list[dict]:
        sql = "SELECT * FROM fights"
        args: list = []
        if character:
            sql += " WHERE character=?"
            args.append(character)
        sql += " ORDER BY COALESCE(start_ts, '') DESC, id DESC LIMIT ? OFFSET ?"
        args.extend([limit, offset])
        rows = []
        for fight in self.conn.execute(sql, args):
            sources = list(self.conn.execute(
                "SELECT * FROM fight_sources WHERE fight_id=?", (fight["id"],)
            ))
            yours = next((s for s in sources if s["source_kind"] == "self"), None)
            friendly = {"self", "group", "pet"}
            damage = sum(s["damage"] for s in sources if s["source_kind"] in friendly)
            start = _parse_iso(fight["start_ts"])
            end = _parse_iso(fight["end_ts"])
            seconds = 1.0
            if start and end:
                seconds = max(1.0, (end - start).total_seconds())
            active = 1.0
            your_damage = 0
            if yours:
                your_damage = yours["damage"]
                a = _parse_iso(yours["first_ts"])
                b = _parse_iso(yours["last_ts"])
                if a and b:
                    active = max(1.0, (b - a).total_seconds())
            raw_targets = json.loads(fight["targets_json"] or "[]")
            target_names = list(raw_targets) if isinstance(raw_targets, dict) else list(raw_targets)
            rows.append({
                "id": fight["id"],
                "file_id": fight["file_id"],
                "character": fight["character"],
                "zone": fight["zone"],
                "instance": json.loads(fight["instance_json"]) if fight["instance_json"] else None,
                "start_ts": fight["start_ts"],
                "end_ts": fight["end_ts"],
                "duration_seconds": seconds,
                "targets": target_names,
                "open": bool(fight["open"]),
                "player_died": bool(fight["player_died"]),
                "damage": damage,
                "your_damage": your_damage,
                "your_dps": (your_damage / active) if your_damage else 0.0,
                "your_sdps": (your_damage / seconds) if your_damage else 0.0,
            })
        return rows

    def get_fight_row(self, fight_id: int) -> sqlite3.Row | None:
        return self.conn.execute("SELECT * FROM fights WHERE id=?", (fight_id,)).fetchone()

    def fight_source_rows(self, fight_id: int) -> list[sqlite3.Row]:
        return list(self.conn.execute("SELECT * FROM fight_sources WHERE fight_id=?", (fight_id,)))

    def breakdown_state(self, fight_id: int) -> dict | None:
        row = self.conn.execute(
            "SELECT payload FROM fight_breakdown WHERE fight_id=?",
            (fight_id,),
        ).fetchone()
        if row is None or not row["payload"]:
            return None
        try:
            data = json.loads(row["payload"])
        except json.JSONDecodeError:
            return None
        return data if isinstance(data, dict) else None

    def _list_economy(
        self,
        table: str,
        character: str | None,
        limit: int,
        offset: int,
        newest: bool = False,
    ) -> list[sqlite3.Row]:
        if table not in {"loot_events", "give_events", "merge_events"}:
            raise ValueError(table)
        sql = f"SELECT * FROM {table}"
        args: list = []
        if character:
            sql += " WHERE character=? COLLATE NOCASE"
            args.append(character)
        if newest:
            sql += " ORDER BY COALESCE(ts, '') DESC, offset DESC, rowid DESC LIMIT ? OFFSET ?"
        else:
            sql += " ORDER BY COALESCE(ts, ''), offset LIMIT ? OFFSET ?"
        args.extend([limit, offset])
        return list(self.conn.execute(sql, args))

    def list_loot(
        self,
        character: str | None = None,
        limit: int = 500,
        offset: int = 0,
        newest: bool = False,
    ) -> list[dict]:
        rows = []
        for row in self._list_economy("loot_events", character, limit, offset, newest=newest):
            rows.append({
                "ts": row["ts"],
                "character": row["character"],
                "item": row["item"],
                "qty": row["qty"],
                "from": row["from_name"],
                "mode": row["mode"],
                "coin_value": row["coin_copper"],
                "coin_text": row["coin_text"],
                "is_mote": bool(row["is_mote"]),
                "is_wind_rune": bool(row["is_wind_rune"]),
                "result_item": row["result_item"],
                "result_tier": row["result_tier"],
            })
        return rows

    def list_gives(self, character: str | None = None, limit: int = 500, offset: int = 0) -> list[dict]:
        return [
            {
                "ts": row["ts"],
                "character": row["character"],
                "item": row["item"],
                "qty": row["qty"],
                "npc": row["npc"],
                "is_mote": bool(row["is_mote"]),
                "is_wind_rune": bool(row["is_wind_rune"]),
            }
            for row in self._list_economy("give_events", character, limit, offset)
        ]

    def list_merges(self, character: str | None = None, limit: int = 500, offset: int = 0) -> list[dict]:
        return [
            {
                "ts": row["ts"],
                "character": row["character"],
                "result_item": row["result_item"],
                "result_tier": row["result_tier"],
            }
            for row in self._list_economy("merge_events", character, limit, offset)
        ]

    def currency_feed(self, character: str) -> list[dict]:
        """Loot, offer, and merge rows the currency ledger can apply. Keys are idempotent."""
        name = (character or "").strip()
        if not name:
            return []
        events: list[dict] = []
        loot_sql = """
            SELECT file_id, generation, offset, ts, item, qty, mode
            FROM loot_events
            WHERE character = ? COLLATE NOCASE AND (is_mote = 1 OR is_wind_rune = 1)
              AND IFNULL(mode, '') != 'group'
            ORDER BY COALESCE(ts, ''), offset
        """
        for row in self.conn.execute(loot_sql, (name,)):
            events.append({
                "key": f"loot:{row['file_id']}:{row['generation']}:{row['offset']}",
                "kind": "loot",
                "ts": row["ts"],
                "item": row["item"],
                "qty": row["qty"],
                "mode": row["mode"],
            })
        give_sql = """
            SELECT file_id, generation, offset, ts, item, qty, npc
            FROM give_events
            WHERE character = ? COLLATE NOCASE AND (is_mote = 1 OR is_wind_rune = 1)
            ORDER BY COALESCE(ts, ''), offset
        """
        for row in self.conn.execute(give_sql, (name,)):
            events.append({
                "key": f"give:{row['file_id']}:{row['generation']}:{row['offset']}",
                "kind": "give",
                "ts": row["ts"],
                "item": row["item"],
                "qty": row["qty"],
                "npc": row["npc"],
            })
        merge_sql = """
            SELECT file_id, generation, offset, ts, result_item, result_tier
            FROM merge_events
            WHERE character = ? COLLATE NOCASE
            ORDER BY COALESCE(ts, ''), offset
        """
        for row in self.conn.execute(merge_sql, (name,)):
            events.append({
                "key": f"merge:{row['file_id']}:{row['generation']}:{row['offset']}",
                "kind": "merge",
                "ts": row["ts"],
                "item": row["result_item"],
                "result_item": row["result_item"],
                "result_tier": row["result_tier"],
            })
        return events

    def list_xp_events(self, character: str | None = None, server: str | None = None) -> list[dict]:
        if character:
            files = self.scoped_log_files(character, server)
            if not files:
                return []
            clauses = []
            args: list = [character]
            for row in files:
                clauses.append("(file_id=? AND generation=?)")
                args.extend([int(row["id"]), int(row["generation"])])
            sql = f"""
                SELECT ts, character, pct, party, bonus, offset, file_id, generation
                FROM xp_events
                WHERE character=? COLLATE NOCASE AND ({" OR ".join(clauses)})
                ORDER BY file_id, generation, offset
            """
            rows = self.conn.execute(sql, args)
        else:
            rows = self.conn.execute(
                "SELECT ts, character, pct, party, bonus, offset, file_id, generation FROM xp_events ORDER BY COALESCE(ts, ''), offset"
            )
        return [
            {
                "ts": row["ts"],
                "character": row["character"],
                "pct": row["pct"],
                "party": bool(row["party"]),
                "bonus": bool(row["bonus"]),
                "offset": row["offset"],
                "file_id": row["file_id"],
                "generation": row["generation"],
            }
            for row in rows
        ]

    def list_aa_xp_events(self, character: str | None = None, server: str | None = None) -> list[dict]:
        if character:
            files = self.scoped_log_files(character, server)
            if not files:
                return []
            clauses = []
            args: list = [character]
            for row in files:
                clauses.append("(file_id=? AND generation=?)")
                args.extend([int(row["id"]), int(row["generation"])])
            sql = f"""
                SELECT ts, character, pct, party, bonus, offset, file_id, generation
                FROM aa_xp_events
                WHERE character=? COLLATE NOCASE AND ({" OR ".join(clauses)})
                ORDER BY file_id, generation, offset
            """
            rows = self.conn.execute(sql, args)
        else:
            rows = self.conn.execute(
                "SELECT ts, character, pct, party, bonus, offset, file_id, generation FROM aa_xp_events ORDER BY COALESCE(ts, ''), offset"
            )
        return [
            {
                "ts": row["ts"],
                "character": row["character"],
                "pct": row["pct"],
                "party": bool(row["party"]),
                "bonus": bool(row["bonus"]),
                "offset": row["offset"],
                "file_id": row["file_id"],
                "generation": row["generation"],
            }
            for row in rows
        ]

    def list_kind_events(
        self,
        character: str,
        kinds: list[str],
        server: str | None = None,
    ) -> list[dict]:
        files = self.scoped_log_files(character, server)
        if not files or not kinds:
            return []
        file_clauses = []
        args: list = []
        for row in files:
            file_clauses.append("(e.file_id=? AND e.generation=?)")
            args.extend([int(row["id"]), int(row["generation"])])
        kind_marks = ",".join("?" for _ in kinds)
        args.extend(kinds)
        sql = f"""
            SELECT e.ts, e.kind, e.source, e.target, e.spell, e.offset, e.file_id, e.generation, e.extra
            FROM events e
            WHERE ({" OR ".join(file_clauses)}) AND e.kind IN ({kind_marks})
            ORDER BY e.file_id, e.generation, e.offset
        """
        out = []
        for row in self.conn.execute(sql, args):
            extra = {}
            if row["extra"]:
                try:
                    extra = json.loads(row["extra"])
                except json.JSONDecodeError:
                    extra = {}
            out.append({
                "ts": row["ts"],
                "kind": row["kind"],
                "source": row["source"],
                "target": row["target"],
                "spell": row["spell"],
                "offset": row["offset"],
                "file_id": row["file_id"],
                "generation": row["generation"],
                "extra": extra if isinstance(extra, dict) else {},
            })
        return out

    def list_consider(self, character: str | None = None, limit: int = 200) -> list[dict]:
        sql = (
            "SELECT ts, character, mob, regard, con_text, mob_level, zone, offset, "
            "faction, faction_label, will_attack FROM consider_events"
        )
        args: list = []
        if character:
            sql += " WHERE character=? COLLATE NOCASE"
            args.append(character)
        sql += " ORDER BY COALESCE(ts, '') DESC, offset DESC LIMIT ?"
        args.append(int(limit))
        rows = []
        for row in self.conn.execute(sql, args):
            stored_attack = row["will_attack"]
            rows.append(enrich_consider({
                "ts": row["ts"],
                "character": row["character"],
                "mob": row["mob"],
                "regard": row["regard"],
                "con": row["con_text"],
                "level": row["mob_level"],
                "zone": row["zone"],
                "level_source": "consider line",
                "faction": row["faction"],
                "faction_label": row["faction_label"],
                "will_attack": None if stored_attack is None else bool(stored_attack),
            }))
        return rows

    def list_your_slain(self, character: str, limit: int = 2000) -> list[dict]:
        sql = """
            SELECT e.ts, e.target AS mob, e.offset
            FROM events e
            JOIN log_files lf ON lf.id = e.file_id
            WHERE e.kind = 'slain' AND e.source = 'You' AND lf.character = ? COLLATE NOCASE
            ORDER BY COALESCE(e.ts, '') DESC, e.offset DESC
            LIMIT ?
        """
        return [
            {"ts": row["ts"], "mob": row["mob"], "offset": row["offset"]}
            for row in self.conn.execute(sql, (character, int(limit)))
        ]

    def loot_counts_by_mob(self, character: str) -> dict[str, int]:
        sql = """
            SELECT from_name AS mob, COUNT(*) AS n
            FROM loot_events
            WHERE character = ? COLLATE NOCASE AND from_name IS NOT NULL AND from_name != ''
              AND IFNULL(mode, '') != 'group'
            GROUP BY from_name COLLATE NOCASE
        """
        return {row["mob"]: int(row["n"]) for row in self.conn.execute(sql, (character,))}

    def slain_counts_by_mob(self, character: str) -> dict[str, int]:
        sql = """
            SELECT e.target AS mob, COUNT(*) AS n
            FROM events e
            JOIN log_files lf ON lf.id = e.file_id
            WHERE e.kind = 'slain' AND e.source = 'You' AND lf.character = ? COLLATE NOCASE
              AND e.target IS NOT NULL AND e.target != ''
            GROUP BY e.target COLLATE NOCASE
        """
        return {row["mob"]: int(row["n"]) for row in self.conn.execute(sql, (character,))}

    def list_favourites(self, character: str, kind: str | None = None) -> list[dict]:
        sql = "SELECT kind, name, ts FROM favourites WHERE character=? COLLATE NOCASE"
        args: list = [character]
        if kind:
            sql += " AND kind=?"
            args.append(kind)
        sql += " ORDER BY name COLLATE NOCASE"
        return [{"kind": row["kind"], "name": row["name"], "ts": row["ts"]} for row in self.conn.execute(sql, args)]

    def set_favourite(self, character: str, kind: str, name: str, starred: bool, ts: str) -> None:
        if starred:
            self._writer.execute(
                """
                INSERT INTO favourites(character, kind, name, ts) VALUES(?, ?, ?, ?)
                ON CONFLICT(character, kind, name) DO UPDATE SET ts=excluded.ts
                """,
                (character, kind, name, ts),
            )
        else:
            self._writer.execute(
                "DELETE FROM favourites WHERE character=? COLLATE NOCASE AND kind=? AND name=? COLLATE NOCASE",
                (character, kind, name),
            )

    def list_user_lockouts(self, character: str) -> list[dict]:
        rows = self.conn.execute(
            "SELECT mob, note, ts FROM user_lockouts WHERE character=? COLLATE NOCASE ORDER BY mob COLLATE NOCASE",
            (character,),
        )
        return [
            {"mob": row["mob"], "note": row["note"] or "", "ts": row["ts"], "status": "UNVERIFIED", "source": "user-entered"}
            for row in rows
        ]

    def set_user_lockout(self, character: str, mob: str, note: str | None, ts: str, clear: bool = False) -> None:
        if clear:
            self._writer.execute(
                "DELETE FROM user_lockouts WHERE character=? COLLATE NOCASE AND mob=? COLLATE NOCASE",
                (character, mob),
            )
            return
        self._writer.execute(
            """
            INSERT INTO user_lockouts(character, mob, note, ts) VALUES(?, ?, ?, ?)
            ON CONFLICT(character, mob) DO UPDATE SET note=excluded.note, ts=excluded.ts
            """,
            (character, mob, note or "", ts),
        )

    def list_companion_events(self, character: str, limit: int = 8000) -> list[dict]:
        """Classified lines the companion timers read. Zone text is not on this table."""
        sql = """
            SELECT e.ts, e.kind, e.source, e.target, e.spell, e.amount, e.offset
            FROM events e
            JOIN log_files lf ON lf.id = e.file_id
            WHERE lf.character = ? COLLATE NOCASE
              AND e.kind IN ('slow', 'charm', 'charm_break', 'rune', 'spell_fade', 'cast', 'fizzle', 'interrupt')
            ORDER BY COALESCE(e.ts, ''), e.offset
            LIMIT ?
        """
        return [dict(row) for row in self.conn.execute(sql, (character, int(limit)))]

    def list_slain_with_zone(self, character: str, limit: int = 4000) -> list[dict]:
        """Your kills, with the fight zone when the line falls inside a saved fight."""
        sql = """
            SELECT e.ts, e.target AS mob, e.offset,
              (
                SELECT f.zone FROM fights f
                WHERE f.file_id = e.file_id AND f.generation = e.generation
                  AND e.offset >= f.start_offset
                  AND (f.end_offset IS NULL OR e.offset <= f.end_offset)
                  AND f.zone IS NOT NULL AND f.zone != ''
                ORDER BY f.start_offset DESC
                LIMIT 1
              ) AS zone
            FROM events e
            JOIN log_files lf ON lf.id = e.file_id
            WHERE e.kind = 'slain' AND e.source = 'You' AND lf.character = ? COLLATE NOCASE
            ORDER BY COALESCE(e.ts, ''), e.offset
            LIMIT ?
        """
        return [
            {"ts": row["ts"], "mob": row["mob"], "offset": row["offset"], "zone": row["zone"]}
            for row in self.conn.execute(sql, (character, int(limit)))
        ]

    def list_zones_seen(self, character: str, limit: int = 80) -> list[dict]:
        sql = """
            SELECT zone, instance_json, MAX(COALESCE(end_ts, start_ts)) AS ts
            FROM fights
            WHERE character = ? COLLATE NOCASE AND zone IS NOT NULL AND zone != ''
            GROUP BY zone COLLATE NOCASE
            ORDER BY ts DESC
            LIMIT ?
        """
        rows = []
        for row in self.conn.execute(sql, (character, int(limit))):
            instance = None
            if row["instance_json"]:
                try:
                    instance = json.loads(row["instance_json"])
                except json.JSONDecodeError:
                    instance = None
            rows.append({"zone": row["zone"], "instance": instance, "ts": row["ts"]})
        return rows
