import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHROMIUM_HTTP1_SOCKET_LIMIT,
  MAIN_WINDOW_SSE_BUDGET,
  openParserStream,
  parserStreamPath,
  parserStreamSocketCount,
  resetParserStreamForTests,
} from './parserApi.js'
import { overlayNeedsAlertStream } from './overlayView.js'

class FakeEventSource {
  static instances = []
  constructor(url) {
    this.url = url
    this.listeners = new Map()
    this.closed = false
    FakeEventSource.instances.push(this)
  }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) || []
    list.push(fn)
    this.listeners.set(type, list)
  }
  close() {
    this.closed = true
  }
  emit(type, data) {
    for (const fn of this.listeners.get(type) || []) {
      fn({ data: JSON.stringify(data), type })
    }
  }
}

test('the main window shares one SSE socket across subscribers', () => {
  FakeEventSource.instances = []
  globalThis.EventSource = FakeEventSource
  resetParserStreamForTests()
  const seen = []
  const a = openParserStream({
    events: ['progress', 'upgrade'],
    progress: (data) => seen.push(['progress', data]),
  })
  const b = openParserStream({
    fight: (data) => seen.push(['fight', data]),
    loot: (data) => seen.push(['loot', data]),
  })
  const c = openParserStream({
    toast: (data) => seen.push(['toast', data]),
  })
  assert.equal(FakeEventSource.instances.length, 1)
  assert.equal(parserStreamSocketCount(), MAIN_WINDOW_SSE_BUDGET)
  assert.equal(FakeEventSource.instances[0].url, parserStreamPath())
  FakeEventSource.instances[0].emit('progress', { done: false })
  FakeEventSource.instances[0].emit('fight', { id: 9 })
  FakeEventSource.instances[0].emit('loot', { character: 'Zasariz' })
  FakeEventSource.instances[0].emit('toast', { live: true })
  assert.deepEqual(seen.map((row) => row[0]), ['progress', 'fight', 'loot', 'toast'])
  a.close()
  b.close()
  assert.equal(parserStreamSocketCount(), 1)
  c.close()
  assert.equal(parserStreamSocketCount(), 0)
  assert.equal(FakeEventSource.instances[0].closed, true)
  resetParserStreamForTests()
})

test('four overlays plus the main window stay under the Chromium HTTP/1.1 socket cap', () => {
  const overlays = ['dps', 'heal', 'buffs', 'keep']
  const overlaySockets = overlays.filter((id) => overlayNeedsAlertStream(id)).length
  const alertOverlay = overlayNeedsAlertStream('alert') ? 1 : 0
  const hiddenAlertHost = 1
  const mainWindow = MAIN_WINDOW_SSE_BUDGET
  const total = overlaySockets + alertOverlay + hiddenAlertHost + mainWindow
  assert.equal(overlaySockets, 0)
  assert.equal(overlayNeedsAlertStream('dps'), false)
  assert.equal(overlayNeedsAlertStream('alert'), true)
  assert.ok(total < CHROMIUM_HTTP1_SOCKET_LIMIT)
  assert.equal(total, 3)
})
