import { useEffect, useMemo, useState } from 'react'
import {
  getParserLiveDiagnose,
  getParserLiveStatus,
  getParserLogs,
  openParserStream,
  parserStreamReadyState,
  postParserLive,
  postParserLiveTest,
  postParserLiveVerify,
} from './parserApi.js'
import {
  characterServerFromLog,
  formatLastEventAge,
  liveEventTouchesAge,
  liveStatusPill,
  logFileName,
} from './liveStatus.js'

function desktop() {
  if (typeof window === 'undefined') return null
  return window.eqDesktop || null
}

export function LiveStatusBar({
  logPath = '',
  onLogPath,
  onOpenParser,
}) {
  const [live, setLive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState(null)
  const [logs, setLogs] = useState([])
  const [lastEventAt, setLastEventAt] = useState(null)
  const [now, setNow] = useState(() => Date.now())
  const [sseState, setSseState] = useState('connecting')
  const [diagnoseOpen, setDiagnoseOpen] = useState(false)
  const [diagnose, setDiagnose] = useState(null)
  const [notice, setNotice] = useState('')
  const [testNote, setTestNote] = useState('')

  const refresh = () => {
    getParserLiveStatus(logPath).then((body) => {
      setStatus(body)
      setLive(!!body?.live)
      if (body?.last_event_at) setLastEventAt(Number(body.last_event_at) * (Number(body.last_event_at) < 1e12 ? 1000 : 1))
    }).catch(() => {})
    getParserLogs().then((body) => {
      const nextLogs = Array.isArray(body?.logs) ? body.logs : []
      setLogs(nextLogs)
      if (!logPath && nextLogs[0]?.path && typeof onLogPath === 'function') {
        onLogPath(nextLogs[0].path)
      }
    }).catch(() => {})
    setSseState(parserStreamReadyState())
  }

  useEffect(() => {
    refresh()
    const timer = setInterval(() => setNow(Date.now()), 1000)
    const stream = openParserStream({
      onOpen: () => setSseState('open'),
      onError: () => setSseState(parserStreamReadyState()),
      hello: () => setSseState('open'),
      live: (data) => {
        if (data && typeof data.on === 'boolean') setLive(data.on)
        refresh()
      },
      live_test: (data) => {
        setLastEventAt(Date.now())
        if (data?.nonce) setTestNote(`Test event ${data.nonce} reached the shared stream.`)
      },
      onEvent: (_data, ev) => {
        const type = ev?.type || ''
        if (liveEventTouchesAge(type) && type !== 'live') setLastEventAt(Date.now())
      },
      fight: () => setLastEventAt(Date.now()),
      loot: () => setLastEventAt(Date.now()),
      activity: () => setLastEventAt(Date.now()),
      alert: () => setLastEventAt(Date.now()),
      toast: () => setLastEventAt(Date.now()),
      message: () => setLastEventAt(Date.now()),
    })
    return () => {
      clearInterval(timer)
      stream.close()
    }
  }, [logPath])

  const parsed = characterServerFromLog(status?.live_path || logPath)
  const character = status?.character || parsed.character
  const server = status?.server || parsed.server
  const fileName = status?.log_name || logFileName(logPath)
  const fullPath = status?.live_path || logPath
  const logEnabled = status?.log_flag?.enabled
  const pill = liveStatusPill({
    live,
    logPath: fullPath,
    logEnabled,
    lastEventAt,
    liveLines: status?.live_lines,
    sseState,
  })
  const ageText = formatLastEventAge(lastEventAt, now)
  const selected = useMemo(
    () => logs.find((row) => row.path === logPath) || logs[0] || null,
    [logs, logPath],
  )

  const toggleLive = async () => {
    setBusy(true)
    setNotice('')
    try {
      if (live) {
        await postParserLive({ on: false })
        setLive(false)
      } else {
        const path = logPath || selected?.path
        if (!path) {
          setNotice('Choose a character log first.')
          return
        }
        await postParserLive({ path, on: true, from_end: true })
        setLive(true)
        if (typeof onLogPath === 'function') onLogPath(path)
      }
      refresh()
    } catch (err) {
      setNotice(String(err?.message || err))
    } finally {
      setBusy(false)
    }
  }

  const browseLog = async () => {
    const desk = desktop()
    if (desk?.pickEqLogFile) {
      const picked = await desk.pickEqLogFile()
      if (picked?.path && typeof onLogPath === 'function') onLogPath(picked.path)
      return
    }
    if (typeof onOpenParser === 'function') onOpenParser()
  }

  const runDiagnose = async () => {
    setDiagnoseOpen(true)
    setTestNote('')
    try {
      const body = await getParserLiveDiagnose(logPath || status?.live_path || '')
      setDiagnose(body)
      setSseState(parserStreamReadyState())
    } catch (err) {
      setNotice(String(err?.message || err))
    }
  }

  const sendTest = async () => {
    const nonce = `ui-${Date.now()}`
    setTestNote('Sending isolated test event…')
    try {
      await postParserLiveTest(nonce)
    } catch (err) {
      setTestNote(String(err?.message || err))
    }
  }

  const verifyTail = async () => {
    try {
      const body = await postParserLiveVerify()
      setTestNote(body?.ok
        ? `Tail is reading ${body.path || 'the log'} (${body.size ?? 0} bytes).`
        : 'Tail is not reading a readable log yet.')
    } catch (err) {
      setTestNote(String(err?.message || err))
    }
  }

  return (
    <div className="live-status-bar" data-testid="live-status-bar">
      <span
        className={`live-status-pill live-status-${pill.tone}`}
        data-testid="live-status-pill"
        data-tone={pill.tone}
        data-state={pill.id}
      >
        {pill.label}
      </span>
      <button
        type="button"
        className={live ? 'parser-live on' : 'parser-live'}
        data-testid="live-status-toggle"
        aria-pressed={!!live}
        disabled={busy}
        onClick={toggleLive}
      >
        {live ? 'Live on' : 'Live off'}
      </button>
      <span className="live-status-badge" data-testid="live-status-character">
        {character ? `${character}${server ? ` · ${server}` : ''}` : 'No character yet'}
      </span>
      <span
        className="live-status-file"
        data-testid="live-status-file"
        title={fullPath || 'No log selected'}
      >
        {fileName || 'No log selected'}
      </span>
      {logs.length ? (
        <select
          aria-label="Watched log file"
          data-testid="live-status-log-select"
          value={logPath || selected?.path || ''}
          onChange={(event) => {
            const next = event.target.value
            if (typeof onLogPath === 'function') onLogPath(next)
            if (live && next) {
              postParserLive({ path: next, on: true, from_end: true }).catch((err) => {
                setNotice(String(err?.message || err))
              })
            }
          }}
        >
          {logs.map((row) => (
            <option key={row.path} value={row.path}>{row.name}</option>
          ))}
        </select>
      ) : null}
      <button type="button" data-testid="live-status-browse" onClick={browseLog}>
        Change log
      </button>
      <span className="live-status-age" data-testid="live-status-age">{ageText}</span>
      <button type="button" data-testid="live-status-diagnose" onClick={runDiagnose}>
        Diagnose / Test Live Log
      </button>
      {notice ? <span className="warn-box" role="alert">{notice}</span> : null}
      {diagnoseOpen ? (
        <div className="live-diagnose" data-testid="live-diagnose" role="dialog" aria-label="Diagnose live log">
          <div className="live-diagnose-head">
            <strong>Live log check</strong>
            <button type="button" onClick={() => setDiagnoseOpen(false)}>Close</button>
          </div>
          <ul>
            {(diagnose?.checks || []).map((check) => (
              <li key={check.id} data-testid={`live-check-${check.id}`} data-ok={check.ok ? '1' : '0'}>
                <strong>{check.ok ? 'OK' : 'Check'}</strong>
                {' '}
                {check.label}: {check.detail}
                {check.reminder ? <span className="note"> {check.reminder}</span> : null}
              </li>
            ))}
          </ul>
          <p className="muted" data-testid="live-sse-state">
            Shared stream: {sseState}
            {diagnose?.file?.size != null ? ` · ${diagnose.file.size} bytes` : ''}
            {diagnose?.file?.mtime ? ` · modified ${new Date(diagnose.file.mtime * 1000).toLocaleString()}` : ''}
          </p>
          <div className="live-diagnose-actions">
            <button type="button" data-testid="live-send-test" onClick={sendTest}>Send Test Event</button>
            <button type="button" data-testid="live-verify-tail" onClick={verifyTail}>Verify Tail</button>
          </div>
          {testNote ? <p data-testid="live-test-note">{testNote}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
