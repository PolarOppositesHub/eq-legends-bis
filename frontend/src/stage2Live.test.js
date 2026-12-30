import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { LiveStatusBar } from './LiveStatusBar.jsx'
import { OverlaysAlertsHub } from './OverlaysAlertsHub.jsx'
import { OverlaysPanel } from './OverlaysPanel.jsx'
import { ParserPanel } from './ParserTab.jsx'
import { KeepAdvisorPanel } from './KeepAdvisorPanel.jsx'
import {
  formatLastEventAge,
  liveStatusPill,
} from './liveStatus.js'
import { MAIN_WINDOW_SSE_BUDGET, parserStreamPath } from './parserApi.js'

const noop = () => {}
const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const parserTab = readFileSync(new URL('./ParserTab.jsx', import.meta.url), 'utf8')
const bar = readFileSync(new URL('./LiveStatusBar.jsx', import.meta.url), 'utf8')
const hub = readFileSync(new URL('./OverlaysAlertsHub.jsx', import.meta.url), 'utf8')
const overlays = readFileSync(new URL('./OverlaysPanel.jsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')

test('live status pill covers Live, Waiting, Log=FALSE, and Paused', () => {
  assert.deepEqual(liveStatusPill({ live: false, logPath: 'eqlog_Zasariz_qeynos.txt' }), {
    tone: 'muted', label: 'Paused', id: 'paused',
  })
  assert.equal(liveStatusPill({ live: false, logPath: '', sseState: 'closed' }).label, 'Offline')
  assert.equal(liveStatusPill({
    live: true, logPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', logEnabled: true, lastEventAt: null,
  }).label, 'Live · Waiting')
  assert.equal(liveStatusPill({
    live: true, logPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', logEnabled: false, lastEventAt: Date.now(),
  }).label, 'Log=FALSE warning')
  assert.equal(liveStatusPill({
    live: true,
    logPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    logEnabled: true,
    lastEventAt: Date.now(),
  }).label, 'Live')
  assert.equal(formatLastEventAge(null), 'No events yet')
  assert.equal(formatLastEventAge(Date.now() - 4000, Date.now()), 'Last event 4s ago')
})

test('status bar renders across the shell and reuses the shared SSE stream', () => {
  const html = renderToStaticMarkup(React.createElement(LiveStatusBar, {
    logPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    onLogPath: noop,
  }))
  assert.match(html, /data-testid="live-status-bar"/)
  assert.match(html, /data-testid="live-status-pill"/)
  assert.match(html, /data-testid="live-status-toggle"/)
  assert.match(html, /data-testid="live-status-character"/)
  assert.match(html, /eqlog_Zasariz_qeynos.txt/)
  assert.match(html, /data-testid="live-status-age"/)
  assert.match(html, /Diagnose \/ Test Live Log/)
  assert.match(app, /<LiveStatusBar/)
  assert.match(app, /id: 'alerts', label: 'Overlays & Alerts'/)
  assert.match(bar, /openParserStream/)
  assert.equal(bar.includes('new EventSource'), false)
  assert.equal(MAIN_WINDOW_SSE_BUDGET, 1)
  assert.equal(parserStreamPath(), '/api/parser/stream')
})

test('overlays and alerts hub has overlay toggles, lock, reset, and alert rules', () => {
  const html = renderToStaticMarkup(React.createElement(OverlaysAlertsHub, { character: 'Zasariz' }))
  assert.match(html, /data-testid="overlays-alerts-hub"/)
  assert.match(html, /Overlays &amp; Alerts/)
  assert.match(html, /data-testid="hub-tab-overlays"/)
  assert.match(html, /data-testid="hub-tab-rules"/)
  assert.match(html, /data-testid="overlay-quick-grid"/)
  assert.match(html, /data-testid="overlay-toggle-dps"/)
  assert.match(html, /data-testid="overlay-lock-dps"/)
  assert.match(html, /data-testid="overlay-reset-bounds-dps"/)
  assert.match(html, /data-testid="overlay-toggle-keep"/)
  assert.match(html, /data-testid="overlay-appearance-panel"/)
  const panel = renderToStaticMarkup(React.createElement(OverlaysPanel, {}))
  assert.match(panel, /Reset position/)
  assert.match(panel, /Always on top/)
  assert.match(overlays, /resetOverlayBounds/)
  assert.match(hub, /AlertsPanel/)
  assert.match(css, /\.alert-rule \{[\s\S]*gap:\s*0\.55rem 0\.9rem/)
})

test('parser tab drops overlay sliders and keep advisor keeps a compact pop-out', () => {
  const html = renderToStaticMarkup(React.createElement(ParserPanel, {
    folder: 'C:\\EQ',
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    onSelectLog: noop,
    live: true,
    onToggleLive: noop,
    loadingLog: false,
    fights: [{ id: 1, start_ts: '2026-08-04T22:00:00', zone: 'Befallen', targets: ['a rat'], duration_seconds: 8, damage: 12 }],
    selectedFightId: 1,
    onSelectFight: noop,
    detail: {
      id: 1,
      duration_seconds: 8,
      targets: ['a rat'],
      sources: [{ source: 'Zasariz', kind: 'self', damage: 12, dps: 1.5, sdps: 1.5, hits: 1, crits: 0, max_hit: 12, heals: 0, pets: [] }],
    },
    detailStatus: 'ready',
    mergePets: true,
    onMergePetsChange: noop,
    onLoadLog: noop,
    onRefresh: noop,
    onSetEqFolder: noop,
    canSetFolder: true,
    onOpenCredits: noop,
    onManageOverlays: noop,
  }))
  assert.match(html, /data-testid="parser-manage-overlays"/)
  assert.equal(html.includes('Background opacity'), false)
  assert.equal(html.includes('data-testid="overlays-panel"'), false)
  assert.match(html, /parser-fights|Fight|DPS|Zasariz/)
  assert.equal(parserTab.includes('OverlaysPanel'), false)
  const keep = renderToStaticMarkup(React.createElement(KeepAdvisorPanel, { character: 'Zasariz' }))
  assert.match(keep, /Pop out overlay/)
  assert.equal(keep.includes('Background opacity'), false)
})
