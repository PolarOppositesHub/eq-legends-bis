"""Session, trio, and checkpoint math for the leveling dashboard.

The log records experience percents, not raw points. Pace is percent of a
level per hour. Sessions split on login and on idle gaps. Progress is kept
per character, server, and class trio. A /who line is not a ding.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any, Iterable

from .dashboards import MULTI_CLASS_CAVEAT, _as_dt, _expand_classes, _pct, level_history, spells_new_at_level

IDLE_GAP = timedelta(minutes=12)
ROLLING_WINDOW = timedelta(minutes=30)
KILL_MATCH_SECONDS = 8

_XP_HONESTY = (
    "The log records an experience percent, not raw experience points. "
    "Pace is percent of a level per hour. A line with no percent stays out of the sum."
)
_AA_HONESTY = (
    "AA experience ticks come from alternate-experience log lines. "
    "A percent is counted only when that line prints one. "
    "Ability points are the gained amounts on the point lines. "
    "Regular XP percent is never treated as AA percent."
)


def _order_key(row: dict[str, Any]) -> tuple:
    ts = _as_dt(row.get("ts")) or datetime.min
    return (
        int(row.get("file_id") or 0),
        int(row.get("generation") or 0),
        ts,
        int(row.get("offset") or 0),
    )


def _has_offset(row: dict[str, Any]) -> bool:
    return row.get("offset") is not None


def _offset_key(row: dict[str, Any]) -> tuple:
    return (
        int(row.get("file_id") or 0),
        int(row.get("generation") or 0),
        int(row.get("offset") or 0),
    )


def _is_after(row: dict[str, Any], baseline: dict[str, Any]) -> bool:
    if _has_offset(row) and _has_offset(baseline):
        return _offset_key(row) > _offset_key(baseline)
    return _order_key(row) > _order_key(baseline)


def _not_before(row: dict[str, Any], baseline: dict[str, Any]) -> bool:
    return not _is_after(baseline, row)


def _after_or_at_checkpoint(row: dict[str, Any], checkpoint: dict[str, Any]) -> bool:
    if _has_offset(row) and _has_offset(checkpoint):
        same_file = (
            int(row.get("file_id") or 0) == int(checkpoint.get("file_id") or 0)
            and int(row.get("generation") or 0) == int(checkpoint.get("generation") or 0)
        )
        if same_file:
            return int(row.get("offset") or 0) >= int(checkpoint.get("offset") or 0)
        return _offset_key(row) > _offset_key(checkpoint)
    return _is_after(row, checkpoint)


def _trio_key(classes: str | None) -> str:
    text = str(classes or "").strip().upper()
    return text or "unknown"


def _is_ding(row: dict[str, Any]) -> bool:
    return row.get("evidence") == "level_line" and row.get("level") is not None


def _is_who(row: dict[str, Any]) -> bool:
    return row.get("evidence") == "who"


def _is_ability(row: dict[str, Any]) -> bool:
    return row.get("evidence") == "ability" or (
        row.get("level") is None and row.get("ability_points") is not None
    )


def split_sessions(
    stamps: list[datetime],
    logins: Iterable[datetime] | None = None,
    *,
    idle: timedelta = IDLE_GAP,
) -> list[tuple[datetime, datetime]]:
    """Return session [start, end] windows from XP times and login lines."""
    points = sorted(stamp for stamp in stamps if stamp is not None)
    login_set = sorted(stamp for stamp in (logins or []) if stamp is not None)
    if not points and not login_set:
        return []
    marks = sorted(set(points) | set(login_set))
    sessions: list[tuple[datetime, datetime]] = []
    start = marks[0]
    prev = marks[0]
    login_after_start = set(login_set)
    for stamp in marks[1:]:
        gap = stamp - prev
        login_split = stamp in login_after_start and stamp != start
        if gap > idle or login_split:
            sessions.append((start, prev))
            start = stamp
        prev = stamp
    sessions.append((start, prev))
    return sessions


def _pace_pct(points: list[tuple[datetime, float]], *, start: datetime | None = None) -> float | None:
    """Percent of a level per hour. The first gain starts the clock and is left out of the sum."""
    if len(points) < 2:
        return None
    ordered = sorted(points, key=lambda item: item[0])
    origin = start or ordered[0][0]
    hours = (ordered[-1][0] - origin).total_seconds() / 3600.0
    if hours <= 0:
        return None
    gained = sum(value for _, value in ordered[1:])
    return gained / hours


def _session_for(stamp: datetime, sessions: list[tuple[datetime, datetime]]) -> tuple[datetime, datetime] | None:
    for start, end in sessions:
        if start <= stamp <= end or (stamp >= start and stamp <= end + IDLE_GAP):
            return (start, end)
    return sessions[-1] if sessions else None


def _walk_trios(
    xp_rows: list[dict[str, Any]],
    level_rows: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], str, int | None, bool]:
    """Tag each XP row with the trio that was active, and detect uncertain jumps."""
    timeline = sorted(
        [("level", row) for row in level_rows] + [("xp", row) for row in xp_rows],
        key=lambda item: _order_key(item[1]),
    )
    trio = "unknown"
    level: int | None = None
    uncertain = False
    tagged: list[dict[str, Any]] = []
    last_ding_level: int | None = None
    for kind, row in timeline:
        if kind == "level":
            if _is_ability(row):
                continue
            new_level = row.get("level")
            classes = row.get("classes")
            if _is_who(row):
                if classes:
                    new_trio = _trio_key(classes)
                    if trio != "unknown" and new_trio != trio:
                        trio = new_trio
                    else:
                        trio = new_trio
                if new_level is not None:
                    if level is not None and abs(int(new_level) - int(level)) > 1 and not _is_ding(row):
                        # /who after a swap can jump. Keep progress for the new trio.
                        if classes and _trio_key(classes) != trio:
                            uncertain = False
                    level = int(new_level)
                continue
            if _is_ding(row) and new_level is not None:
                jumped = (
                    last_ding_level is not None
                    and abs(int(new_level) - int(last_ding_level)) > 1
                ) or (
                    level is not None
                    and int(new_level) != int(level) + 1
                    and int(new_level) != int(level)
                    and not (int(new_level) == int(level) + 1)
                )
                if level is not None and int(new_level) < int(level):
                    jumped = True
                if level is not None and int(new_level) > int(level) + 1:
                    jumped = True
                if jumped:
                    uncertain = True
                    trio = "unknown" if trio == "unknown" else trio
                else:
                    uncertain = False
                level = int(new_level)
                last_ding_level = int(new_level)
            continue
        tagged.append({**row, "trio": trio, "level_at": level})
    return tagged, trio, level, uncertain


def _kills_to_level(
    xp_rows: list[dict[str, Any]],
    kills: list[dict[str, Any]],
    remaining_pct: float | None,
) -> dict[str, Any]:
    matched: list[tuple[dict[str, Any], dict[str, Any]]] = []
    unused = list(kills)
    for xp in xp_rows:
        when = _as_dt(xp.get("ts"))
        if when is None:
            continue
        best = None
        best_delta = None
        for kill in unused:
            kill_at = _as_dt(kill.get("ts"))
            if kill_at is None:
                continue
            delta = abs((when - kill_at).total_seconds())
            if delta <= KILL_MATCH_SECONDS and (best_delta is None or delta < best_delta):
                best = kill
                best_delta = delta
        if best is not None:
            unused.remove(best)
            matched.append((xp, best))
    percents = [_pct(xp.get("pct")) for xp, _ in matched]
    known = [pct for pct in percents if pct is not None]
    party_n = sum(1 for xp, _ in matched if xp.get("party"))
    solo_n = len(matched) - party_n
    avg = (sum(known) / len(known)) if known else None
    estimate = None
    if remaining_pct is not None and avg and avg > 0:
        estimate = remaining_pct / avg
    return {
        "matched_kills": len(matched),
        "solo_kills": solo_n,
        "party_kills": party_n,
        "avg_pct_per_kill": avg,
        "kills_to_level": estimate,
        "solo_xp_lines": sum(1 for row in xp_rows if not row.get("party")),
        "party_xp_lines": sum(1 for row in xp_rows if row.get("party")),
    }


def leveling_summary(
    xp_rows: Iterable[dict[str, Any]],
    level_rows: Iterable[dict[str, Any]],
    *,
    classes: Iterable[str] | str | None = None,
    level: int | None = None,
    spells: Iterable[dict[str, Any]] | None = None,
    zone: str | None = None,
    zone_level: str | None = None,
    deaths: Iterable[dict[str, Any]] | None = None,
    logins: Iterable[dict[str, Any]] | None = None,
    kills: Iterable[dict[str, Any]] | None = None,
    checkpoint: dict[str, Any] | None = None,
    session_reset: dict[str, Any] | None = None,
    now: datetime | None = None,
    aa_xp_rows: Iterable[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Current-session XP pace, trio progress, and AA pace."""
    xp = [row for row in xp_rows if isinstance(row, dict)]
    levels = [row for row in level_rows if isinstance(row, dict)]
    aa_xp = [row for row in (aa_xp_rows or []) if isinstance(row, dict)]
    xp.sort(key=_order_key)
    levels.sort(key=_order_key)
    aa_xp.sort(key=_order_key)
    tagged, walked_trio, walked_level, jump_uncertain = _walk_trios(xp, levels)

    selected = _expand_classes(classes)
    if isinstance(classes, str) and classes.strip():
        current_trio = _trio_key(classes)
    elif isinstance(classes, (list, tuple)) and classes:
        current_trio = _trio_key("/".join(str(part) for part in classes))
    else:
        current_trio = "unknown"
    if current_trio == "unknown":
        current_trio = walked_trio
    if current_trio == "unknown":
        trio_xp = tagged
    else:
        trio_xp = [row for row in tagged if row.get("trio") in {current_trio, "unknown"}]
        # If this trio already has its own XP, keep the unknown prefix out.
        own = [row for row in tagged if row.get("trio") == current_trio]
        if own:
            trio_xp = own

    ding_rows = [row for row in levels if _is_ding(row)]
    last_ding = ding_rows[-1] if ding_rows else None
    last_ding_row = last_ding

    checkpoint = checkpoint if isinstance(checkpoint, dict) else None
    checkpoint_row = checkpoint if checkpoint and checkpoint.get("offset") is not None else None

    baseline_source = "Session"
    baseline_row = None
    baseline_pct = 0.0
    if checkpoint_row and (last_ding_row is None or _not_before(checkpoint_row, last_ding_row)):
        baseline_source = "From checkpoint"
        baseline_row = checkpoint_row
        try:
            baseline_pct = float(checkpoint.get("pct") or 0)
        except (TypeError, ValueError):
            baseline_pct = 0.0
    elif last_ding_row is not None:
        baseline_source = "Since ding"
        baseline_row = last_ding_row
        baseline_pct = 0.0

    def after_baseline(row: dict[str, Any]) -> bool:
        if baseline_row is None:
            return True
        if baseline_source == "From checkpoint":
            return _after_or_at_checkpoint(row, baseline_row)
        return _is_after(row, baseline_row)

    since = [row for row in trio_xp if after_baseline(row)]
    known_since = []
    missing_since = 0
    for row in since:
        pct = _pct(row.get("pct"))
        if pct is None:
            missing_since += 1
            continue
        known_since.append(pct)
    known_sum = sum(known_since)
    progress_pct = baseline_pct + known_sum if (known_since or baseline_row is not None or trio_xp) else None
    if not trio_xp and baseline_row is None and checkpoint is None:
        progress_pct = None
        bar_known = False
        progress_unknown = True
    else:
        progress_unknown = False
        bar_known = True

    death_rows = [row for row in (deaths or []) if isinstance(row, dict)]
    death_after = False
    for row in death_rows:
        target = str(row.get("target") or "")
        if target and target.casefold() not in {"you", ""} and row.get("kind") == "death":
            # Keep player deaths. NPC deaths use kind slain.
            pass
        if baseline_row is None or _is_after(row, baseline_row) or (
            baseline_source == "From checkpoint" and _after_or_at_checkpoint(row, baseline_row)
        ):
            death_after = True
            break

    needs_recalibration = False
    bar_note = None
    if progress_pct is not None and progress_pct >= 100 and last_ding_row is None:
        needs_recalibration = True
        bar_note = "Needs recalibration"
    if progress_pct is not None and progress_pct >= 100 and last_ding is not None:
        # Still over 100 after the last ding means mixed trios or a missed ding.
        if progress_pct >= 100:
            needs_recalibration = True
            bar_note = "Needs recalibration"
    if jump_uncertain:
        needs_recalibration = True
        bar_note = "Needs recalibration"
    if death_after:
        needs_recalibration = True
        bar_note = "Death logged — set current % to recalibrate"
    if missing_since:
        bar_known = False
        if progress_pct is None:
            progress_pct = baseline_pct
        bar_note = f"at least {progress_pct:.1f}% (+ {missing_since} gains without %)"

    login_times = [_as_dt(row.get("ts")) for row in (logins or []) if isinstance(row, dict)]
    xp_times = [_as_dt(row.get("ts")) for row in trio_xp]
    aa_times = [_as_dt(row.get("ts")) for row in aa_xp]
    ability_times = [_as_dt(row.get("ts")) for row in levels if _is_ability(row)]
    session_marks = [stamp for stamp in xp_times + aa_times + ability_times if stamp]
    sessions = split_sessions(session_marks, [stamp for stamp in login_times if stamp])
    reset_at = _as_dt((session_reset or {}).get("ts")) if session_reset else None
    current_session = sessions[-1] if sessions else None
    if reset_at and current_session and reset_at > current_session[0]:
        current_session = (reset_at, current_session[1] if current_session[1] > reset_at else reset_at)

    def in_session(row: dict[str, Any], window: tuple[datetime, datetime] | None) -> bool:
        when = _as_dt(row.get("ts"))
        if when is None or window is None:
            return False
        start, end = window
        if reset_at and when < reset_at:
            return False
        return start <= when <= end or when >= start

    session_rows = [row for row in trio_xp if in_session(row, current_session)]
    session_points = []
    for row in session_rows:
        pct = _pct(row.get("pct"))
        when = _as_dt(row.get("ts"))
        if pct is None or when is None:
            continue
        session_points.append((when, pct))
    session_start = current_session[0] if current_session else None
    pct_per_hour = _pace_pct(session_points, start=session_start)

    last_xp_at = None
    for row in reversed(trio_xp):
        last_xp_at = _as_dt(row.get("ts"))
        if last_xp_at:
            break
    last_aa_at = None
    for row in reversed(aa_xp):
        last_aa_at = _as_dt(row.get("ts"))
        if last_aa_at:
            break
    last_ability_at = None
    for row in reversed(levels):
        if _is_ability(row):
            last_ability_at = _as_dt(row.get("ts"))
            if last_ability_at:
                break
    stamps = [stamp for stamp in (last_xp_at, last_aa_at, last_ability_at) if stamp]
    clock = now or (max(stamps) if stamps else None)
    rolling_points = []
    if clock is not None:
        window_start = clock - ROLLING_WINDOW
        for row in trio_xp:
            when = _as_dt(row.get("ts"))
            pct = _pct(row.get("pct"))
            if when is None or pct is None:
                continue
            if when >= window_start:
                rolling_points.append((when, pct))
    rolling_pct_per_hour = _pace_pct(rolling_points)

    all_points = []
    for row in trio_xp:
        pct = _pct(row.get("pct"))
        when = _as_dt(row.get("ts"))
        if pct is None or when is None:
            continue
        all_points.append((when, pct))
    all_time_pct_per_hour = _pace_pct(all_points)

    hours_to_level = None
    if (
        progress_pct is not None
        and not needs_recalibration
        and pct_per_hour
        and pct_per_hour > 0
        and progress_pct < 100
    ):
        hours_to_level = (100.0 - progress_pct) / pct_per_hour

    aa_points: list[tuple[datetime, float]] = []
    aa_total = None
    previous_total = None
    for row in levels:
        if not _is_ability(row):
            continue
        gained = row.get("ability_points")
        total = row.get("ability_total")
        when = _as_dt(row.get("ts"))
        if total is not None:
            if previous_total is not None and int(total) < int(previous_total) and when is not None:
                spent = float(previous_total) - float(total)
                aa_points.append((when, -spent))
            aa_total = total
            previous_total = total
        if not gained:
            continue
        if when is None:
            continue
        aa_points.append((when, float(gained)))
    session_aa = []
    if current_session:
        for when, value in aa_points:
            if when >= current_session[0]:
                session_aa.append((when, value if value > 0 else 0.0))
    aa_per_hour = _pace_pct([(when, value) for when, value in session_aa if value > 0], start=current_session[0] if current_session else None)
    if aa_per_hour is None and session_aa:
        gains = [item for item in session_aa if item[1] > 0]
        aa_per_hour = _pace_pct(gains, start=current_session[0] if current_session else None)

    session_aa_xp = [row for row in aa_xp if in_session(row, current_session)]
    session_aa_points = sum(value for _, value in session_aa if value > 0)
    aa_session_gains = len(session_aa_xp)
    aa_xp_known = []
    aa_xp_missing = 0
    session_aa_pct_points = []
    for row in session_aa_xp:
        when = _as_dt(row.get("ts"))
        pct = _pct(row.get("pct"))
        if pct is None:
            aa_xp_missing += 1
            continue
        aa_xp_known.append(pct)
        if when is not None:
            session_aa_pct_points.append((when, pct))
    aa_pct_per_hour = _pace_pct(session_aa_pct_points, start=session_start)
    session_aa_gain_points = []
    for row in session_aa_xp:
        when = _as_dt(row.get("ts"))
        if when is not None:
            session_aa_gain_points.append((when, 1.0))
    aa_gains_per_hour = _pace_pct(session_aa_gain_points, start=session_start)

    rolling_aa_pct = []
    rolling_aa_gains = []
    if clock is not None:
        window_start = clock - ROLLING_WINDOW
        for row in aa_xp:
            when = _as_dt(row.get("ts"))
            if when is None or when < window_start:
                continue
            rolling_aa_gains.append((when, 1.0))
            pct = _pct(row.get("pct"))
            if pct is not None:
                rolling_aa_pct.append((when, pct))
    aa_rolling_pct_per_hour = _pace_pct(rolling_aa_pct)
    aa_rolling_gains_per_hour = _pace_pct(rolling_aa_gains)

    last_point_row = None
    for row in levels:
        if _is_ability(row) and row.get("ability_points"):
            last_point_row = row
    aa_since_point = []
    for row in aa_xp:
        if last_point_row is None or _is_after(row, last_point_row):
            aa_since_point.append(row)
    aa_known_since = [_pct(row.get("pct")) for row in aa_since_point]
    aa_known_since = [pct for pct in aa_known_since if pct is not None]
    aa_missing_since = sum(1 for row in aa_since_point if _pct(row.get("pct")) is None)
    aa_progress_pct = sum(aa_known_since) if aa_known_since else None
    aa_bar_known = bool(aa_known_since) and aa_missing_since == 0
    if aa_progress_pct is not None and aa_progress_pct > 100:
        aa_bar_known = False

    latest_aa_xp = aa_xp[-1] if aa_xp else None
    latest_aa_point = None
    for row in reversed(levels):
        if _is_ability(row) and row.get("ability_points"):
            latest_aa_point = row
            break

    current_level = level if level is not None else walked_level
    remaining = None if progress_pct is None else max(0.0, 100.0 - float(progress_pct))
    kill_stats = _kills_to_level(since, [row for row in (kills or []) if isinstance(row, dict)], remaining)

    missing = sum(1 for row in xp if _pct(row.get("pct")) is None)
    levels_per_hour = None if pct_per_hour is None else pct_per_hour / 100.0

    return {
        "caveat": MULTI_CLASS_CAVEAT,
        "honesty": _XP_HONESTY,
        "levels_per_hour": levels_per_hour,
        "pct_per_hour": pct_per_hour,
        "rolling_pct_per_hour": rolling_pct_per_hour,
        "all_time_pct_per_hour": all_time_pct_per_hour,
        "progress_pct": progress_pct,
        "bar_known": bar_known and not progress_unknown,
        "progress_unknown": progress_unknown,
        "hours_to_level": hours_to_level,
        "xp_lines": len(xp),
        "xp_lines_without_percent": missing,
        "xp_lines_without_percent_since": missing_since,
        "aa_per_hour": aa_per_hour,
        "aa_total": aa_total,
        "aa_note": "Ability points are the gained amounts on the log lines. Spending that lowers the stored total is counted. Pace uses the current session.",
        "aa_honesty": _AA_HONESTY,
        "aa_pct_per_hour": aa_pct_per_hour,
        "aa_rolling_pct_per_hour": aa_rolling_pct_per_hour,
        "aa_gains_per_hour": aa_gains_per_hour,
        "aa_rolling_gains_per_hour": aa_rolling_gains_per_hour,
        "aa_session_gains": aa_session_gains,
        "aa_session_points": session_aa_points,
        "aa_xp_lines": len(aa_xp),
        "aa_xp_lines_without_percent": sum(1 for row in aa_xp if _pct(row.get("pct")) is None),
        "aa_progress_pct": aa_progress_pct,
        "aa_bar_known": aa_bar_known,
        "aa_latest": latest_aa_xp,
        "aa_latest_point": latest_aa_point,
        "history": level_history(levels),
        "new_at_level": spells_new_at_level(spells or [], selected, current_level),
        "classes": selected,
        "trio": current_trio if current_trio != "unknown" else ("/".join(selected) if selected else None),
        "level": current_level,
        "baseline_source": baseline_source,
        "needs_recalibration": needs_recalibration,
        "bar_note": bar_note,
        "death_uncertain": death_after,
        "session_start": session_start.isoformat() if session_start else None,
        "kills_to_level": kill_stats.get("kills_to_level"),
        "kill_stats": kill_stats,
        "zone_band": {
            "zone": zone or None,
            "level_requirement": zone_level or None,
            "status": "sourced" if zone_level else "unknown",
            "note": None if zone_level else "No sourced level band for this zone is in the app data.",
        },
    }
