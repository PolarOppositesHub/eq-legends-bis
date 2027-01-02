/** Display helpers for overlay meters. Zone scope does not invent a DPS rate. */

export const ZONE_METER_NOTE = 'Totals are the sum of saved fights in this zone. DPS stays on the fight meter.'
export const FULLSCREEN_NOTE = 'Exclusive fullscreen draws over every window. This overlay does not send input to the game.'
export const AUTO_HIDE_NOTE = 'Auto-hide when EverQuest is not the focused window stays off. This version does not query the foreground window.'
export const OVERLAY_GAME_NOTE = 'For overlays over the game, set EQ Legends to borderless/windowed fullscreen. Exclusive fullscreen hides overlays (sound alerts still work).'
export const EXCLUSIVE_FULLSCREEN_WARNING = "EQ Legends is set to exclusive fullscreen, so overlays can't show over it. Switch to windowed/borderless (Fullscreen=0, window sized to your screen) or press Alt+Enter in game."

/** Voice and file alerts play in a hidden window, not the meter the game can cover. */
export function alertSoundRoute(alert) {
  const sound = alert && alert.sound
  return {
    host: 'hidden-window',
    visibleOverlay: false,
    injection: false,
    speak: sound !== 'none' && sound !== 'file',
    file: sound === 'file' ? String(alert.sound_file || '') : '',
  }
}

/** Clearing an alert banner leaves the overlay window open. */
export function dismissAlertContent() {
  return { hideWindow: false, closeWindow: false, contentVisible: false }
}

export const OVERLAY_CHOICES = [
  { id: 'dps', label: 'DPS' },
  { id: 'heal', label: 'Heal' },
  { id: 'buffs', label: 'Buffs' },
  { id: 'xp', label: 'XP / Session' },
  { id: 'con', label: 'Con / Target' },
  { id: 'keep', label: 'Keep Advisor' },
  { id: 'alert', label: 'Alerts / Timers' },
]

export const DEFAULT_OVERLAY_APPEARANCE = {
  backgroundOpacity: 0.78,
  textOpacity: 1,
  textSize: 13,
  backgroundColor: '#0a0a0a',
  accentColor: '#b8962e',
  showTitleWhenLocked: true,
  compact: false,
  alwaysOnTop: true,
}

function clampUnit(value, fallback, min, max) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, n))
}

