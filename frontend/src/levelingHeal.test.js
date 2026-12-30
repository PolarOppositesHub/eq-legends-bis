import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HomeOverview, LevelingPanel, overlayCardText } from './dashboardsView.jsx'
import { formatPctPerHour } from './dashboardsView.js'
import { meterRows } from './overlayView.js'
import { HealingPanel } from './parserDepth.jsx'

test('leveling pace is shown as percent per hour', () => {
  assert.equal(formatPctPerHour(23.3), '23.3%/hr')
  assert.equal(formatPctPerHour(null), 'unknown')
})

test('leveling tab shows session pace, checkpoint, and trio source', () => {
  const html = renderToStaticMarkup(React.createElement(LevelingPanel, {
    payload: {
      pct_per_hour: 23.3,
      rolling_pct_per_hour: 18.1,
      all_time_pct_per_hour: 4.2,
      hours_to_level: 1.5,
      progress_pct: 42.5,
      bar_known: true,
      level: 20,
      trio: 'PAL/MNK/SHM',
      baseline_source: 'From checkpoint',
      kills_to_level: 12.4,
      kill_stats: { solo_kills: 8, party_kills: 2 },
      aa_per_hour: 1,
      aa_total: 3,
      history: [],
      new_at_level: [],
      zone_band: { zone: 'Befallen', status: 'unknown' },
    },
  }))
  assert.match(html, /23\.3%\/hr/)
  assert.match(html, /Last 30 min 18\.1%\/hr/)
  assert.match(html, /Set current %/)
  assert.match(html, /Reset session/)
  assert.match(html, /PAL\/MNK\/SHM/)
  assert.match(html, /From checkpoint/)
  assert.match(html, /Kills to level 12\.4/)
})

test('overview and xp overlay share the same leveling numbers', () => {
  const leveling = {
    pct_per_hour: 23.3,
    hours_to_level: 1.5,
    progress_pct: 42.5,
    classes: ['PAL'],
    level: 20,
  }
  const home = renderToStaticMarkup(React.createElement(HomeOverview, {
    character: 'Zasariz',
    body: {
      current_mob: { status: 'between fights', names: [] },
      dps: { your_dps: null, targets: [], curve: { available: false } },
      leveling,
      recent_loots: [],
      recent_kills: [],
      zones: [],
    },
  }))
  assert.match(home, /23\.3%\/hr/)
  assert.match(home, /42\.5%/)
  assert.equal(overlayCardText({ pct_per_hour: 23.3, progress_pct: 42.5 }), '23.3%/hr · 42.5%')
})

test('healing tab and heal meter keep Mend and Lay on Hands', () => {
  const html = renderToStaticMarkup(React.createElement(HealingPanel, {
    healing: {
      rows: [
        { source: 'Zasariz', target: 'Zasariz', spell: 'Mend', actual: 0, full: 0, overheal: 0, hits: 1, crits: 0, amount_unknown: true },
        { source: 'Zasariz', target: 'Zasariz', spell: 'Lay on Hands', actual: 90, full: 90, overheal: 0, hits: 1, crits: 0 },
      ],
    },
    duration: 10,
  }))
  assert.match(html, /Mend/)
  assert.match(html, /Lay on Hands/)
  assert.match(html, /unknown/)
  const rows = meterRows({
    scope: 'fight',
    rows: [{ source: 'Zasariz', damage: 10, heals: 90, heal_hits: 2, unknown_heals: 1, hps: 9 }],
  })
  assert.equal(rows[0].unknown_heals, 1)
  assert.equal(rows[0].heal_hits, 2)
})
