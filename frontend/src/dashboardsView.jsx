import React, { useCallback, useEffect, useRef, useState } from 'react'
import { openParserStream } from './parserApi.js'
import { normalizeXpOverlayView, xpOverlayModel } from './overlayView.js'
import {
  getDashboardConsidered,
  getDashboardLeveling,
  postDashboardCheckpoint,
  postDashboardResetSession,
  getDashboardLoot,
  getDashboardMob,
  getDashboardOverlay,
  getDashboardOverview,
  getDashboardRaids,
  postDashboardFavourite,
  postDashboardLockout,
  postDashboardMoteGrade,
  postDashboardWishes,
} from './parserApi.js'
import {
  DASHBOARD_LIVE_EVENTS,
  HOME_JUMPS,
  MULTI_CLASS_CAVEAT,
  XP_HONESTY,
  conAggroClass,
  conLine,
  considerFaction,
  dashboardEventRefreshes,
  debounceMs,
  dropRateLabel,
  formatHours,
  formatLevelsPerHour,
  formatPctPerHour,
  homeDpsText,
  homeFightStatus,
  homeLoadout,
  homeMobLine,
  toastText,
  toastsFromStream,
} from './dashboardsView.js'

function useDashboard(loader, character, wishes, deps) {
  const [body, setBody] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const loaderRef = useRef(loader)
  const wishesRef = useRef(wishes)
  const characterRef = useRef(character)
  loaderRef.current = loader
  wishesRef.current = wishes
  characterRef.current = character

  const requestId = useRef(0)

  const reload = useCallback(async () => {
    const name = (characterRef.current || '').trim()
    const ticket = ++requestId.current
    if (!name) {
      setBody(null)
      setError('')
      return
    }
    setLoading(true)
    try {
      const wishList = wishesRef.current
      if (Array.isArray(wishList)) await postDashboardWishes(name, wishList)
      const next = await loaderRef.current(name)
      if (ticket !== requestId.current || (characterRef.current || '').trim() !== name) return
      setBody(next)
      setError('')
    } catch (err) {
      if (ticket !== requestId.current) return
      setError(String(err.message || err))
    } finally {
      if (ticket === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const name = (character || '').trim()
    const ticket = ++requestId.current
    setBody(null)
    setError('')
    if (!name) {
      return undefined
    }
    setLoading(true)
    const run = async () => {
      try {
        if (Array.isArray(wishes)) await postDashboardWishes(name, wishes)
        const next = await loader(name)
        if (!cancelled && ticket === requestId.current) {
          setBody(next)
          setError('')
        }
      } catch (err) {
        if (!cancelled && ticket === requestId.current) setError(String(err.message || err))
      } finally {
        if (!cancelled && ticket === requestId.current) setLoading(false)
      }
    }
    run()
    return () => {
      cancelled = true
    }
  }, deps) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const name = (character || '').trim()
    if (!name) return undefined
    let timer = 0
    const schedule = () => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        reload()
      }, debounceMs('dashboard'))
    }
    const stream = openParserStream({
      events: DASHBOARD_LIVE_EVENTS,
      onEvent: (data, ev) => {
        const type = ev?.type || data?.type
        if (dashboardEventRefreshes(type)) schedule()
      },
    })
    return () => {
      clearTimeout(timer)
      stream.close()
    }
  }, [character, reload])

  return { body, error, loading, reload }
}

function EmptyCharacter() {
  return (
    <p className="muted" data-testid="dashboard-need-character">
      Choose a Parser log, a character on Currencies, or import that character, so these pages can use the combat log under that name.
    </p>
  )
}

function StatList({ stats }) {
  const entries = stats && typeof stats === 'object' ? Object.entries(stats) : []
  if (!entries.length) return <span className="muted">unknown</span>
  return (
    <span>
      {entries.map(([key, value]) => `${key} ${value}`).join(' · ')}
    </span>
  )
}

