import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ParserPanel } from './ParserTab.jsx'
import { OverlaysPanel } from './OverlaysPanel.jsx'
import { EXCLUSIVE_FULLSCREEN_WARNING, OVERLAY_GAME_NOTE } from './overlayView.js'
import { CreditsDialog, WhatsNewDialog } from './parserChrome.jsx'
import {
  LEVEL_LOADOUT_NOTE,
  PARSER_EMPTY,
  PET_LEADER_HINT,
  RAID_SCOPE_NOTE,
  WHATS_NEW_TITLE,
  formatPerSecond,
  currentClassText,
  describeLevelChange,
  formatZone,
  isRebuildBusy,
  UPGRADE_STALLED_NOTE,
  sourcesForScope,
  visibleDamage,
  visibleRate,
} from './parserView.js'

function markup(element) {
  return renderToStaticMarkup(element)
}

const noop = () => {}

function panel(extra) {
  return React.createElement(ParserPanel, {
    folder: 'C:\\Users\\Public\\Daybreak Game Company\\Installed Games\\EverQuest Legends',
    logs: [],
    logsStatus: 'ready',
    selectedPath: '',
    onSelectLog: noop,
    live: false,
    onToggleLive: noop,
    loadingLog: false,
    fights: [],
    selectedFightId: null,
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
    ...extra,
  })
}

const sampleFight = {
  id: 7,
  start_ts: '2026-08-04T22:00:01',
  zone: 'Befallen',
  instance: { scope: 'Group', number: 2, tier: 'Awakened' },
  targets: ['a Teir`Dal priest', 'a Teir`Dal priestess'],
  duration_seconds: 95,
  damage: 853,
  open: false,
  player_died: false,
}

test('empty state tells you to turn logging on and check the folder and chat filters', () => {
  const html = markup(panel())
  assert.match(html, /data-testid="parser-empty"/)
  assert.match(html, /No combat logs found/)
  assert.equal(html.includes('/log on'), true)
  assert.equal(html.includes('EQ install folder'), true)
  assert.match(html, /chat filter/i)
  assert.equal(html.includes('parser-fights'), false)
  assert.equal(html.includes(PARSER_EMPTY.logOn), true)
  assert.match(html, /EverQuest Legends/)
})

test('fight list renders time, zone, targets, duration, and total damage', () => {
  const html = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights: [sampleFight, {
      id: 8,
      start_ts: 'not-a-timestamp',
      zone: '',
      targets: [],
      duration_seconds: 12,
      damage: 0,
    }],
  }))
  assert.match(html, /data-testid="parser-fights"/)
  assert.match(html, /Aug 4, 2026 22:00:01/)
  assert.match(html, /Befallen · Group · 2 · Awakened/)
  assert.match(html, /a Teir`Dal priest, a Teir`Dal priestess/)
  assert.match(html, />1:35</)
  assert.match(html, />853</)
  assert.match(html, />unknown</)
  assert.equal(formatZone({ zone: '' }), 'unknown')
  assert.equal(html.includes('data-testid="parser-empty"'), false)
})

test('merge-pets toggle nests pets when on and lists them separately when off', () => {
  const merged = {
    id: 7,
    duration_seconds: 30,
    totals: { damage: 140, dps: 4.6 },
    sources: [
      {
        source: 'Zasariz',
        kind: 'self',
        damage: 100,
        dps: 10,
        sdps: 3.3,
        pets: [{ source: 'a warder', kind: 'pet', damage: 20, dps: 2, sdps: 0.7 }],
      },
      {
        source: 'Amop',
        kind: 'group',
        damage: 40,
        dps: 4,
        sdps: 1.3,
        pets: [],
      },
    ],
  }
  const split = {
    id: 7,
    duration_seconds: 30,
    totals: { damage: 140, dps: 4.6 },
    sources: [
      { source: 'Zasariz', kind: 'self', damage: 80, dps: 8, sdps: 2.7, pets: [] },
      { source: 'a warder', kind: 'pet', damage: 20, dps: 2, sdps: 0.7, pets: [] },
      { source: 'Amop', kind: 'group', damage: 40, dps: 4, sdps: 1.3, pets: [] },
    ],
  }
  const base = {
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights: [sampleFight],
    selectedFightId: 7,
    detailStatus: 'ready',
  }
  const onHtml = markup(panel({ ...base, mergePets: true, detail: merged }))
  const offHtml = markup(panel({ ...base, mergePets: false, detail: split }))

  assert.match(onHtml, /data-testid="parser-merge-pets"/)
  assert.match(onHtml, /Merge pets/)
  assert.match(onHtml.split('data-testid="parser-merge-pets"')[1], /<input[^>]*checked=""[^>]*>/)
  assert.match(onHtml, /data-source="a warder" data-nested="1"/)
  assert.match(onHtml, /data-source="Zasariz" data-nested="0"/)
  assert.match(onHtml, /data-source="Amop" data-nested="0"/)
  assert.match(onHtml, /↳ a warder/)

  assert.equal(/checked=""/.test(offHtml.split('data-testid="parser-merge-pets"')[1].split('</label>')[0]), false)
  assert.match(offHtml, /data-source="a warder" data-nested="0"/)
  assert.equal(offHtml.includes('data-nested="1"'), false)
  assert.match(offHtml, />Pet</)
  assert.match(offHtml, />You</)
  assert.match(offHtml, />Group</)
})

