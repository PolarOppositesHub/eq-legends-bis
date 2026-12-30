import { useEffect, useMemo, useRef, useState } from 'react'
import { openParserStream } from './parserApi.js'
import {
  getKeepAdvisor,
  getKeepAdvisorClass,
  getKeepAdvisorClasses,
  getKeepAdvisorLoot,
  postKeepAdvisorScan,
} from './api.js'
import {
  KEEP_ADVISOR_NOTE,
  KEEP_FILTERS,
  KEEP_LOOT_REFRESH_WARNING,
  epicLine,
  filterLootRows,
  flagLine,
  inventoryNames,
  keepLootRefreshResult,
  lootItemName,
  verdictClass,
} from './keepAdvisor.js'

function desktop() {
  if (typeof window === 'undefined') return null
  return window.eqDesktop || null
}

function VerdictCard({ advice }) {
  if (!advice) {
    return <p className="muted">Type a few letters of a drop, or paste an item name.</p>
  }
  const flags = flagLine(advice.flags)
  const epics = epicLine(advice)
  return (
    <div className={`keep-verdict keep-verdict-${advice.badge || 'none'}`} data-testid="keep-verdict">
      <div className={verdictClass(advice.badge)} data-testid="keep-badge">{advice.verdict}</div>
      {advice.matched_name ? <p className="keep-item-name">{advice.matched_name}</p> : null}
      {epics ? <p className="keep-epic-line">{epics}</p> : null}
      {advice.note ? <p className="keep-note">{advice.note}</p> : null}
      {flags ? <p className="keep-flags">{flags}</p> : null}
      {advice.catalog_gear && advice.catalog ? (
        <p className="keep-catalog">
          Cataloged gear
          {advice.catalog.slots?.length ? ` · ${advice.catalog.slots.join(', ')}` : ''}
          {advice.catalog.classes?.length ? ` · ${advice.catalog.classes.join(', ')}` : ''}
        </p>
      ) : null}
    </div>
  )
}

