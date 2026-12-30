const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const {
  overlayBrowserOptions,
  clickThroughCall,
  lockWindowCalls,
  overlayAfterLockToggle,
  overlayRaisePlan,
  focusAfterRaise,
  alertPlaybackPlan,
  alertContentDismiss,
  closedOverlayPatch,
  snapBounds,
  keepOnScreen,
  overlayRoute,
  OVERLAY_IDS,
  readOverlayMap,
  appearanceFromRow,
  APPEARANCE_DEFAULTS,
  persistableBounds,
  overlayWindowAlive,
  overlayClosedForgetsWindow,
  overlayShowPlan,
} = require('./overlayWindows')

test('closing an overlay keeps it closed', () => {
  const patch = closedOverlayPatch()
  assert.equal(patch.open, false)
  assert.equal(Object.keys(patch).length, 1)
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  assert.match(main, /closedOverlayPatch\(\)/)
  assert.equal(main.includes('saveOverlay(id, { open: false })'), false)
})

test('a locked overlay is click-through and not resizable', () => {
  const options = overlayBrowserOptions('dps', { locked: true, x: 12, y: 40, width: 300, height: 200 })
  assert.equal(options.frame, false)
  assert.equal(options.transparent, true)
  assert.equal(options.alwaysOnTop, true)
  assert.equal(options.skipTaskbar, true)
  assert.equal(options.focusable, false)
  assert.equal(options.resizable, false)
  assert.equal(options.movable, false)
  assert.deepEqual(clickThroughCall(true), { ignore: true, forward: true })
  assert.deepEqual(clickThroughCall(false), { ignore: false })
})

test('blur raises the overlay and does not hide or close it', () => {
  for (const reason of ['blur', 'show', 'lock', 'unlock', 'display', 'interval']) {
    const plan = overlayRaisePlan(reason, reason === 'lock')
    assert.equal(plan.hide, false)
    assert.equal(plan.close, false)
    assert.equal(plan.raise, true)
    assert.equal(plan.alwaysOnTop, true)
    assert.equal(plan.level, 'screen-saver')
    assert.equal(plan.fallbackLevel, 'pop-up-menu')
    assert.equal(plan.visibleOnAllWorkspaces, true)
    assert.equal(plan.visibleOnFullScreen, true)
    assert.equal(plan.skipTaskbar, true)
    assert.equal(plan.injection, false)
    assert.equal(plan.intervalMs, 2000)
  }
  assert.equal(overlayRaisePlan('blur', true).focusable, false)
  assert.equal(overlayRaisePlan('unlock', false).focusable, true)
  const sound = alertPlaybackPlan({ sound: 'speech', message: 'You died.' })
  assert.equal(sound.host, 'hidden-window')
  assert.equal(sound.visibleOverlay, false)
  assert.equal(sound.injection, false)
  assert.equal(sound.speak, true)
  assert.equal(alertPlaybackPlan({ sound: 'file', sound_file: 'C:\\alert.wav' }).file, 'C:\\alert.wav')
  assert.equal(alertPlaybackPlan({ sound: 'none' }).speak, false)
  const dismissed = alertContentDismiss()
  assert.equal(dismissed.hideWindow, false)
  assert.equal(dismissed.closeWindow, false)
  assert.equal(dismissed.contentVisible, false)
})

test('the buff overlay uses the same raise path and does not take focus', () => {
  assert.equal(OVERLAY_IDS.includes('buffs'), true)
  const locked = overlayBrowserOptions('buffs', { locked: true, x: 8, y: 8, width: 360, height: 220 })
  assert.equal(locked.focusable, false)
  assert.equal(locked.skipTaskbar, true)
  const plan = overlayRaisePlan('interval', false)
  assert.equal(plan.focus, false)
  assert.equal(plan.show, false)
  assert.equal(plan.setFocusable, false)
})

