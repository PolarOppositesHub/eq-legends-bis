import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ParserPanel } from './ParserTab.jsx'
import { AlertsPanel } from './AlertsTab.jsx'
import {
  characterFromInventoryFile,
  characterFromParserLog,
  resolveActiveCharacter,
} from './currenciesView.js'
import { dashboardEventRefreshes, DASHBOARD_LIVE_EVENTS } from './dashboardsView.js'
import {
  followLiveAfterSelect,
  liveFightToSelect,
  newestFightId,
} from './parserView.js'

const parserTab = readFileSync(new URL('./ParserTab.jsx', import.meta.url), 'utf8')
const dashboards = readFileSync(new URL('./dashboardsView.jsx', import.meta.url), 'utf8')
const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const overlay = readFileSync(new URL('./OverlayApp.jsx', import.meta.url), 'utf8')
const alerts = readFileSync(new URL('./AlertsTab.jsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')

const noop = () => {}

test('inventory and parser log names resolve to the same character', () => {
  assert.equal(characterFromInventoryFile('C:\\EQ\\Zasariz_qeynos-Inventory.txt'), 'Zasariz')
  assert.equal(characterFromInventoryFile('Zasariz-Inventory.txt'), 'Zasariz')
  assert.equal(characterFromInventoryFile('C:\\EQ\\Zasariz-Inventory.txt'), 'Zasariz')
  assert.equal(characterFromParserLog('C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt'), 'Zasariz')
  assert.equal(resolveActiveCharacter({
    parserLogPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    currencyCharacter: '',
    inventorySource: 'Zasariz-Inventory.txt',
  }), 'Zasariz')
  assert.equal(resolveActiveCharacter({
    parserLogPath: '',
    currencyCharacter: '',
    inventorySource: 'Zasariz-Inventory.txt',
  }), 'Zasariz')
  assert.match(app, /resolveActiveCharacter/)
  assert.equal(app.includes("eqlog_([^_]+)_"), false)
})

test('useDashboard reloads from live loot and activity events', () => {
  assert.equal(dashboardEventRefreshes('loot'), true)
  assert.equal(dashboardEventRefreshes('activity'), true)
  assert.equal(dashboardEventRefreshes('fight'), true)
  assert.equal(dashboardEventRefreshes('hello'), false)
  assert.deepEqual(DASHBOARD_LIVE_EVENTS.includes('loot'), true)
  assert.match(dashboards, /dashboardEventRefreshes/)
  assert.match(dashboards, /reload/)
  assert.equal(dashboards.includes('reload: () => setBody((current) => current)'), false)
})

test('parser live follow selects the newest fight until an older one is picked', () => {
  const fights = [
    { id: 12, start_ts: '2026-08-04T22:10:00' },
    { id: 11, start_ts: '2026-08-04T22:00:00' },
  ]
  assert.equal(newestFightId(fights), 12)
  assert.equal(liveFightToSelect({ live: true, followLive: true, fights, selectedFightId: 11 }), 12)
  assert.equal(liveFightToSelect({ live: true, followLive: false, fights, selectedFightId: 11 }), 11)
  assert.equal(liveFightToSelect({ live: false, followLive: true, fights, selectedFightId: 11 }), 11)
  assert.equal(followLiveAfterSelect(11, 12), false)
  assert.equal(followLiveAfterSelect(12, 12), true)
  const html = renderToStaticMarkup(React.createElement(ParserPanel, {
    folder: 'C:\\EQ',
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    onSelectLog: noop,
    live: true,
    followLive: false,
    onFollowLive: noop,
    onToggleLive: noop,
    loadingLog: false,
    fights,
    selectedFightId: 11,
    onSelectFight: noop,
    detail: null,
    detailStatus: 'idle',
    mergePets: true,
    onMergePetsChange: noop,
    onLoadLog: noop,
    onRefresh: noop,
    onSetEqFolder: noop,
    canSetFolder: true,
    onOpenCredits: noop,
  }))
  assert.match(html, /data-testid="parser-follow-live"/)
  assert.match(html, /Follow live/)
})

test('Load old log stops backend live tailing', () => {
  assert.match(parserTab, /await postParserLive\(\{ on: false \}\)/)
  const loadFn = parserTab.slice(parserTab.indexOf('const onLoadLog'), parserTab.indexOf('const onRetentionDays'))
  assert.match(loadFn, /postParserLive\(\{ on: false \}\)/)
  assert.match(loadFn, /postParserLoad/)
})

test('alerts labels keep a gap before cooldown and sound controls', () => {
  assert.match(alerts, /className="alert-rule"/)
  assert.match(alerts, /Cooldown seconds/)
  assert.match(css, /\.alert-rule \{[\s\S]*gap:\s*0\.55rem 0\.9rem/)
  assert.match(css, /\.alert-rule label \{[\s\S]*gap:\s*0\.4rem/)
  const html = renderToStaticMarkup(React.createElement(AlertsPanel, { character: 'Zasariz' }))
  assert.match(html, /data-testid="alert-rules"/)
  assert.match(html, /alert-rules/)
})

test('tab-local errors clear when the side menu changes tabs', () => {
  assert.match(app, /useEffect\(\(\) => \{\s*setError\(''\)\s*\}, \[tab\]\)/)
  assert.match(app, /Pick at least one class \(up to 3\)\./)
})

test('overlay windows open an alert SSE only for the alert overlay', () => {
  assert.match(overlay, /overlayNeedsAlertStream\(id\)/)
  assert.equal(overlay.includes("events: ['alert']"), true)
})
