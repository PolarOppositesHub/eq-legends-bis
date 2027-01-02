import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { blockingLoadJobs, isBlockingLoadJob } from './loadJobs.js'

const app = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8')
const parser = readFileSync(new URL('./ParserTab.jsx', import.meta.url), 'utf8')

test('background BiS and icon jobs do not cover the window', () => {
  assert.equal(isBlockingLoadJob({ id: 'bis' }), false)
  assert.equal(isBlockingLoadJob({ id: 'images' }), false)
  assert.equal(isBlockingLoadJob({ id: 'sim' }), false)
  assert.equal(isBlockingLoadJob({ id: 'upgrades' }), false)
  assert.deepEqual(
    blockingLoadJobs([
      { id: 'bis', label: 'Calculating Best in Slot…' },
      { id: 'images', label: 'Fetching item icons…' },
      { id: 'sim', label: 'Updating Simulator totals…' },
    ]),
    [],
  )
})

test('catalog startup and inventory import still cover the window', () => {
  assert.equal(isBlockingLoadJob({ id: 'meta' }), true)
  assert.equal(isBlockingLoadJob({ id: 'import' }), true)
  assert.deepEqual(
    blockingLoadJobs([
      { id: 'meta', label: 'Loading catalog metadata…' },
      { id: 'bis', label: 'Calculating Best in Slot…' },
      { id: 'import', label: 'Importing Inventory.txt…' },
    ]).map((job) => job.id),
    ['meta', 'import'],
  )
})

test('the wait overlay only opens for blocking jobs', () => {
  assert.match(app, /blockingLoadJobs/)
  assert.match(app, /open=\{blockingJobs\.length > 0\}/)
  assert.match(app, /jobs=\{blockingJobs\}/)
  assert.equal(app.includes('open={loadJobs.length > 0}'), false)
})

function inputAround(source, placeholder) {
  const at = source.indexOf(`placeholder="${placeholder}"`)
  assert.notEqual(at, -1, placeholder)
  const start = source.lastIndexOf('<input', at)
  const end = source.indexOf('/>', at)
  return source.slice(start, end + 2)
}

test('Item Search and Quest Hub fields stay editable', () => {
  const search = inputAround(app, 'Search any item…')
  const quests = inputAround(app, 'Search quests…')
  assert.match(search, /value=\{searchQ\}/)
  assert.match(search, /onChange=\{\(e\) => setSearchQ\(e\.target\.value\)\}/)
  assert.equal(/disabled|readOnly/.test(search), false)
  assert.match(quests, /value=\{questQ\}/)
  assert.match(quests, /onChange=\{\(e\) => setQuestQ\(e\.target\.value\)\}/)
  assert.equal(/disabled|readOnly/.test(quests), false)
})

test('parser history clear uses an in-app confirm instead of window.confirm', () => {
  assert.equal(parser.includes('window.confirm'), false)
  assert.match(parser, /data-testid="parser-clear-history-confirm"/)
})
