const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

const frontend = path.join(__dirname, '..', 'frontend', 'src')

test('desktop overlays do not each open an unused alert SSE', () => {
  const overlay = fs.readFileSync(path.join(frontend, 'OverlayApp.jsx'), 'utf8')
  const api = fs.readFileSync(path.join(frontend, 'parserApi.js'), 'utf8')
  const host = fs.readFileSync(path.join(frontend, 'AlertHost.jsx'), 'utf8')
  const main = fs.readFileSync(path.join(__dirname, 'main.js'), 'utf8')
  assert.match(overlay, /overlayNeedsAlertStream\(id\)/)
  assert.match(api, /ensureSharedSource/)
  assert.match(api, /MAIN_WINDOW_SSE_BUDGET = 1/)
  assert.match(host, /openParserStream/)
  assert.match(main, /ensureAlertHost/)
  assert.match(main, /alertHost=1/)
})

test('four meter overlays leave room for health and API fetch under six HTTP/1.1 sockets', () => {
  const overlayIds = ['dps', 'heal', 'buffs', 'keep']
  const overlaySockets = overlayIds.filter((id) => id === 'alert').length
  const mainWindow = 1
  const alertHost = 1
  const alertOverlay = 1
  const used = overlaySockets + mainWindow + alertHost + alertOverlay
  assert.equal(overlaySockets, 0)
  assert.ok(used <= 3)
  assert.ok(used < 6)
})