test('the raise timer does not focus or show the overlay', () => {
  const unlocked = overlayRaisePlan('interval', false)
  assert.equal(unlocked.focus, false)
  assert.equal(unlocked.show, false)
  assert.equal(unlocked.moveTop, false)
  assert.equal(unlocked.setFocusable, false)
  assert.equal(unlocked.unfocusableDuringRaise, false)
  assert.equal(unlocked.raise, true)
  assert.equal(unlocked.alwaysOnTop, true)
  assert.equal(unlocked.focusable, true)
  const locked = overlayRaisePlan('interval', true)
  assert.equal(locked.focus, false)
  assert.equal(locked.show, false)
  assert.equal(locked.focusable, false)
  assert.equal(locked.setFocusable, false)
  assert.deepEqual(
    focusAfterRaise({ beforeId: 'main', afterId: 'dps', overlayId: 'dps' }),
    { restoreFocusId: 'main' },
  )
  assert.deepEqual(
    focusAfterRaise({ beforeId: 'main', afterId: 'main', overlayId: 'dps' }),
    { restoreFocusId: null },
  )
  assert.deepEqual(
    focusAfterRaise({ beforeId: 'dps', afterId: 'dps', overlayId: 'dps' }),
    { restoreFocusId: null },
  )
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  assert.match(main, /raiseOverlay\(win, lockedFor\(id\), 'interval'\)/)
  assert.match(main, /plan\.focus/)
  assert.match(main, /plan\.show/)
  assert.match(main, /showInactive/)
  assert.equal(main.includes('win.moveTop'), false)
  for (const reason of ['blur', 'show', 'lock', 'unlock', 'display', 'raise']) {
    const plan = overlayRaisePlan(reason, false)
    assert.equal(plan.focus, false)
    assert.equal(plan.show, false)
    assert.equal(plan.moveTop, false)
  }
})

test('an unlocked overlay can move and keeps a saved position', () => {
  const options = overlayBrowserOptions('heal', { locked: false, x: 8, y: 9 })
  assert.equal(options.resizable, true)
  assert.equal(options.movable, true)
  assert.equal(options.x, 8)
  assert.equal(options.y, 9)
})

test('bounds snap to the work area edge', () => {
  const snapped = snapBounds(
    { x: 10, y: 100, width: 200, height: 100 },
    { x: 0, y: 0, width: 1000, height: 800 },
  )
  assert.equal(snapped.x, 0)
  assert.equal(snapped.y, 100)
})

test('keep advisor overlay is wired like the other overlay windows', () => {
  assert.equal(OVERLAY_IDS.includes('keep'), true)
  const options = overlayBrowserOptions('keep', { locked: false, x: 20, y: 30 })
  assert.equal(options.alwaysOnTop, true)
  assert.equal(options.frame, false)
  assert.equal(options.width, 380)
  assert.equal(options.height, 520)
  assert.equal(overlayRoute('keep', 'Zasariz'), '/?overlay=keep&character=Zasariz')
  assert.equal(overlayRoute('keep', 'Zasariz', 'fight', '', true), '/?overlay=keep&character=Zasariz&scope=fight&locked=1')
  const map = readOverlayMap({
    overlays: { keep: { open: true, locked: false, x: 11, y: 22, width: 380, height: 520 } },
  })
  assert.equal(map.keep.open, true)
  assert.equal(map.keep.width, 380)
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  assert.match(main, /openOverlayWindow\('keep'\)/)
})

test('overlay routes and saved state round-trip', () => {
  assert.equal(overlayRoute('dps', 'Zasariz', 'zone'), '/?overlay=dps&character=Zasariz&scope=zone')
  const map = readOverlayMap({
    overlays: { dps: { open: true, locked: true, x: 3, y: 4, scope: 'fight', character: 'Zasariz' } },
  })
  assert.equal(map.dps.open, true)
  assert.equal(map.dps.locked, true)
  assert.equal(map.dps.character, 'Zasariz')
  assert.equal(map.dps.backgroundOpacity, 0.78)
  assert.equal(map.dps.textOpacity, 1)
})

test('a window created locked is movable after unlock', () => {
  const created = overlayBrowserOptions('dps', { locked: true, x: 12, y: 40, width: 300, height: 200 })
  assert.equal(created.movable, false)
  assert.equal(created.resizable, false)
  const unlocked = overlayAfterLockToggle(created, false)
  assert.equal(unlocked.movable, true)
  assert.equal(unlocked.resizable, true)
  assert.equal(unlocked.gripVisible, true)
  assert.deepEqual(unlocked.ignoreMouse, { ignore: false })
  assert.deepEqual(lockWindowCalls(false), {
    ignoreMouse: { ignore: false },
    movable: true,
    resizable: true,
    gripVisible: true,
  })
  const lockedAgain = overlayAfterLockToggle(unlocked, true)
  assert.equal(lockedAgain.movable, false)
  assert.equal(lockedAgain.resizable, false)
  assert.equal(lockedAgain.gripVisible, false)
  assert.deepEqual(lockedAgain.ignoreMouse, { ignore: true, forward: true })
  assert.deepEqual(clickThroughCall(true), { ignore: true, forward: true })
})

