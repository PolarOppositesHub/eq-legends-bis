import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('./api.js', import.meta.url), 'utf8')
const parserApi = readFileSync(new URL('./parserApi.js', import.meta.url), 'utf8')
const dashboards = readFileSync(new URL('./dashboardsView.jsx', import.meta.url), 'utf8')
const companion = readFileSync(new URL('./companionView.jsx', import.meta.url), 'utf8')

test('mob detail paints local catalog data before the wiki fetch', () => {
  assert.match(app, /getMobDetail\(\{ name: n, fetch: false \}\)/)
  assert.match(app, /getMobDetail\(\{ name: n, fetch: true \}\)/)
  assert.match(app, /Loading mob/)
  assert.match(app, /mobDetailError/)
  assert.match(app, /eqlwiki detail unavailable/)
})

test('quest detail paints local catalog data before the wiki fetch', () => {
  assert.match(app, /fetch: false/)
  assert.match(app, /questDetailError/)
  assert.match(app, /eqlwiki steps unavailable/)
})

test('API helpers abort hung requests instead of leaving a loading label', () => {
  assert.match(api, /AbortController/)
  assert.match(api, /Request timed out/)
  assert.match(api, /timeoutMs: body && body.fetch === false \? 12000 : 30000/)
  assert.match(parserApi, /AbortController/)
  assert.match(parserApi, /Parser request timed out/)
})

test('raid mob pages and companion maps surface load errors', () => {
  assert.match(dashboards, /wiki_level_note: String\(err\.message \|\| err\)/)
  assert.match(companion, /maps\.error/)
  assert.match(companion, /buffs\.error/)
})
