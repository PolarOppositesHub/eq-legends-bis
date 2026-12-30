import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HomeOverview, ConTargetCard, overlayCardText } from './dashboardsView.jsx'
import {
  conAggroClass,
  conLine,
  considerFaction,
  HOME_JUMPS,
} from './dashboardsView.js'
import OverlayApp from './OverlayApp.jsx'
import { sanitizeWorkspace } from './workspaceSession.js'
import { catalogFromMeta } from './workspaceSession.js'
import {
  LEAF_TABS,
  WORKSPACES,
  resolveTab,
  workspaceForTab,
} from './workspaces.js'
import { SHORTCUTS } from './shortcuts.js'

const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const overlay = readFileSync(new URL('./OverlayApp.jsx', import.meta.url), 'utf8')
const parserTab = readFileSync(new URL('./ParserTab.jsx', import.meta.url), 'utf8')
const workspaceSrc = readFileSync(new URL('./workspaces.js', import.meta.url), 'utf8')

const catalog = catalogFromMeta({
  classes: ['Warrior', 'Cleric', 'Wizard'],
  races: { races: [{ name: 'Human' }] },
  slots: ['HEAD'],
  priority_stats: [{ key: 'INT' }],
  modes: [{ id: 'priority' }],
  character_levels: [50],
})

test('five workspaces cover every previous leaf page', () => {
  assert.equal(WORKSPACES.length, 5)
  assert.deepEqual(WORKSPACES.map((row) => row.label), [
    'Live Play',
    'Overlays & Alerts',
    'Build & BiS',
    'Character',
    'World & Reference',
  ])
  const leafIds = LEAF_TABS.map((row) => row.id).sort()
  const grouped = WORKSPACES.flatMap((workspace) => workspace.tabs.map((row) => row.id))
  assert.deepEqual([...new Set(grouped)].sort(), leafIds)
  assert.equal(workspaceForTab('overview').id, 'live')
  assert.equal(workspaceForTab('parser').id, 'live')
  assert.equal(workspaceForTab('keep').id, 'live')
  assert.equal(workspaceForTab('alerts').id, 'overlays')
  assert.equal(workspaceForTab('bis').id, 'build')
  assert.equal(workspaceForTab('wishlist').id, 'build')
  assert.equal(workspaceForTab('currencies').id, 'character')
  assert.equal(workspaceForTab('companion').id, 'character')
  assert.equal(workspaceForTab('search').id, 'world')
  assert.equal(workspaceForTab('raids').id, 'world')
  assert.match(app, /data-testid="workspace-nav"/)
  assert.match(app, /data-testid="workspace-subtabs"/)
  assert.match(app, /WORKSPACES/)
  assert.match(workspaceSrc, /Live Play/)
  assert.match(workspaceSrc, /Build & BiS/)
  assert.match(workspaceSrc, /World & Reference/)
})

test('overview jumps, parser overlays, shortcuts, and saved tabs stay reachable', () => {
  for (const jump of HOME_JUMPS) {
    assert.equal(LEAF_TABS.some((row) => row.id === jump.id), true)
    assert.equal(resolveTab(jump.id), jump.id)
  }
  assert.match(app, /onManageOverlays=\{\(\) => openTab\('alerts', 'overlays'\)\}/)
  assert.match(parserTab, /Manage Overlays/)
  for (const row of SHORTCUTS) {
    assert.equal(resolveTab(row.tab), row.tab)
  }
  for (const tab of ['overview', 'parser', 'loot', 'alerts', 'bis', 'search', 'keep', 'raids']) {
    const restored = sanitizeWorkspace({ v: 1, tab }, catalog)
    assert.equal(restored.state.tab, tab)
  }
  assert.equal(sanitizeWorkspace({ v: 1, tab: 'bags' }, catalog).state.tab, 'character')
  assert.equal(sanitizeWorkspace({ v: 1, tab: 'overlays' }, catalog).state.tab, 'alerts')
  assert.equal(resolveTab('alert-rules'), 'alerts')
})

test('con faction maps all nine standings and colors hostile red or peaceful white', () => {
  const hostile = {
    mob: 'a gnoll',
    regard: 'scowls at you, ready to attack',
    con: 'looks risky',
    level: 12,
  }
  const peaceful = {
    mob: 'a merchant',
    regard: 'judges you amiably',
    con: 'looks like a safe win',
    level: 20,
    faction: 'Amiably',
    faction_label: 'Amiably',
    will_attack: false,
  }
  assert.equal(considerFaction(hostile).will_attack, true)
  assert.equal(considerFaction(hostile).faction, 'Scowls')
  assert.equal(conAggroClass(hostile), 'con-hostile')
  assert.match(conLine(hostile), /Will attack/)
  assert.equal(considerFaction(peaceful).will_attack, false)
  assert.equal(conAggroClass(peaceful), 'con-peaceful')
  assert.match(conLine(peaceful), /Won't attack/)
  assert.equal(considerFaction({ regard: 'looks your way' }).will_attack, null)
  assert.equal(conAggroClass({ regard: 'looks your way' }), 'con-neutral')

  const red = renderToStaticMarkup(React.createElement(ConTargetCard, { consider: hostile }))
  assert.match(red, /data-testid="con-target-card"/)
  assert.match(red, /data-aggro="hostile"/)
  assert.match(red, /con-hostile/)
  assert.match(red, /Scowls \(Ready to attack\) · Will attack/)
  const white = renderToStaticMarkup(React.createElement(ConTargetCard, { consider: peaceful }))
  assert.match(white, /data-aggro="peaceful"/)
  assert.match(white, /con-peaceful/)
  assert.match(white, /Amiably · Won(?:'|&#x27;)t attack/)

  const home = renderToStaticMarkup(React.createElement(HomeOverview, {
    character: 'Zasariz',
    body: {
      current_mob: { status: 'no fight yet' },
      dps: {},
      leveling: {},
      recent_loots: [],
      recent_kills: [],
      zones: [],
      consider: hostile,
    },
  }))
  assert.match(home, /data-testid="con-target-card"/)
  assert.match(home, /Will attack/)
  assert.match(overlayCardText({ kind: 'con', consider: peaceful }), /Won't attack/)
  assert.match(home, /Won(?:'|&#x27;)t attack|Will attack/)
  assert.match(overlay, /ConTargetCard/)
  assert.match(overlay, /con-hostile|conAggroClass/)
})

test('overlay app markup can render without a desktop bridge', () => {
  const html = renderToStaticMarkup(React.createElement(OverlayApp))
  assert.match(html, /overlay-shell/)
})
