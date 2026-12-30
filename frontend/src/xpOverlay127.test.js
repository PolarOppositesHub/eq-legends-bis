import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { XpOverlayCard, overlayCardText } from './dashboardsView.jsx'
import {
  formatLevelEta,
  overlayActivityMatchesCharacter,
  overlayActivityRefreshes,
  xpOverlayModel,
} from './overlayView.js'

const payload = {
  kind: 'xp',
  character: 'Zasariz',
  level: 55,
  trio: 'PAL/MNK/SHM',
  progress_pct: 63.2,
  bar_known: true,
  pct_per_hour: 12.4,
  rolling_pct_per_hour: 9.1,
  hours_to_level: 1.4,
  kills_to_level: 37.2,
  latest: { ts: '2026-12-30T00:10:00', pct: 1.05 },
}

test('XP overlay card shows level, XP %, bar, trio, pace, ETA, rolling, kills, last gain', () => {
  const html = renderToStaticMarkup(React.createElement(XpOverlayCard, { payload }))
  assert.match(html, /data-testid="xp-overlay-card"/)
  assert.match(html, /Lv 55/)
  assert.match(html, /63\.2%/)
  assert.match(html, /role="progressbar"/)
  assert.match(html, /width:63\.2%/)
  assert.match(html, /PAL\/MNK\/SHM/)
  assert.match(html, /12\.4%\/hr/)
  assert.match(html, /To level<\/span> ~1h 24m/)
  assert.match(html, /30m<\/span> 9\.1%\/hr/)
  assert.match(html, /~38 kills/)
  assert.match(html, /\+1\.05%/)
})

test('XP overlay card shows dashes for unknown numbers and a loading line before data', () => {
  const html = renderToStaticMarkup(React.createElement(XpOverlayCard, {
    payload: { kind: 'xp', level: null, progress_pct: null, hours_to_level: null, kills_to_level: null, latest: null },
  }))
  assert.match(html, /Lv —/)
  assert.match(html, /To level<\/span> —/)
  assert.match(html, /Kills<\/span> —/)
  assert.match(html, /Last<\/span> —/)
  assert.equal(/NaN|undefined/.test(html), false)
  const loading = renderToStaticMarkup(React.createElement(XpOverlayCard, { payload: null }))
  assert.match(loading, /Loading…/)
})

test('time-to-level ETA formats as ~1h 24m, ~42m, <1m, or a dash', () => {
  assert.equal(formatLevelEta(1.4), '~1h 24m')
  assert.equal(formatLevelEta(0.7), '~42m')
  assert.equal(formatLevelEta(0.004), '<1m')
  assert.equal(formatLevelEta(0), '<1m')
  assert.equal(formatLevelEta(null), '—')
  assert.equal(formatLevelEta(undefined), '—')
  assert.equal(formatLevelEta('nope'), '—')
  assert.equal(xpOverlayModel(null).loaded, false)
})

test('overlayCardText stays backward compatible', () => {
  assert.equal(overlayCardText(null), 'Loading…')
  assert.match(overlayCardText(payload), /12\.4%\/hr · 63\.2%/)
})

test('Con and XP overlays reload on the live activity kinds they show', () => {
  assert.equal(overlayActivityRefreshes('con', { kinds: ['consider'] }), true)
  assert.equal(overlayActivityRefreshes('con', { kinds: ['xp', 'slain'] }), false)
  for (const kind of ['xp', 'level', 'slain', 'death', 'zone']) {
    assert.equal(overlayActivityRefreshes('xp', { kinds: [kind] }), true, kind)
  }
  assert.equal(overlayActivityRefreshes('xp', { kinds: ['consider'] }), false)
  assert.equal(overlayActivityRefreshes('xp', { kinds: ['loot'] }), false)
  assert.equal(overlayActivityRefreshes('con', {}), true)
  assert.equal(overlayActivityRefreshes('xp', null), true)
  assert.equal(overlayActivityRefreshes('dps', { kinds: ['xp'] }), false)
  assert.equal(overlayActivityMatchesCharacter({ character: 'zasariz' }, 'Zasariz'), true)
  assert.equal(overlayActivityMatchesCharacter({ character: 'Amop' }, 'Zasariz'), false)
})

test('OverlayApp subscribes Con and XP overlays to live activity and keeps the last good card', () => {
  const src = readFileSync(new URL('./OverlayApp.jsx', import.meta.url), 'utf8')
  assert.match(src, /events: \['activity', 'reset'\]/)
  assert.match(src, /overlayActivityRefreshes\(id, data\)/)
  assert.match(src, /<XpOverlayCard payload=\{card\} \/>/)
  assert.match(src, /if \(!cancelled && body\) setCard\(body\)/)
  assert.match(src, /const stop = startPoll\(/)
  // The card is only cleared when the overlay or character changes, never on a failed refresh.
  const clears = src.match(/setCard\(null\)/g) || []
  assert.equal(clears.length, 1)
})

test('XP overlay default window is 340x145 and the card hides scrollbars', async () => {
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8')
  assert.match(css, /\.xp-overlay-card/)
  assert.match(css, /data-overlay-id="xp"\] \.overlay-body \{ overflow: hidden; \}/)
  const desktop = readFileSync(new URL('../../desktop/overlayWindows.js', import.meta.url), 'utf8')
  assert.match(desktop, /id === 'xp'\) return \{ width: 340, height: 145 \}/)
})