test('fight history shows retention, defaulting to keep everything, and a per-character clear', () => {
  const html = markup(panel({
    logs: [{
      path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
      name: 'eqlog_Zasariz_qeynos.txt',
      character: 'Zasariz',
      server: 'qeynos',
    }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    character: 'Zasariz',
    retentionDays: 0,
  }))
  assert.match(html, /data-testid="parser-history"/)
  assert.match(html, /data-testid="parser-retention"/)
  assert.match(html, /value="0"/)
  assert.match(html, /0 keeps every saved fight/)
  assert.match(html, /Clearing fights keeps pet assignments, dismissals, and the group allowlist/)
  assert.match(html, /data-testid="parser-clear-history"/)
  assert.match(html, /Clear this character/)
  assert.equal(/data-testid="parser-clear-history"[^>]*disabled/.test(html), false)
  const idle = markup(panel())
  assert.match(idle, /data-testid="parser-clear-history"[^>]*disabled/)
})

test('an in-progress parser upgrade shows a short updating state', () => {
  const html = markup(panel({ upgrading: true }))
  assert.match(html, /data-testid="parser-upgrade"/)
  assert.equal(html.includes('Updating parser data…'), true)
  const idle = markup(panel())
  assert.equal(idle.includes('data-testid="parser-upgrade"'), false)
})

test('load progress bar shows line count and percent', () => {
  const html = markup(panel({
    logs: [{
      path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
      name: 'eqlog_Zasariz_qeynos.txt',
      character: 'Zasariz',
      server: 'qeynos',
    }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    loadingLog: true,
    progress: { active: true, done: false, pct: 40, lines: 50000 },
  }))
  assert.match(html, /data-testid="parser-progress"/)
  assert.match(html, /aria-valuenow="40"/)
  assert.match(html, /50,000 lines/)
  assert.match(html, /40%/)
})

test('a level drop is kept and is not an error', () => {
  const drop = describeLevelChange(50, 29)
  assert.equal(drop.error, false)
  assert.equal(/\berror\b/i.test(drop.text), false)
  assert.match(drop.text, /50/)
  assert.match(drop.text, /29/)
  const html = markup(panel())
  assert.match(html, /data-testid="parser-level-note"/)
  assert.equal(html.includes(LEVEL_LOADOUT_NOTE), true)
  assert.equal(/\berror\b/i.test(LEVEL_LOADOUT_NOTE), false)
  const note = html.slice(html.indexOf('parser-level-note'))
  assert.equal(note.includes('warn-box'), false)
})

test('scope filter, pet prompt, and group allowlist render on the Parser tab', () => {
  const html = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights: [sampleFight],
    selectedFightId: 7,
    detailStatus: 'ready',
    scope: 'group',
    character: 'Zasariz',
    candidates: [{ pet: 'Jaber', evidence: 'nominate', status: 'open' }],
    groupMembers: [{ name: 'Amop', via: 'log' }],
    allowlist: ['Cara'],
    loadouts: [
      { name: 'Zasariz', classes: 'PAL/DRU/WIZ', level: 36 },
      { name: 'Zasariz', classes: 'WAR/SHD/PAL', level: 12 },
    ],
    detail: {
      id: 7,
      duration_seconds: 30,
      totals: { damage: 100, dps: 3.3 },
      sources: [
        { source: 'Zasariz', kind: 'self', damage: 80, dps: 8, sdps: 2.7, pets: [] },
        { source: 'Amop', kind: 'group', damage: 20, dps: 2, sdps: 0.7, pets: [] },
      ],
    },
  }))
  assert.match(html, /data-testid="parser-scope"/)
  assert.match(html, /data-testid="parser-scope-self"/)
  assert.match(html, /data-testid="parser-scope-group"/)
  assert.match(html, /data-testid="parser-scope-pets"/)
  assert.match(html, /data-testid="parser-scope-raid"/)
  assert.match(html, /data-testid="parser-scope-all"/)
  assert.match(html, /data-testid="parser-scope-group"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="parser-scope-group"/)
  assert.match(html, /data-testid="parser-pet-prompt"/)
  assert.match(html, /Jaber — your pet\?/)
  assert.match(html, /Set as pet of…/)
  assert.match(html, /Unassign/)
  assert.match(html, /data-testid="parser-group"/)
  assert.match(html, /From the log: Amop/)
  assert.match(html, /data-testid="parser-allow-list"/)
  assert.match(html, />Cara</)
  assert.match(html, /PAL\/DRU\/WIZ · 36/)
  assert.match(html, /WAR\/SHD\/PAL · 12/)
  assert.equal(html.includes(PET_LEADER_HINT), true)
  assert.equal(html.includes(RAID_SCOPE_NOTE), false)
  assert.match(html, /Total damage 100/)
  assert.match(html, /3\.3 DPS/)

  const raid = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights: [sampleFight],
    scope: 'raid',
  }))
  assert.match(raid, /data-testid="parser-raid-note"/)
  assert.equal(raid.includes(RAID_SCOPE_NOTE), true)
})