export function KeepAdvisorPanel({
  character = '',
  importMeta = null,
  compact = false,
  onOpenOverlay,
}) {
  const [query, setQuery] = useState('')
  const [lookup, setLookup] = useState(null)
  const [classes, setClasses] = useState([])
  const [pickedClass, setPickedClass] = useState('')
  const [classItems, setClassItems] = useState(null)
  const [loot, setLoot] = useState([])
  const [filter, setFilter] = useState('all')
  const [inventoryKeep, setInventoryKeep] = useState([])
  const [error, setError] = useState('')
  const [lootWarning, setLootWarning] = useState('')
  const lootSeqRef = useRef(0)
  const lootRef = useRef([])
  lootRef.current = loot

  useEffect(() => {
    let cancel = false
    getKeepAdvisorClasses()
      .then((body) => {
        if (!cancel) setClasses(Array.isArray(body?.classes) ? body.classes : [])
      })
      .catch((err) => {
        if (!cancel) setError(String(err?.message || err))
      })
    return () => { cancel = true }
  }, [])

  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setLookup(null)
      return undefined
    }
    let cancel = false
    const timer = setTimeout(() => {
      getKeepAdvisor(q)
        .then((body) => {
          if (!cancel) setLookup(body)
        })
        .catch((err) => {
          if (!cancel) setError(String(err?.message || err))
        })
    }, 80)
    return () => {
      cancel = true
      clearTimeout(timer)
    }
  }, [query])

  useEffect(() => {
    if (!character) {
      lootSeqRef.current += 1
      setLoot([])
      setLootWarning('')
      return undefined
    }
    let cancel = false
    const applyRefresh = (requestSeq, body, failed) => {
      const next = keepLootRefreshResult({
        requestSeq,
        latestSeq: lootSeqRef.current,
        cancelled: cancel,
        body,
        failed,
        previousLoot: lootRef.current,
      })
      if (!next.apply) return
      lootRef.current = next.loot
      setLoot(next.loot)
      if (next.warning != null) setLootWarning(next.warning)
    }
    const load = () => {
      const requestSeq = ++lootSeqRef.current
      getKeepAdvisorLoot(character, { keepOnly: filter === 'keep', limit: compact ? 20 : 40 })
        .then((body) => {
          applyRefresh(requestSeq, body, false)
        })
        .catch(() => {
          applyRefresh(requestSeq, { error: KEEP_LOOT_REFRESH_WARNING }, true)
        })
    }
    load()
    const timer = setInterval(load, 2500)
    let refreshTimer = 0
    const stream = openParserStream({
      events: ['loot', 'activity'],
      loot: () => {
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(load, 250)
      },
      activity: () => {
        clearTimeout(refreshTimer)
        refreshTimer = setTimeout(load, 250)
      },
    })
    return () => {
      cancel = true
      lootSeqRef.current += 1
      clearInterval(timer)
      clearTimeout(refreshTimer)
      stream.close()
    }
  }, [character, filter, compact])

  useEffect(() => {
    const names = inventoryNames(importMeta)
    if (!names.length) {
      setInventoryKeep([])
      return undefined
    }
    let cancel = false
    postKeepAdvisorScan(names)
      .then((body) => {
        if (!cancel) setInventoryKeep(Array.isArray(body?.keep) ? body.keep : [])
      })
      .catch(() => {
        if (!cancel) setInventoryKeep([])
      })
    return () => { cancel = true }
  }, [importMeta])

  useEffect(() => {
    if (!pickedClass || compact) {
      setClassItems(null)
      return undefined
    }
    let cancel = false
    getKeepAdvisorClass(pickedClass)
      .then((body) => {
        if (!cancel) setClassItems(body)
      })
      .catch(() => {
        if (!cancel) setClassItems(null)
      })
    return () => { cancel = true }
  }, [pickedClass, compact])

  const visibleLoot = useMemo(() => filterLootRows(loot, filter), [loot, filter])
  const matches = lookup?.epic_matches || []

  const openPopout = () => {
    const desk = desktop()
    if (desk?.openOverlay) {
      desk.openOverlay({ id: 'keep', character: character || '' }).catch((err) => {
        setError(String(err?.message || err))
      })
      return
    }
    if (onOpenOverlay) onOpenOverlay()
    else setError('The pop-out window opens in the desktop app.')
  }

  return (
    <section className={`keep-advisor${compact ? ' keep-advisor-compact' : ''}`} data-testid="keep-advisor">
      {compact ? null : (
        <>
          <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Keep Advisor</h2>
          <p className="muted" style={{ marginTop: 0 }}>{KEEP_ADVISOR_NOTE}</p>
        </>
      )}
      {error ? <p className="warn-box" role="alert">{error}</p> : null}
      {lootWarning ? <p className="note" data-testid="keep-loot-warning" role="status">{lootWarning}</p> : null}
      <label className="keep-search-label">
        Item lookup
        <input
          data-testid="keep-search"
          className="keep-search overlay-no-drag"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Paste or type an item name"
          autoComplete="off"
          spellCheck={false}
        />
      </label>
      <VerdictCard advice={lookup?.advice || null} />
      {matches.length > 1 ? (
        <ul className="keep-match-list" data-testid="keep-matches">
          {matches.slice(0, compact ? 5 : 8).map((row) => (
            <li key={`${row.class}-${row.name}`}>
              <button type="button" className="overlay-no-drag" onClick={() => setQuery(row.name)}>
                {row.name}
              </button>
              <span>{row.class}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="keep-loot-head">
        <strong>Recent loot</strong>
        <div className="keep-filter">
          {KEEP_FILTERS.map((choice) => (
            <button
              key={choice.id}
              type="button"
              className={filter === choice.id ? 'active overlay-no-drag' : 'overlay-no-drag'}
              data-testid={`keep-filter-${choice.id}`}
              onClick={() => setFilter(choice.id)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </div>
      {!character ? <p className="muted">Choose a character log to watch live loot.</p> : null}
      <ul className="keep-loot-list" data-testid="keep-loot">
        {visibleLoot.map((row, index) => {
          const advice = row.keep || {}
          const epic = advice.badge === 'epic'
          return (
            <li key={`${row.ts || ''}-${lootItemName(row)}-${index}`} className={epic ? 'keep-loot-epic' : ''}>
              <button type="button" className="overlay-no-drag" onClick={() => setQuery(lootItemName(row))}>
                {lootItemName(row) || 'unknown item'}
              </button>
              <span className={verdictClass(advice.badge)}>{advice.verdict || 'No Epic Match'}</span>
            </li>
          )
        })}
      </ul>
      {inventoryKeep.length ? (
        <div data-testid="keep-inventory">
          <strong>Imported inventory keepers</strong>
          <ul className="keep-loot-list">
            {inventoryKeep.slice(0, compact ? 6 : 20).map((row) => (
              <li key={row.matched_name || row.query}>
                <button type="button" className="overlay-no-drag" onClick={() => setQuery(row.matched_name || row.query)}>
                  {row.matched_name || row.query}
                </button>
                <span className={verdictClass(row.badge)}>{row.verdict}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {compact ? (
        <p className="overlay-note">{KEEP_ADVISOR_NOTE}</p>
      ) : (
        <>
          <div className="keep-class-bar">
            <label>
              Browse by class
              <select
                data-testid="keep-class"
                value={pickedClass}
                onChange={(event) => setPickedClass(event.target.value)}
              >
                <option value="">All classes</option>
                {classes.map((row) => (
                  <option key={row.class} value={row.class}>
                    {row.class} · {row.item_count} items
                  </option>
                ))}
              </select>
            </label>
            <button type="button" data-testid="keep-open-overlay" onClick={openPopout}>
              Pop out overlay
            </button>
          </div>
          {classItems ? (
            <div data-testid="keep-class-items">
              <h3>{classItems.class} · {classItems.epic}</h3>
              <p className="muted">{classItems.verified}</p>
              <ul className="keep-class-list">
                {(classItems.items || []).map((row) => (
                  <li key={row.name}>
                    <button type="button" onClick={() => setQuery(row.name)}>{row.name}</button>
                    <span>{row.note}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <ul className="keep-class-summary">
              {classes.map((row) => (
                <li key={row.class}>
                  <button type="button" onClick={() => setPickedClass(row.class)}>{row.class}</button>
                  <span>{row.epic} · {row.item_count} items</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
