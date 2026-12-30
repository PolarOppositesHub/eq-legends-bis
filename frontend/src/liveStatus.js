/** Live connection pill, last-event age, and diagnose helpers. Log files only. */

export const LIVE_EVENT_TYPES = [
  'fight', 'live', 'reset', 'roster', 'message', 'alert', 'toast', 'loot', 'activity', 'live_test',
]

export function logFileName(path) {
  const base = String(path || '').split(/[/\\]/).pop() || ''
  return base
}

export function characterServerFromLog(path) {
  const name = logFileName(path)
  const match = /^eqlog_([^_]+)_(.+)\.txt$/i.exec(name)
  if (!match) return { character: '', server: '' }
  return { character: match[1], server: match[2] }
}

export function formatLastEventAge(lastEventAt, now = Date.now()) {
  if (lastEventAt == null || lastEventAt === '') return 'No events yet'
  const ts = typeof lastEventAt === 'number' ? lastEventAt : Date.parse(lastEventAt)
  if (!Number.isFinite(ts)) return 'No events yet'
  const ageMs = Math.max(0, now - (ts < 1e12 ? ts * 1000 : ts))
  const seconds = Math.floor(ageMs / 1000)
  if (seconds < 1) return 'Last event just now'
  if (seconds < 60) return `Last event ${seconds}s ago`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `Last event ${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  return `Last event ${hours}h ago`
}

export function liveStatusPill({
  live = false,
  logPath = '',
  logEnabled = null,
  lastEventAt = null,
  liveLines = 0,
  sseState = 'closed',
} = {}) {
  if (sseState === 'closed' && !live) {
    return { tone: 'muted', label: logPath ? 'Paused' : 'Offline', id: 'paused' }
  }
  if (!live) {
    return { tone: 'muted', label: 'Paused', id: 'paused' }
  }
  const recent = lastEventAt != null || Number(liveLines) > 0
  if (logEnabled === false) {
    return { tone: 'amber', label: 'Log=FALSE warning', id: 'log-false' }
  }
  if (!logPath || !recent) {
    return { tone: 'amber', label: 'Live · Waiting', id: 'waiting' }
  }
  return { tone: 'green', label: 'Live', id: 'live' }
}

export function liveEventTouchesAge(type) {
  return LIVE_EVENT_TYPES.includes(String(type || ''))
}