test('pets scope with merge pets totals the pet rows on screen', () => {
  const detail = {
    id: 7,
    duration_seconds: 30,
    totals: { damage: 140, dps: 4.6 },
    sources: [
      {
        source: 'Zasariz',
        kind: 'self',
        damage: 100,
        dps: 10,
        sdps: 3.3,
        pets: [{ source: 'a warder', kind: 'pet', owner: 'Zasariz', damage: 20, dps: 2, sdps: 0.7 }],
      },
      {
        source: 'Amop',
        kind: 'group',
        damage: 40,
        dps: 4,
        sdps: 1.3,
        pets: [],
      },
    ],
  }
  const html = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights: [sampleFight],
    selectedFightId: 7,
    detailStatus: 'ready',
    scope: 'pets',
    mergePets: true,
    detail,
  }))
  assert.match(html, /data-testid="parser-scope-pets"/)
  assert.match(html, /data-source="a warder" data-nested="1"/)
  assert.equal(html.includes('data-source="Zasariz"'), false)
  assert.match(html, /Total damage 20/)
  assert.equal(visibleDamage(sourcesForScope(detail, 'pets')), 20)
  assert.equal(visibleDamage(sourcesForScope(detail, 'group')), 140)
  assert.equal(visibleRate(sourcesForScope(detail, 'pets'), 30), 20 / 30)
})