function Sparkline({ curve }) {
  const buckets = curve?.available ? curve.buckets || [] : []
  if (!buckets.length) {
    return <p className="muted" data-testid="dps-curve-empty">{curve?.reason || 'No DPS curve is stored for this fight.'}</p>
  }
  const values = buckets.map((row) => Number(row.you) || 0)
  const max = Math.max(...values, 1)
  const width = 280
  const height = 64
  const step = buckets.length === 1 ? width : width / (buckets.length - 1)
  const points = values.map((value, index) => {
    const x = index * step
    const y = height - (value / max) * (height - 4) - 2
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
  return (
    <svg className="dps-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Your damage over the fight" data-testid="dps-curve">
      <polyline fill="none" stroke="currentColor" strokeWidth="2" points={points} />
    </svg>
  )
}

function HomeJumps({ onOpenTab }) {
  return (
    <nav className="home-jumps" aria-label="Open from home" data-testid="home-jumps">
      {HOME_JUMPS.map((jump) => (
        <button key={jump.id} type="button" className="home-jump" onClick={() => onOpenTab?.(jump.id)}>
          {jump.label}
        </button>
      ))}
    </nav>
  )
}

function RecentList({ rows, empty, renderRow }) {
  if (!rows.length) return <p className="muted">{empty}</p>
  return <ul className="dashboard-list">{rows.map(renderRow)}</ul>
}

export function HomeOverview({ character, body, loading, error, onOpenTab }) {
  const mob = body?.current_mob || {}
  const dps = body?.dps || {}
  const loots = body?.recent_loots || []
  const kills = body?.recent_kills || []
  const zones = body?.zones || []
  return (
    <div className="panel dashboard-panel home-screen" data-testid="overview-panel">
      <header className="home-head">
        <div>
          <p className="home-kicker">Home</p>
          <h2 data-testid="home-character">{character}</h2>
          {body ? <p className="muted" data-testid="home-loadout">{homeLoadout(body.leveling)}</p> : null}
        </div>
        {body ? <p className="home-status" data-testid="home-status">{homeFightStatus(mob)}</p> : null}
      </header>
      <p className="note" data-testid="overview-caveat">{body?.caveat || MULTI_CLASS_CAVEAT}</p>
      <HomeJumps onOpenTab={onOpenTab} />
      <p className="muted" data-testid="home-shortcut-hint">Press ? for keyboard shortcuts.</p>
      {loading && !body ? <p className="muted">Loading the log…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {body ? (
        <>
          <h3 className="home-group">Right now</h3>
          <div className="dashboard-grid">
            <ConTargetCard consider={body.consider} />
            <section className="dashboard-card" data-testid="card-current-mob">
              <h3>Current mob</h3>
              <p className="home-card-value">{homeMobLine(mob)}</p>
              <p className="muted">{mob.zone || 'zone unknown'}</p>
              {(mob.last_targets || []).length ? (
                <p className="muted">Recent: {(mob.last_targets || []).join(', ')}</p>
              ) : null}
            </section>
            <section className="dashboard-card" data-testid="card-dps">
              <h3>DPS</h3>
              <p className="home-card-value">{homeDpsText(dps.your_dps)}</p>
              <p className="muted">{(dps.targets || []).join(', ') || 'no targets'}</p>
              <Sparkline curve={dps.curve} />
            </section>
            <section className="dashboard-card" data-testid="card-leveling">
              <h3>Leveling</h3>
              <p className="home-card-value">{formatPctPerHour(body?.leveling?.pct_per_hour) !== 'unknown' ? formatPctPerHour(body?.leveling?.pct_per_hour) : formatLevelsPerHour(body?.leveling?.levels_per_hour)}</p>
              <p className="muted">Time to level {formatHours(body?.leveling?.hours_to_level)}</p>
              <p className="muted">{body?.leveling?.progress_pct == null ? 'Progress unknown' : `Bar ${Number(body.leveling.progress_pct).toFixed(1)}%`}</p>
            </section>
          </div>
          <h3 className="home-group">Recent</h3>
          <div className="dashboard-grid">
            <section className="dashboard-card" data-testid="card-drops">
              <h3>Recent drops</h3>
              <RecentList
                rows={loots}
                empty="No loot yet."
                renderRow={(row, index) => (
                  <li key={`${row.item}-${index}`}>{row.item || row.coin_text || 'unknown'}{row.from ? ` from ${row.from}` : ''}</li>
                )}
              />
            </section>
            <section className="dashboard-card" data-testid="card-kills">
              <h3>Recent kills</h3>
              <RecentList
                rows={kills}
                empty="No kills yet."
                renderRow={(row, index) => (
                  <li key={`${row.mob}-${index}`}>{row.mob || 'unknown'}</li>
                )}
              />
            </section>
            <section className="dashboard-card" data-testid="card-zones">
              <h3>Zones</h3>
              {zones.length ? (
                <ul className="zone-strip">
                  {zones.map((row) => (
                    <li key={`${row.zone}-${row.ts}`}>{row.zone}{row.instance?.tier ? ` · ${row.instance.tier}` : ''}</li>
                  ))}
                </ul>
              ) : <p className="muted">No zone yet.</p>}
            </section>
          </div>
        </>
      ) : null}
    </div>
  )
}

export function OverviewPanel({ character, wishes, onOpenTab }) {
  const { body, error, loading } = useDashboard(
    (name) => getDashboardOverview(name),
    character,
    wishes,
    [character, (wishes || []).join('|')],
  )
  const name = (character || '').trim()
  if (!name) {
    return (
      <div className="panel dashboard-panel home-screen" data-testid="overview-panel">
        <header className="home-head">
          <div>
            <p className="home-kicker">Home</p>
            <h2>Overview</h2>
          </div>
        </header>
        <EmptyCharacter />
        <HomeJumps onOpenTab={onOpenTab} />
        <p className="muted" data-testid="home-shortcut-hint">Press ? for keyboard shortcuts.</p>
      </div>
    )
  }
  return (
    <HomeOverview
      character={name}
      body={body}
      loading={loading}
      error={error}
      onOpenTab={onOpenTab}
    />
  )
}

export function LootPanel({ character, wishes }) {
  const [grade, setGrade] = useState('')
  const [tick, setTick] = useState(0)
  const { body, error, loading } = useDashboard(
    (name) => getDashboardLoot(name),
    character,
    wishes,
    [character, (wishes || []).join('|'), tick],
  )
  useEffect(() => {
    if (body && body.mote_notable_grade != null && grade === '') setGrade(String(body.mote_notable_grade))
  }, [body, grade])
  if (!(character || '').trim()) return <div className="panel"><h2>Loot</h2><EmptyCharacter /></div>
  const saveGrade = async () => {
    const trimmed = grade.trim()
    await postDashboardMoteGrade(trimmed === '' ? null : Number(trimmed))
    setTick((n) => n + 1)
  }
  const star = async (item, starred) => {
    await postDashboardFavourite({ character, kind: 'item', name: item, starred: !starred })
    setTick((n) => n + 1)
  }
  return (
    <div className="panel dashboard-panel" data-testid="loot-panel">
      <h2>Loot</h2>
      <p className="muted">Drop rate is your loot lines divided by your kills of that mob. A mob you have not killed stays unknown.</p>
      {loading ? <p className="muted">Loading loot…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="row">
        <label>
          Notable mote grade
          <input
            type="number"
            min="1"
            max="10"
            value={grade}
            placeholder="blank skips motes"
            data-testid="mote-grade"
            onChange={(event) => setGrade(event.target.value)}
          />
        </label>
        <button type="button" onClick={saveGrade}>Save grade</button>
      </div>
      <h3>Your drop rates</h3>
      <table className="data-table" data-testid="drop-rates">
        <thead>
          <tr><th>Mob</th><th>Loots</th><th>Kills</th><th>Rate</th></tr>
        </thead>
        <tbody>
          {(body?.drop_rates || []).map((row) => {
            const label = dropRateLabel(row.loots, row.kills)
            return (
              <tr key={row.mob}>
                <td>{row.mob}</td>
                <td>{row.loots}</td>
                <td>{row.kills}</td>
                <td>{row.rate_text || label.text}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <h3>History</h3>
      <ul className="dashboard-list" data-testid="loot-ledger">
        {(body?.loot || []).map((row, index) => {
          const knowledge = row.knowledge || {}
          return (
            <li key={`${row.item}-${row.ts}-${index}`}>
              <button
                type="button"
                className={row.favourite ? 'star on' : 'star'}
                aria-label={row.favourite ? 'Unstar item' : 'Star item'}
                onClick={() => star(row.item, row.favourite)}
              >
                {row.favourite ? '★' : '☆'}
              </button>
              <strong>{row.item || 'unknown'}</strong>
              {row.from ? <span> from {row.from}</span> : null}
              {row.mode ? <span className="muted"> · {row.mode}</span> : null}
              {(row.notable || []).length ? <span className="badge">Notable: {row.notable.join(', ')}</span> : null}
              <div className="muted">
                {knowledge.known ? <StatList stats={knowledge.stats} /> : (knowledge.note || 'unknown')}
              </div>
              {(knowledge.quests || []).length ? (
                <div className="quest-flags">
                  {(knowledge.quests || []).map((flag) => (
                    <span key={flag.quest} className="badge">{flag.quest}</span>
                  ))}
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      {(body?.loot || []).length ? null : <p className="muted">No loot in the log yet.</p>}
    </div>
  )
}

export function LevelingPanel({ character, payload }) {
  const remote = useDashboard(
    (name) => getDashboardLeveling(name),
    character,
    null,
    [character, payload ? 'fixed' : 'live'],
  )
  const body = payload || remote.body
  const error = payload ? '' : remote.error
  const loading = payload ? false : remote.loading
  const [checkpointPct, setCheckpointPct] = useState('')
  if (!payload && !(character || '').trim()) {
    return <div className="panel"><h2>Leveling & AA</h2><EmptyCharacter /></div>
  }
  const band = body?.zone_band || {}
  const pace = body?.pct_per_hour != null ? formatPctPerHour(body.pct_per_hour) : formatLevelsPerHour(body?.levels_per_hour)
  const barText = body?.bar_note
    || (body?.progress_unknown ? 'Progress unknown' : (body?.bar_known ? `Bar ${body.progress_pct == null ? 'unknown' : `${Number(body.progress_pct).toFixed(1)}%`}` : (body?.progress_pct == null ? 'Progress unknown' : `at least ${Number(body.progress_pct).toFixed(1)}%`)))
  const saveCheckpoint = async () => {
    const pct = Number(checkpointPct)
    if (!Number.isFinite(pct)) return
    await postDashboardCheckpoint({ character, pct, trio: body?.trio, level: body?.level })
    if (remote.reload) remote.reload()
  }
  const resetSession = async () => {
    await postDashboardResetSession(character)
    if (remote.reload) remote.reload()
  }
  return (
    <div className="panel dashboard-panel" data-testid="leveling-panel">
      <h2>Leveling & AA</h2>
      <p className="note" data-testid="leveling-caveat">{body?.caveat || MULTI_CLASS_CAVEAT}</p>
      <p className="muted">{body?.honesty || XP_HONESTY}</p>
      <p data-testid="leveling-identity">
        Level {body?.level ?? 'unknown'}
        {' · '}
        {body?.trio || (body?.classes || []).join('/') || 'trio unknown'}
        {' · '}
        {body?.baseline_source || 'Session'}
      </p>
      {loading ? <p className="muted">Loading experience…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <div className="dashboard-grid">
        <section className="dashboard-card">
          <h3>Pace</h3>
          <p data-testid="xp-pace">{pace}</p>
          <p className="muted" data-testid="xp-rolling">Last 30 min {formatPctPerHour(body?.rolling_pct_per_hour)}</p>
          <p className="muted" data-testid="xp-all-time">All time {formatPctPerHour(body?.all_time_pct_per_hour)}</p>
          <p className="muted" data-testid="time-to-level">Time to level {formatHours(body?.hours_to_level)}</p>
          <p className="muted" data-testid="xp-bar">{barText}</p>
          <p className="muted" data-testid="kills-to-level">
            Kills to level {body?.kills_to_level == null ? 'unknown' : Number(body.kills_to_level).toFixed(1)}
            {body?.kill_stats ? ` · solo ${body.kill_stats.solo_kills || 0} · party ${body.kill_stats.party_kills || 0}` : ''}
          </p>
          {body?.needs_recalibration ? <p className="note" data-testid="needs-recalibration">{body.bar_note || 'Needs recalibration'}</p> : null}
          <div className="leveling-actions">
            <label>
              Set current %
              <input
                data-testid="set-current-pct"
                type="number"
                min="0"
                max="100"
                step="0.1"
                value={checkpointPct}
                onChange={(event) => setCheckpointPct(event.target.value)}
              />
            </label>
            <button type="button" data-testid="save-checkpoint" onClick={saveCheckpoint}>Save checkpoint</button>
            <button type="button" data-testid="reset-session" onClick={resetSession}>Reset session</button>
          </div>
          {body?.xp_lines_without_percent ? (
            <p className="muted">{body.xp_lines_without_percent} experience line(s) had no percent and were not counted as 0.</p>
          ) : null}
        </section>
        <section className="dashboard-card">
          <h3>AA</h3>
          <p data-testid="aa-pace">{body?.aa_per_hour == null ? 'unknown' : `${Number(body.aa_per_hour).toFixed(2)} points / hour`}</p>
          <p className="muted">{body?.aa_total == null ? 'Total unknown' : `You now have ${body.aa_total}`}</p>
          <p className="muted">{body?.aa_note}</p>
        </section>
        <section className="dashboard-card">
          <h3>Zone band</h3>
          <p>{band.zone || 'zone unknown'}</p>
          <p className="muted" data-testid="zone-band">
            {band.status === 'sourced' ? band.level_requirement : 'unknown'}
          </p>
          {band.note ? <p className="muted">{band.note}</p> : null}
        </section>
      </div>
      <h3>Level history</h3>
      <ul className="dashboard-list" data-testid="level-history">
        {(body?.history || []).map((row, index) => (
          <li key={`${row.start_ts}-${index}`}>
            {row.classes || 'classes unknown'} · {row.start_level ?? '?'} → {row.end_level ?? '?'}
            {row.classes_note ? <span className="muted"> · {row.classes_note}</span> : null}
          </li>
        ))}
      </ul>
      <h3>New at this level</h3>
      <p className="muted">Sourced spells only. A spell with no cast level on file is left out.</p>
      <ul className="dashboard-list" data-testid="new-at-level">
        {(body?.new_at_level || []).map((row) => (
          <li key={`${row.class}-${row.name}`}>{row.name} · {row.class} · L{row.level}</li>
        ))}
      </ul>
      {(body?.new_at_level || []).length ? null : <p className="muted">Nothing sourced for this level.</p>}
    </div>
  )
}

export function RaidsPanel({ character, onSelectMob }) {
  const [mob, setMob] = useState('')
  const [note, setNote] = useState('')
  const [tick, setTick] = useState(0)
  const [page, setPage] = useState(null)
  const { body, error, loading } = useDashboard(
    (name) => getDashboardRaids(name),
    character,
    null,
    [character, tick],
  )
  if (!(character || '').trim()) return <div className="panel"><h2>Raid targets</h2><EmptyCharacter /></div>
  const week = body?.lockout_week || {}
  const save = async () => {
    if (!mob.trim()) return
    await postDashboardLockout({ character, mob: mob.trim(), note, clear: false })
    setTick((n) => n + 1)
  }
  const openMob = async (name) => {
    try {
      const detail = await getDashboardMob(character, name)
      setPage(detail)
      if (onSelectMob) onSelectMob(name)
    } catch (err) {
      setPage({
        name,
        drop_rate_text: 'unknown',
        wiki_level_note: String(err.message || err),
        your_considers: [],
        your_loots: [],
      })
    }
  }
  return (
    <div className="panel dashboard-panel" data-testid="raids-panel">
      <h2>Raid targets</h2>
      <p className="note" data-testid="lockout-week">{week.note}</p>
      <p data-testid="lockout-countdown">{week.countdown_label || 'unknown'}</p>
      <p className="muted">{body?.unverified_note}</p>
      {loading ? <p className="muted">Loading kills…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      <h3>Kills</h3>
      <ul className="dashboard-list" data-testid="raid-kills">
        {(body?.kills || []).map((row, index) => (
          <li key={`${row.mob}-${row.ts}-${index}`}>
            <button type="button" className="linkish" onClick={() => openMob(row.mob)}>{row.mob}</button>
            <span className="muted"> · {row.difficulty === 'unknown' ? 'difficulty unknown' : row.difficulty}</span>
            <span className="muted"> · {row.zone || 'zone unknown'}</span>
          </li>
        ))}
      </ul>
      {(body?.kills || []).length ? null : <p className="muted">No named, mini-boss, or raid kill is in the log yet.</p>}
      <h3>Your lockouts</h3>
      <p className="muted">These are UNVERIFIED. The app does not invent a reset time for them.</p>
      <ul className="dashboard-list" data-testid="user-lockouts">
        {(body?.user_lockouts || []).map((row) => (
          <li key={row.mob}>
            {row.mob} · {row.status || 'UNVERIFIED'}
            {row.note ? ` · ${row.note}` : ''}
          </li>
        ))}
      </ul>
      <div className="row">
        <input value={mob} placeholder="Mob name" aria-label="Lockout mob" onChange={(event) => setMob(event.target.value)} />
        <input value={note} placeholder="Your note" aria-label="Lockout note" onChange={(event) => setNote(event.target.value)} />
        <button type="button" onClick={save}>Save lockout</button>
      </div>
      {page ? (
        <section data-testid="mob-page">
          <h3>{page.name}</h3>
          <p>Your drop rate {page.drop_rate_text || 'unknown'}</p>
          <p className="muted">{page.wiki_level ? `Wiki level ${page.wiki_level}` : page.wiki_level_note}</p>
          <h4>Considered</h4>
          <ul>
            {(page.your_considers || []).map((row, index) => (
              <li key={`${row.ts}-${index}`}>{conLine(row)}{row.zone ? ` · ${row.zone}` : ''}</li>
            ))}
          </ul>
          <h4>Looted</h4>
          <ul>
            {(page.your_loots || []).map((row, index) => (
              <li key={`${row.item}-${index}`}>{row.item || 'unknown'}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

export function RecentlyConsidered({ character, onSelectMob }) {
  const { body } = useDashboard(
    (name) => getDashboardConsidered(name),
    character,
    null,
    [character],
  )
  const rows = body?.considered || []
  if (!rows.length) return null
  return (
    <section className="dashboard-card" data-testid="recently-considered">
      <h3>Recently considered</h3>
      <ul className="dashboard-list">
        {rows.map((row, index) => (
          <li key={`${row.mob}-${row.ts}-${index}`}>
            <button type="button" className="linkish" onClick={() => onSelectMob && onSelectMob(row.mob)}>
              {conLine(row)}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DashboardToasts() {
  const [toast, setToast] = useState(null)
  useEffect(() => {
    const stream = openParserStream({
      toast: (data) => {
        const next = toastsFromStream(data, { live: true })
        if (next[0]) setToast(next[0])
      },
    })
    return () => stream.close()
  }, [])
  useEffect(() => {
    if (!toast) return undefined
    const timer = setTimeout(() => setToast(null), 8000)
    return () => clearTimeout(timer)
  }, [toast])
  if (!toast) return null
  return (
    <div className="live-toast" role="status" data-testid="live-toast">
      {toast.kind === 'level' ? 'Level up' : 'Notable loot'}
      <strong>{toastText(toast)}</strong>
    </div>
  )
}

export function ConTargetCard({ consider, compact = false }) {
  const faction = considerFaction(consider)
  const tone = conAggroClass(consider)
  return (
    <section
      className={`dashboard-card con-target-card ${tone}`}
      data-testid="con-target-card"
      data-aggro={faction.will_attack === true ? 'hostile' : faction.will_attack === false ? 'peaceful' : 'unknown'}
    >
      <h3>Con / Target</h3>
      {!consider ? (
        <p className="muted">No consider yet.</p>
      ) : (
        <>
          <p className="home-card-value con-target-name">{consider.mob || 'unknown mob'}</p>
          <p className="muted">{consider.con || 'unknown'}{consider.level == null ? '' : ` · Lvl ${consider.level}`}</p>
          {faction.faction_status ? (
            <p className="con-faction-status" data-testid="con-faction-status">{faction.faction_status}</p>
          ) : (
            <p className="muted" data-testid="con-faction-unknown">Faction unknown</p>
          )}
          {!compact && consider.regard ? <p className="muted">{consider.regard}</p> : null}
        </>
      )}
    </section>
  )
}

export function XpOverlayCard({ payload, viewMode = 'both', onViewMode }) {
  const xp = xpOverlayModel(payload)
  const view = normalizeXpOverlayView(viewMode)
  if (!xp.loaded) return <p className="overlay-banner xp-overlay-loading">Loading…</p>
  const showXp = view !== 'aa'
  const showAa = view !== 'xp'
  return (
    <div className="xp-overlay-card" data-testid="xp-overlay-card" data-view={view}>
      <div className="xp-overlay-toolbar">
        <div className="xp-overlay-views" role="group" aria-label="Experience overlay view">
          {['both', 'xp', 'aa'].map((choice) => (
            <button
              key={choice}
              type="button"
              className={`overlay-no-drag xp-overlay-view${view === choice ? ' active' : ''}`}
              data-testid={`xp-overlay-view-${choice}`}
              aria-pressed={view === choice}
              onClick={() => onViewMode?.(choice)}
            >
              {choice === 'both' ? 'Both' : choice === 'xp' ? 'XP' : 'AA'}
            </button>
          ))}
        </div>
      </div>
      {showXp ? (
        <div className="xp-overlay-block" data-testid="xp-overlay-xp-block">
          <div className="xp-overlay-head">
            <span className="xp-overlay-level" data-testid="xp-overlay-level">{xp.level == null ? 'Lv —' : `Lv ${xp.level}`}</span>
            <span className="xp-overlay-pct" data-testid="xp-overlay-pct">{xp.progressText}</span>
            {xp.trio ? <span className="xp-overlay-trio" data-testid="xp-overlay-trio" title={xp.trio}>{xp.trio}</span> : null}
          </div>
          <div
            className="xp-overlay-bar"
            role="progressbar"
            aria-label="Experience toward next level"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={xp.barKnown ? Math.round(xp.barPct) : undefined}
            data-known={xp.barKnown ? '1' : '0'}
            data-testid="xp-overlay-bar"
          >
            <div className="xp-overlay-bar-fill" style={{ width: `${xp.barPct}%` }} />
          </div>
          <div className="xp-overlay-grid">
            <span className="xp-overlay-stat" data-testid="xp-overlay-session"><span className="xp-overlay-label">Session</span> {xp.sessionText}</span>
            <span className="xp-overlay-stat xp-overlay-eta" data-testid="xp-overlay-eta"><span className="xp-overlay-label">To level</span> {xp.etaText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-rolling"><span className="xp-overlay-label">30m</span> {xp.rollingText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-kills"><span className="xp-overlay-label">Kills</span> {xp.killsText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-last"><span className="xp-overlay-label">Last</span> {xp.lastGainText}</span>
          </div>
        </div>
      ) : null}
      {showAa ? (
        <div className="xp-overlay-block xp-overlay-aa" data-testid="xp-overlay-aa-block">
          <div className="xp-overlay-head">
            <span className="xp-overlay-level" data-testid="xp-overlay-aa-label">AA</span>
            <span className="xp-overlay-pct" data-testid="xp-overlay-aa-total">{xp.aaTotalText}</span>
            <span className="xp-overlay-pct" data-testid="xp-overlay-aa-progress">{xp.aaProgressText}</span>
          </div>
          <div
            className="xp-overlay-bar xp-overlay-aa-bar"
            role="progressbar"
            aria-label="AA experience toward next ability point"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={xp.aaBarKnown ? Math.round(xp.aaBarPct) : undefined}
            data-known={xp.aaBarKnown ? '1' : '0'}
            data-testid="xp-overlay-aa-bar"
          >
            <div className="xp-overlay-bar-fill" style={{ width: `${xp.aaBarPct}%` }} />
          </div>
          <div className="xp-overlay-grid">
            <span className="xp-overlay-stat" data-testid="xp-overlay-aa-session"><span className="xp-overlay-label">Session</span> {xp.aaSessionPaceText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-aa-points"><span className="xp-overlay-label">Points</span> {xp.aaSessionPointsText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-aa-rolling"><span className="xp-overlay-label">30m</span> {xp.aaRollingText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-aa-gains"><span className="xp-overlay-label">Gains</span> {xp.aaSessionGainsText}</span>
            <span className="xp-overlay-stat" data-testid="xp-overlay-aa-last"><span className="xp-overlay-label">Last</span> {xp.aaLastGainText}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}

export function overlayCardText(payload) {
  if (!payload) return 'Loading…'
  if (payload.kind === 'con') return conLine(payload.consider)
  const pct = payload.progress_pct != null ? `${Number(payload.progress_pct).toFixed(1)}%` : (payload.latest && payload.latest.pct != null ? `${payload.latest.pct}%` : 'no percent')
  const pace = payload.pct_per_hour != null ? formatPctPerHour(payload.pct_per_hour) : formatLevelsPerHour(payload.levels_per_hour)
  return `${pace} · ${pct}`
}

export { getDashboardOverlay }