test('a saved position stays put and an off-screen one returns to a monitor', () => {
  const displays = [
    { workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    { workArea: { x: 1920, y: 0, width: 1280, height: 800 } },
  ]
  const kept = overlayBrowserOptions('heal', { x: 2000, y: 40, width: 300, height: 200 }, displays)
  assert.equal(kept.x, 2000)
  assert.equal(kept.y, 40)
  assert.equal(kept.width, 300)
  assert.equal(kept.height, 200)
  const lost = keepOnScreen({ x: 9000, y: -2000, width: 320, height: 360 }, [
    { workArea: { x: 0, y: 0, width: 1280, height: 720 } },
  ])
  assert.ok(lost.x >= 0 && lost.x + lost.width <= 1280)
  assert.ok(lost.y >= 0 && lost.y + lost.height <= 720)
  const restored = overlayBrowserOptions('dps', { x: 9000, y: 40, width: 320, height: 200 }, displays)
  assert.ok(restored.x >= 0 && restored.x < 1920)
  assert.equal(appearanceFromRow({}).showTitleWhenLocked, APPEARANCE_DEFAULTS.showTitleWhenLocked)
})

test('a restored overlay stays fully on the work area', () => {
  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }]
  const hanging = keepOnScreen({ x: 100, y: 1000, width: 320, height: 360 }, displays)
  assert.equal(hanging.y + hanging.height <= 1080, true)
  assert.equal(hanging.x >= 0, true)
  const options = overlayBrowserOptions('keep', { x: 1800, y: 900, width: 380, height: 520 }, displays)
  assert.equal(options.show, false)
  assert.ok(options.x + options.width <= 1920)
  assert.ok(options.y + options.height <= 1080)
})

test('bounds persist skips minimized, zero, and NaN boxes', () => {
  assert.deepEqual(persistableBounds({ x: 10, y: 10, width: 320, height: 200 }), {
    x: 10, y: 10, width: 320, height: 200,
  })
  assert.deepEqual(persistableBounds({ x: 10.4, y: 20.6, width: 320, height: 200 }), {
    x: 10, y: 21, width: 320, height: 200,
  })
  assert.equal(persistableBounds({ x: 10, y: 10, width: 320, height: 200 }, { minimized: true }), null)
  assert.equal(persistableBounds({ x: 10, y: 10, width: 0, height: 200 }), null)
  assert.equal(persistableBounds({ x: NaN, y: 10, width: 320, height: 200 }), null)
  assert.equal(persistableBounds({ x: 10, y: 10, width: Infinity, height: 200 }), null)
})

test('overlay show plan never focuses the game', () => {
  assert.deepEqual(overlayShowPlan(), { show: false, showInactive: true, focus: false })
  const options = overlayBrowserOptions('dps', { locked: false })
  assert.equal(options.show, false)
})

test('a destroyed overlay is not treated as alive', () => {
  assert.equal(overlayWindowAlive(null), false)
  assert.equal(overlayWindowAlive({ isDestroyed: () => true }), false)
  assert.equal(overlayWindowAlive({ isDestroyed: () => false }), true)
})

test('closing an old overlay does not forget a reopened one', () => {
  const first = { id: 1 }
  const second = { id: 2 }
  assert.equal(overlayClosedForgetsWindow(first, first), true)
  assert.equal(overlayClosedForgetsWindow(second, first), false)
  assert.equal(overlayClosedForgetsWindow(undefined, first), false)
})

test('unlock clears click-through so the overlay can be dragged again', () => {
  assert.deepEqual(lockWindowCalls(true).ignoreMouse, { ignore: true, forward: true })
  assert.deepEqual(lockWindowCalls(false).ignoreMouse, { ignore: false })
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  assert.match(main, /setIgnoreMouseEvents\(false\)/)
  assert.match(main, /overlayClosedForgetsWindow/)
  assert.match(main, /persistableBounds/)
  assert.match(main, /reclampAllOverlays/)
  assert.match(main, /PERSIST_BOUNDS_MS/)
  assert.match(main, /overlayAlive\(win\)/)
  assert.match(main, /closeAuxiliaryWindows/)
})

test('saved overlay rows keep the buff loadout for the next config push', () => {
  const map = readOverlayMap({
    overlays: { buffs: { open: true, character: 'Zasariz', loadout: 'SHD/NEC/SHM' } },
  })
  assert.equal(map.buffs.loadout, 'SHD/NEC/SHM')
  assert.equal(overlayRoute('buffs', 'Zasariz', 'fight', 'SHD/NEC/SHM'), '/?overlay=buffs&character=Zasariz&scope=fight&loadout=SHD%2FNEC%2FSHM')
})