test("what's new dialog shows the 1.1.26 notes", () => {
  const html = markup(React.createElement(WhatsNewDialog, { onClose: noop }))
  assert.match(html, /data-testid="whats-new-dialog"/)
  assert.equal(WHATS_NEW_TITLE, "What's new in 1.1.26")
  assert.match(html, /<h2>What&#x27;s new in 1\.1\.26<\/h2>/)
  assert.match(html, /newest live loot first/)
  assert.match(html, /Keep Advisor/)
  assert.match(html, /overlay windows that are already open/)
  assert.equal(/<h2>What&#x27;s new in 1\.1\.25<\/h2>/.test(html), false)
  assert.equal(html.includes('Nektropos Castle'), false)
})

test('App re-sends character and loadout to overlay windows that are already open', () => {
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
  const overlays = readFileSync(new URL('./OverlaysPanel.jsx', import.meta.url), 'utf8')
  assert.match(app, /overlayRetargetRequests/)
  assert.match(app, /overlayTargetKey\(wishCharacter, loadout\)/)
  assert.match(app, /desk\.openOverlay\(payload\)/)
  assert.match(app, /wishCharacter, classes, characterLevel/)
  assert.equal(overlays.includes('syncedTarget'), false)
  assert.equal(overlays.includes('overlayRetargetRequests'), false)
  assert.match(overlays, /character: character \|\| ''/)
})

test('overlays panel shows the borderless note and an exclusive-fullscreen warning', () => {
  const html = markup(React.createElement(OverlaysPanel, {
    fullscreenWarning: EXCLUSIVE_FULLSCREEN_WARNING,
  }))
  assert.match(html, new RegExp(OVERLAY_GAME_NOTE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.match(html, /data-testid="overlay-fullscreen-warning"/)
  assert.match(html, /Fullscreen=0/)
  assert.match(html, /Alt\+Enter/)
  const quiet = markup(React.createElement(OverlaysPanel, {}))
  assert.equal(quiet.includes('data-testid="overlay-fullscreen-warning"'), false)
  assert.match(quiet, /borderless\/windowed fullscreen/)
})

test('parser DPS and HPS show one decimal while the raw rate stays sortable', () => {
  assert.equal(formatPerSecond(212.3453433), '212.3')
  const html = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    character: 'Zasariz',
    fights: [{
      id: 3,
      start_ts: '2026-08-04T22:00:01',
      zone: 'Befallen',
      targets: ['a rat'],
      duration_seconds: 10,
      damage: 2123,
      your_dps: 212.3453433,
    }],
    selectedFightId: 3,
    detailStatus: 'ready',
    detail: {
      id: 3,
      duration_seconds: 10,
      targets: ['a rat'],
      zone: 'Befallen',
      sources: [
        { source: 'Zasariz', kind: 'self', damage: 2000, dps: 212.3453433, sdps: 200, hits: 4, crits: 1, max_hit: 80, heals: 100, pets: [] },
        { source: 'a warder', kind: 'pet', owner: 'Zasariz', damage: 123, dps: 12.06, sdps: 12.3, hits: 1, crits: 0, max_hit: 123, pets: [], nested: true },
      ],
      healing: { rows: [{ source: 'Zasariz', target: 'Zasariz', spell: 'Valor', actual: 100, full: 100, overheal: 0, hits: 1, crits: 0 }] },
    },
  }))
  assert.equal(html.includes('data-testid="overlays-panel"'), false)
  assert.match(html, /data-testid="parser-manage-overlays"/)
  assert.match(html, /Manage Overlays/)
  assert.match(html, />212\.3</)
  assert.equal(html.includes('212.3453433'), false)
  const ordered = [212.31, 212.3453433].sort((a, b) => b - a)
  assert.equal(ordered[0], 212.3453433)
  assert.equal(formatPerSecond(ordered[0]), formatPerSecond(ordered[1]))
})

test('the log character class cell uses the current trio only', () => {
  const html = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights: [sampleFight],
    selectedFightId: 7,
    detailStatus: 'ready',
    character: 'Zasariz',
    loadouts: [
      { name: 'Zasariz', classes: 'PAL/DRU/WIZ', level: 36 },
      { name: 'Zasariz', classes: 'WAR/SHD/PAL', level: 12 },
    ],
    current: { classes: 'PAL/DRU/WIZ', level: 36, source: 'who', ts: '2026-09-02T12:00:00', note: 'A newer /who replaced the class override.' },
    history: [{ classes: 'WAR/SHD/PAL', level: 12, ts: '2026-08-01T12:00:00' }],
    detail: {
      id: 7,
      duration_seconds: 30,
      totals: { damage: 80, dps: 2.6 },
      sources: [{ source: 'Zasariz', kind: 'self', damage: 80, dps: 8, sdps: 2.7, pets: [] }],
    },
  }))
  assert.match(html, /PAL\/DRU\/WIZ · 36/)
  assert.match(html, /WAR\/SHD\/PAL · 12/)
  assert.equal(html.includes('PAL/DRU/WIZ 36 · WAR/SHD/PAL 12'), false)
  assert.match(html, /A newer \/who replaced the class override\./)
  assert.equal(currentClassText({ classes: 'PAL/DRU/WIZ', level: 36 }), 'PAL/DRU/WIZ 36')
})

test('group panel collapses with a down or right chevron', () => {
  const logs = [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }]
  const open = markup(panel({
    logs,
    logsStatus: 'ready',
    allowlist: ['Amop'],
    groupCollapsed: false,
  }))
  assert.match(open, /data-testid="parser-group-toggle"/)
  assert.match(open, /aria-expanded="true"/)
  assert.match(open, /▼/)
  assert.match(open, /data-testid="parser-allow-list"/)
  const closed = markup(panel({
    logs,
    logsStatus: 'ready',
    allowlist: ['Amop'],
    groupCollapsed: true,
  }))
  assert.match(closed, /aria-expanded="false"/)
  assert.match(closed, /▶/)
  assert.equal(closed.includes('parser-allow-list'), false)
  assert.equal(closed.includes('Allowlist is empty'), false)
})