function hexColor(value, fallback) {
  const text = String(value || '').trim()
  if (/^#[0-9a-fA-F]{6}$/.test(text)) return text.toLowerCase()
  return fallback
}

function hexRgb(value) {
  const hex = hexColor(value, '#000000').slice(1)
  const n = Number.parseInt(hex, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

export function overlayAppearance(raw) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const legacyBackground = src.backgroundOpacity == null ? src.opacity : src.backgroundOpacity
  return {
    backgroundOpacity: clampUnit(legacyBackground, DEFAULT_OVERLAY_APPEARANCE.backgroundOpacity, 0, 1),
    textOpacity: clampUnit(src.textOpacity, DEFAULT_OVERLAY_APPEARANCE.textOpacity, 0, 1),
    textSize: Math.round(clampUnit(src.textSize, DEFAULT_OVERLAY_APPEARANCE.textSize, 10, 32)),
    backgroundColor: hexColor(src.backgroundColor, DEFAULT_OVERLAY_APPEARANCE.backgroundColor),
    accentColor: hexColor(src.accentColor, DEFAULT_OVERLAY_APPEARANCE.accentColor),
    showTitleWhenLocked: src.showTitleWhenLocked == null
      ? DEFAULT_OVERLAY_APPEARANCE.showTitleWhenLocked
      : !!src.showTitleWhenLocked,
    compact: src.compact == null ? DEFAULT_OVERLAY_APPEARANCE.compact : !!src.compact,
    alwaysOnTop: src.alwaysOnTop == null ? DEFAULT_OVERLAY_APPEARANCE.alwaysOnTop : !!src.alwaysOnTop,
  }
}

/** Background alpha is separate from the text color alpha. */
export function overlayChromeStyle(raw) {
  const look = overlayAppearance(raw)
  const bg = hexRgb(look.backgroundColor)
  return {
    backgroundColor: `rgba(${bg.r}, ${bg.g}, ${bg.b}, ${look.backgroundOpacity})`,
    color: `rgba(245, 240, 230, ${look.textOpacity})`,
    borderColor: look.accentColor,
    fontSize: `${look.textSize}px`,
    accent: look.accentColor,
  }
}

export function meterRows(payload) {
  const scope = payload?.scope === 'zone' ? 'zone' : 'fight'
  const rows = Array.isArray(payload?.rows) ? payload.rows : []
  return rows.map((row) => {
    const line = {
      source: row?.source || '',
      damage: Number(row?.damage) || 0,
      heals: Number(row?.heals) || 0,
      heal_hits: Number(row?.heal_hits) || 0,
      unknown_heals: Number(row?.unknown_heals) || 0,
    }
    if (scope === 'fight') {
      line.dps = row?.dps == null ? null : row.dps
      line.sdps = row?.sdps == null ? null : row.sdps
      line.hps = row?.hps == null ? null : row.hps
    }
    return line
  })
}

export function overlayCloseControl(locked) {
  return {
    visible: !locked,
    noDrag: true,
    label: 'Close overlay',
    text: '×',
  }
}

export function closeAllIds(rows, choices) {
  const list = Array.isArray(choices) ? choices : []
  return list.filter((choice) => rows?.[choice.id]?.open).map((choice) => choice.id)
}

/** Meter poll. A busy parser (HTTP 503) backs off toward 8 seconds. */
export function meterPollDelay(previous, failed) {
  if (!failed) return 2000
  const prev = Number(previous) || 2000
  return Math.min(8000, Math.max(4000, prev * 2))
}

export function overlayIdFromSearch(search) {
  const params = new URLSearchParams(search || '')
  const id = params.get('overlay')
  if (id === 'dps' || id === 'heal' || id === 'alert' || id === 'xp' || id === 'con' || id === 'buffs' || id === 'keep') return id
  return ''
}

/** Only the alert overlay needs a live SSE socket. Meters poll over fetch. */
export function overlayNeedsAlertStream(id) {
  return id === 'alert'
}

export function overlayTargetKey(character, loadout) {
  return `${character || ''}\n${loadout || ''}`
}

/** Re-open payloads for overlay windows that are already showing. */
export function overlayRetargetRequests(state, { character = '', loadout = '' } = {}) {
  const requests = []
  for (const choice of OVERLAY_CHOICES) {
    const row = state?.[choice.id]
    if (!row?.open) continue
    requests.push({
      id: choice.id,
      character: character || '',
      loadout: loadout || '',
      scope: row.scope === 'zone' ? 'zone' : 'fight',
    })
  }
  return requests
}

/**
 * Whether a live SSE `activity` event should reload a Con or XP overlay.
 * Con reloads on a consider line; XP reloads on xp, level, slain, death, or
 * zone lines. An activity event without a kinds list reloads either overlay.
 */
export const XP_OVERLAY_ACTIVITY_KINDS = ['xp', 'aa_xp', 'level', 'slain', 'death', 'zone']
export const XP_OVERLAY_VIEWS = ['both', 'xp', 'aa']
export const XP_OVERLAY_VIEW_KEY = 'eq-xp-overlay-view'

/** Overlay view: both, regular XP only, or AA only. Unknown values become both. */
export function normalizeXpOverlayView(value) {
  const text = String(value || '').trim().toLowerCase()
  return XP_OVERLAY_VIEWS.includes(text) ? text : 'both'
}

export function nextXpOverlayView(value) {
  const current = normalizeXpOverlayView(value)
  const index = XP_OVERLAY_VIEWS.indexOf(current)
  return XP_OVERLAY_VIEWS[(index + 1) % XP_OVERLAY_VIEWS.length]
}

export function readStoredXpOverlayView(storage) {
  try {
    const store = storage || (typeof localStorage === 'undefined' ? null : localStorage)
    return normalizeXpOverlayView(store?.getItem?.(XP_OVERLAY_VIEW_KEY))
  } catch {
    return 'both'
  }
}

export function writeStoredXpOverlayView(view, storage) {
  const next = normalizeXpOverlayView(view)
  try {
    const store = storage || (typeof localStorage === 'undefined' ? null : localStorage)
    store?.setItem?.(XP_OVERLAY_VIEW_KEY, next)
  } catch {
    /* Overlay windows still keep the choice in memory if storage is blocked. */
  }
  return next
}

export const CON_OVERLAY_ACTIVITY_KINDS = ['consider']

export function overlayActivityRefreshes(id, data) {
  if (id !== 'con' && id !== 'xp') return false
  const kinds = Array.isArray(data?.kinds) ? data.kinds.map((kind) => String(kind || '')) : null
  if (!kinds) return true
  const wanted = id === 'con' ? CON_OVERLAY_ACTIVITY_KINDS : XP_OVERLAY_ACTIVITY_KINDS
  return kinds.some((kind) => wanted.includes(kind))
}

/** Activity for another character does not reload this overlay. */
export function overlayActivityMatchesCharacter(data, character) {
  const from = String(data?.character || '').trim().toLowerCase()
  const mine = String(character || '').trim().toLowerCase()
  if (!from || !mine) return true
  return from === mine
}

/** Time to level for the XP overlay: ~1h 24m, ~42m, <1m, or an em dash. */
export function formatLevelEta(hours) {
  if (hours == null || hours === '') return '—'
  const n = Number(hours)
  if (!Number.isFinite(n) || n < 0) return '—'
  const minutes = n * 60
  if (minutes < 1) return '<1m'
  const total = Math.round(minutes)
  if (total < 1) return '<1m'
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h <= 0) return `~${m}m`
  return `~${h}h ${m}m`
}

function finiteOrNull(value) {
  if (value == null || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function wholeOrFixed(value, digits) {
  if (value == null) return null
  return value % 1 === 0 ? value.toFixed(0) : value.toFixed(digits)
}

/** Display model for the XP overlay card. Missing numbers stay null. */
export function xpOverlayModel(payload) {
  const body = payload && typeof payload === 'object' ? payload : null
  const progress = body ? finiteOrNull(body.progress_pct) : null
  const barKnown = !!body && body.bar_known !== false && progress != null
  const latest = body?.latest && typeof body.latest === 'object' ? finiteOrNull(body.latest.pct) : null
  const kills = body ? finiteOrNull(body.kills_to_level) : null
  const session = body ? finiteOrNull(body.pct_per_hour) : null
  const rolling = body ? finiteOrNull(body.rolling_pct_per_hour) : null
  const aaTotal = body && body.aa_total != null && body.aa_total !== '' ? body.aa_total : null
  const aaSessionPoints = body ? finiteOrNull(body.aa_session_points) : null
  const aaPointsPerHour = body ? finiteOrNull(body.aa_per_hour) : null
  const aaGainsPerHour = body ? finiteOrNull(body.aa_gains_per_hour) : null
  const aaPctPerHour = body ? finiteOrNull(body.aa_pct_per_hour) : null
  const aaRollingPct = body ? finiteOrNull(body.aa_rolling_pct_per_hour) : null
  const aaRollingGains = body ? finiteOrNull(body.aa_rolling_gains_per_hour) : null
  const aaProgress = body ? finiteOrNull(body.aa_progress_pct) : null
  const aaBarKnown = !!body && body.aa_bar_known !== false && aaProgress != null
  const aaSessionGains = body ? finiteOrNull(body.aa_session_gains) : null
  const latestAaPct = body?.aa_latest && typeof body.aa_latest === 'object' ? finiteOrNull(body.aa_latest.pct) : null
  const latestAaPoint = body?.aa_latest_point && typeof body.aa_latest_point === 'object'
    ? finiteOrNull(body.aa_latest_point.ability_points)
    : null
  let aaLastGainText = '—'
  if (latestAaPct != null) aaLastGainText = `+${latestAaPct.toFixed(2)}%`
  else if (body?.aa_latest) aaLastGainText = 'gain'
  else if (latestAaPoint != null && latestAaPoint > 0) aaLastGainText = `+${wholeOrFixed(latestAaPoint, 1)} pt`
  let aaSessionPaceText = '—'
  if (aaPctPerHour != null) aaSessionPaceText = `${aaPctPerHour.toFixed(1)}%/hr`
  else if (aaPointsPerHour != null) aaSessionPaceText = `${aaPointsPerHour.toFixed(2)} pts/hr`
  else if (aaGainsPerHour != null) aaSessionPaceText = `${aaGainsPerHour.toFixed(1)}/hr`
  let aaRollingText = '—'
  if (aaRollingPct != null) aaRollingText = `${aaRollingPct.toFixed(1)}%/hr`
  else if (aaRollingGains != null) aaRollingText = `${aaRollingGains.toFixed(1)}/hr`
  return {
    loaded: !!body,
    level: body && body.level != null && body.level !== '' ? body.level : null,
    trio: body && body.trio ? String(body.trio) : '',
    progressPct: progress,
    progressText: progress == null ? '—' : `${progress.toFixed(1)}%`,
    barPct: barKnown ? Math.max(0, Math.min(100, progress)) : 0,
    barKnown,
    sessionText: session == null ? '—' : `${session.toFixed(1)}%/hr`,
    etaText: body ? formatLevelEta(body.hours_to_level) : '—',
    rollingText: rolling == null ? '—' : `${rolling.toFixed(1)}%/hr`,
    killsText: kills == null ? '—' : `~${Math.max(0, Math.ceil(kills - 1e-9))} kills`,
    lastGainText: latest == null ? '—' : `+${latest.toFixed(2)}%`,
    aaTotal,
    aaTotalText: aaTotal == null ? '—' : `${aaTotal} pts`,
    aaSessionPoints,
    aaSessionPointsText: aaSessionPoints == null ? '—' : `+${wholeOrFixed(aaSessionPoints, 1)}`,
    aaPointsPerHour,
    aaPointsPaceText: aaPointsPerHour == null ? '—' : `${aaPointsPerHour.toFixed(2)} pts/hr`,
    aaGainsPerHour,
    aaGainsPaceText: aaGainsPerHour == null ? '—' : `${aaGainsPerHour.toFixed(1)}/hr`,
    aaPctPerHour,
    aaPctPaceText: aaPctPerHour == null ? '—' : `${aaPctPerHour.toFixed(1)}%/hr`,
    aaRollingText,
    aaSessionPaceText,
    aaProgressPct: aaProgress,
    aaProgressText: aaProgress == null ? '—' : `${aaProgress.toFixed(1)}%`,
    aaBarKnown,
    aaBarPct: aaBarKnown ? Math.max(0, Math.min(100, aaProgress)) : 0,
    aaSessionGains,
    aaSessionGainsText: aaSessionGains == null ? '—' : String(Math.max(0, Math.round(aaSessionGains))),
    aaLastGainText,
  }
}
