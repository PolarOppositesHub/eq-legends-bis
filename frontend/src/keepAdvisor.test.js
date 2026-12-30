import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { KeepAdvisorPanel } from './KeepAdvisorPanel.jsx'
import {
  KEEP_FILTERS,
  KEEP_LOOT_REFRESH_WARNING,
  epicLine,
  filterLootRows,
  flagLine,
  inventoryNames,
  keepLootRefreshResult,
  verdictClass,
} from './keepAdvisor.js'
import { OVERLAY_CHOICES, overlayIdFromSearch } from './overlayView.js'
import { SHORTCUTS } from './shortcuts.js'

test('keep advisor helpers format verdicts, flags, and loot filters', () => {
  assert.equal(verdictClass('epic'), 'keep-badge keep-badge-epic')
  assert.equal(verdictClass('gear'), 'keep-badge keep-badge-gear')
  assert.equal(flagLine(['No Trade', 'Lore']), 'No Trade · Lore')
  assert.equal(epicLine({ epics: [{ class: 'Rogue', epic: 'Ragebringer' }] }), 'Rogue: Ragebringer')
  const rows = [
    { item: 'Manisi Herb', keep: { keep: true, badge: 'epic' } },
    { item: 'Rusty Dagger', keep: { keep: false, badge: 'none' } },
  ]
  assert.equal(filterLootRows(rows, 'all').length, 2)
  assert.deepEqual(filterLootRows(rows, 'keep').map((row) => row.item), ['Manisi Herb'])
  assert.deepEqual(KEEP_FILTERS.map((row) => row.id), ['all', 'keep'])
})

test('inventory import names are collected for the keep scan', () => {
  const names = inventoryNames({
    all_items: [{ name: 'Blue Crystal Staff' }, { base_name: 'Ghoulbane' }],
    equipment: { PRIMARY: { name: 'Ragebringer' } },
  })
  assert.deepEqual(names, ['Blue Crystal Staff', 'Ghoulbane', 'Ragebringer'])
})

test('keep advisor panel renders lookup, loot filters, and class browse', () => {
  const html = renderToStaticMarkup(React.createElement(KeepAdvisorPanel, { character: 'Zasariz' }))
  assert.match(html, /data-testid="keep-advisor"/)
  assert.match(html, /data-testid="keep-search"/)
  assert.match(html, /data-testid="keep-filter-all"/)
  assert.match(html, /data-testid="keep-filter-keep"/)
  assert.match(html, /data-testid="keep-class"/)
  assert.match(html, /Pop out overlay/)
  const compact = renderToStaticMarkup(React.createElement(KeepAdvisorPanel, { compact: true }))
  assert.match(compact, /keep-advisor-compact/)
  assert.match(compact, /keep-search overlay-no-drag/)
  assert.equal(compact.includes('Browse by class'), false)
})

test('keep advisor is an overlay choice, a shortcut, and an in-app page', () => {
  assert.equal(OVERLAY_CHOICES.some((row) => row.id === 'keep' && row.label === 'Keep Advisor'), true)
  assert.equal(overlayIdFromSearch('?overlay=keep'), 'keep')
  assert.equal(SHORTCUTS.some((row) => row.key === 'h' && row.tab === 'keep'), true)
  const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
  assert.match(app, /id: 'keep', label: 'Keep Advisor'/)
  assert.match(app, /tab === 'keep'/)
  const overlay = readFileSync(new URL('./OverlayApp.jsx', import.meta.url), 'utf8')
  assert.match(overlay, /id === 'keep'/)
  assert.match(overlay, /KeepAdvisorPanel/)
})

test('KeepAdvisorPanel keeps the last loot list on a failed or stale refresh', () => {
  const previous = [{ item: 'Bone Chips' }, { item: 'Rusty Dagger' }]
  const failed = keepLootRefreshResult({
    requestSeq: 2,
    latestSeq: 2,
    failed: true,
    previousLoot: previous,
  })
  assert.equal(failed.apply, true)
  assert.deepEqual(failed.loot, previous)
  assert.equal(failed.warning, KEEP_LOOT_REFRESH_WARNING)

  const bodyError = keepLootRefreshResult({
    requestSeq: 3,
    latestSeq: 3,
    body: { error: 'database is locked', loot: [] },
    previousLoot: previous,
  })
  assert.deepEqual(bodyError.loot, previous)
  assert.equal(bodyError.warning, 'database is locked')

  const stale = keepLootRefreshResult({
    requestSeq: 1,
    latestSeq: 2,
    body: { loot: [{ item: 'Older Drop' }] },
    previousLoot: previous,
  })
  assert.equal(stale.apply, false)
  assert.deepEqual(stale.loot, previous)

  const fresh = keepLootRefreshResult({
    requestSeq: 4,
    latestSeq: 4,
    body: { loot: [{ item: 'Cloak of Flames' }] },
    previousLoot: previous,
  })
  assert.equal(fresh.apply, true)
  assert.deepEqual(fresh.loot, [{ item: 'Cloak of Flames' }])
  assert.equal(fresh.warning, '')

  const panel = readFileSync(new URL('./KeepAdvisorPanel.jsx', import.meta.url), 'utf8')
  assert.match(panel, /keepLootRefreshResult/)
  assert.match(panel, /lootSeqRef/)
  assert.match(panel, /keep-loot-warning/)
  assert.equal(panel.includes('setLoot([])'), true)
  assert.equal(/catch\(\(\) => \{\s*if \(!cancel\) setLoot\(\[\]\)/.test(panel), false)
})