test('scope filter keeps a candidate out of group and raid players who hit the same NPC', () => {
  const detail = {
    sources: [
      { source: 'Zasariz', kind: 'self', damage: 10, pets: [] },
      { source: 'Amop', kind: 'group', damage: 4, pets: [] },
      { source: 'Jenann', kind: 'pet', owner: 'Zasariz', damage: 3, pets: [] },
      { source: 'Jaber', kind: 'candidate', damage: 40, pets: [] },
      { source: 'Brinn', kind: 'other', damage: 8, pets: [] },
      { source: 'a rat', kind: 'npc', damage: 6, pets: [] },
    ],
  }
  const names = (scope) => sourcesForScope(detail, scope, ['Cara']).map((row) => row.source)
  assert.deepEqual(names('self'), ['Zasariz'])
  assert.deepEqual(names('group'), ['Zasariz', 'Amop', 'Jenann'])
  assert.deepEqual(names('pets'), ['Jenann'])
  assert.deepEqual(names('raid'), ['Zasariz', 'Amop', 'Jenann', 'Brinn'])
  assert.deepEqual(names('all'), ['Zasariz', 'Amop', 'Jenann', 'Jaber', 'Brinn', 'a rat'])
  assert.equal(names('group').includes('Jaber'), false)
  assert.equal(visibleRate(sourcesForScope(detail, 'group', ['Cara']), 2), 8.5)
  assert.equal(visibleRate(sourcesForScope(detail, 'all', ['Cara']), 2), 35.5)
})

test('parser depth shows one page of fights, detail tabs, and copy actions', () => {
  const fights = Array.from({ length: 80 }, (_, i) => ({
    id: i + 1,
    start_ts: '2026-08-04T22:00:01',
    zone: 'Befallen',
    targets: ['a rat'],
    duration_seconds: 12,
    damage: 10,
    your_dps: 2,
  }))
  const html = markup(panel({
    logs: [{ path: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt', name: 'eqlog_Zasariz_qeynos.txt', character: 'Zasariz', server: 'qeynos' }],
    logsStatus: 'ready',
    selectedPath: 'C:\\EQ\\Logs\\eqlog_Zasariz_qeynos.txt',
    fights,
    selectedFightId: 1,
    detailStatus: 'ready',
    character: 'Zasariz',
    detail: {
      id: 1,
      duration_seconds: 12,
      targets: ['a rat'],
      zone: 'Befallen',
      sources: [{
        source: 'Zasariz',
        kind: 'self',
        damage: 10,
        dps: 2,
        sdps: 1,
        hits: 2,
        crits: 1,
        max_hit: 8,
        pets: [],
        abilities: [
          { source: 'Zasariz', category: 'melee', ability: 'slash', damage: 10, hits: 2, crits: 1, misses: 0, max_hit: 8 },
        ],
      }],
      healing: { rows: [] },
      multi_attack: { estimate: true, note: 'Estimate from swings that share a timestamp second.', sources: [] },
      procs: { count: 0, per_minute: 0, items: [] },
    },
  }))
  assert.equal((html.match(/data-fight-id=/g) || []).length, 40)
  assert.match(html, /of 80/)
  assert.match(html, /data-testid="parser-merge-fights"/)
  assert.match(html, /data-testid="parser-set-mark"/)
  assert.match(html, /data-testid="parser-tab-healing"/)
  assert.match(html, /data-testid="parser-tab-timeline"/)
  assert.match(html, /data-testid="parser-tab-loot"/)
  assert.match(html, /data-testid="parser-copy-text"/)
  assert.match(html, /data-testid="parser-expand"/)
  assert.match(html, /data-source="Zasariz"/)
  assert.equal(html.includes('data-testid="parser-abilities"'), false)
})

test('credits name eqlwiki CC BY-SA and eqlegendstools.com', () => {
  const html = markup(React.createElement(CreditsDialog, { onClose: noop }))
  assert.match(html, /data-testid="credits-dialog"/)
  assert.match(html, /eqlwiki\.com/)
  assert.match(html, /CC BY-SA 4\.0/)
  assert.match(html, /eqlegendstools\.com/)
  assert.match(html, /creativecommons\.org\/licenses\/by-sa\/4\.0/)
})


test('a 503 from a parser read during a rebuild is treated as busy, not an error', () => {
  const busy = Object.assign(new Error('Parser data is being rebuilt.'), { status: 503 })
  assert.equal(isRebuildBusy(busy), true)
  assert.equal(isRebuildBusy(Object.assign(new Error('nope'), { status: 500 })), false)
  assert.equal(isRebuildBusy(null), false)
})

test('a stalled rebuild tells the user what to do instead of spinning forever', () => {
  const html = markup(panel({ upgrading: true, upgradeStalled: true }))
  assert.match(html, /data-testid="parser-upgrade-stalled"/)
  assert.ok(html.includes('parser-stall.log'))
  assert.ok(UPGRADE_STALLED_NOTE.includes('Restart the app'))
  const healthy = markup(panel({ upgrading: true, upgradeStalled: false }))
  assert.doesNotMatch(healthy, /parser-upgrade-stalled/)
})
