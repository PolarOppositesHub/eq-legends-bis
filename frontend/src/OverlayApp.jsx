import { useEffect, useState } from 'react'
import { KeepAdvisorPanel } from './KeepAdvisorPanel.jsx'
import { getCompanionBuffs, getDashboardOverlay, getParserMeters, openParserStream } from './parserApi.js'
import { buffOverlayText } from './companionView.js'
import { ConTargetCard, XpOverlayCard } from './dashboardsView.jsx'
import { conAggroClass, considerFaction } from './dashboardsView.js'
import { formatAlertRates, formatDamage, formatPerSecond } from './parserView.js'
import {
  FULLSCREEN_NOTE,
  ZONE_METER_NOTE,
  dismissAlertContent,
  meterPollDelay,
  meterRows,
  overlayAppearance,
  overlayChromeStyle,
  overlayCloseControl,
  overlayActivityMatchesCharacter,
  overlayActivityRefreshes,
  overlayIdFromSearch,
  overlayNeedsAlertStream,
  normalizeXpOverlayView,
  readStoredXpOverlayView,
  writeStoredXpOverlayView,
} from './overlayView.js'

function startPoll(load, apply) {
  let cancelled = false
  let timer = 0
  let delay = 2000
  let last = ''
  const tick = () => {
    Promise.resolve()
      .then(() => load())
      .then((body) => {
        if (cancelled) return
        delay = meterPollDelay(delay, false)
        const next = JSON.stringify(body ?? null)
        if (next !== last) {
          last = next
          apply(body)
        }
      })
      .catch(() => {
        if (!cancelled) delay = meterPollDelay(delay, true)
      })
      .finally(() => {
        if (!cancelled) timer = setTimeout(tick, delay)
      })
  }
  tick()
  return () => {
    cancelled = true
    clearTimeout(timer)
  }
}

function desktop() {
  if (typeof window === 'undefined') return null
  return window.eqDesktop || null
}

export default function OverlayApp() {
  const params = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '')
  const id = overlayIdFromSearch(params.toString() ? `?${params.toString()}` : '')
  const [character, setCharacter] = useState(params.get('character') || '')
  const [loadout, setLoadout] = useState(params.get('loadout') || '')
  const [scope, setScope] = useState(params.get('scope') === 'zone' ? 'zone' : 'fight')
  const [locked, setLocked] = useState(params.get('locked') === '1')
  const [look, setLook] = useState(() => overlayAppearance({}))
  const [xpView, setXpView] = useState(() => readStoredXpOverlayView())

  const applyConfig = (config) => {
    if (!config || (config.id && config.id !== id)) return
    if (typeof config.character === 'string') setCharacter(config.character)
    if (typeof config.loadout === 'string') setLoadout(config.loadout)
    if (config.scope === 'zone' || config.scope === 'fight') setScope(config.scope)
    if (typeof config.locked === 'boolean') setLocked(config.locked)
    if (config.xpView != null) setXpView(normalizeXpOverlayView(config.xpView))
    setLook(overlayAppearance(config))
  }

  const changeXpView = (next) => {
    const view = writeStoredXpOverlayView(next)
    setXpView(view)
    desktop()?.setOverlayXpView?.({ id: 'xp', xpView: view })
  }
  const [meter, setMeter] = useState(null)
  const [banner, setBanner] = useState(null)
  const [card, setCard] = useState(null)

  useEffect(() => {
    const desk = desktop()
    if (!desk) return undefined
    let cancel = false
    if (desk.getOverlayState) {
      desk.getOverlayState().then((state) => {
        if (cancel || !state) return
        applyConfig(state[id] || null)
      }).catch(() => {})
    }
    if (!desk.onOverlayConfig) return () => { cancel = true }
    const stop = desk.onOverlayConfig((config) => {
      if (!config || config.id !== id) return
      applyConfig(config)
    })
    return () => {
      cancel = true
      if (typeof stop === 'function') stop()
    }
  }, [id])

  useEffect(() => {
    if (id !== 'buffs') return undefined
    if (!character) return undefined
    return startPoll(
      () => (loadout ? getCompanionBuffs(character, loadout) : Promise.resolve(null)),
      (body) => { if (body) setCard(body) },
    )
  }, [id, character, loadout])

  useEffect(() => {
    setCard(null)
    if (id !== 'xp' && id !== 'con') return undefined
    if (!character) return undefined
    let cancelled = false
    const stop = startPoll(
      () => getDashboardOverlay(character, id),
      // A failed poll rejects and lands in startPoll's catch, so the last
      // good card stays on screen through a transient error.
      (body) => { if (!cancelled && body) setCard(body) },
    )
    // Live push: reload right away when the tail ingests a line this card shows.
    let timer = 0
    let seq = 0
    const refresh = () => {
      const ticket = ++seq
      getDashboardOverlay(character, id)
        .then((body) => {
          if (!cancelled && ticket === seq && body) setCard(body)
        })
        .catch(() => {})
    }
    const stream = openParserStream({
      events: ['activity', 'reset'],
      activity: (data) => {
        if (!overlayActivityRefreshes(id, data)) return
        if (!overlayActivityMatchesCharacter(data, character)) return
        clearTimeout(timer)
        timer = setTimeout(refresh, 120)
      },
      reset: () => {
        clearTimeout(timer)
        timer = setTimeout(refresh, 120)
      },
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
      stream.close()
      stop()
    }
  }, [id, character])

  useEffect(() => {
    setMeter(null)
    if (id === 'alert' || id === 'xp' || id === 'con' || id === 'buffs' || id === 'keep' || !character) return undefined
    let cancelled = false
    const stop = startPoll(
      () => getParserMeters(character, scope),
      (body) => { if (!cancelled) setMeter(body) },
    )
    return () => {
      cancelled = true
      stop()
    }
  }, [id, character, scope])

  useEffect(() => {
    if (!overlayNeedsAlertStream(id)) return undefined
    const stream = openParserStream({
      events: ['alert'],
      alert: (data) => {
        const alerts = Array.isArray(data?.alerts) ? data.alerts : []
        const last = alerts[alerts.length - 1]
        if (!last) return
        setBanner(last)
      },
    })
    return () => stream.close()
  }, [id])

  useEffect(() => {
    if (!banner || id !== 'alert') return undefined
    const timer = setTimeout(() => {
      const next = dismissAlertContent()
      if (!next.hideWindow && !next.closeWindow) setBanner(null)
    }, 8000)
    return () => clearTimeout(timer)
  }, [banner, id])

  const rows = meterRows(meter)
  const title = id === 'heal'
    ? 'Heal meter'
    : id === 'alert'
      ? 'Alerts'
      : id === 'xp'
        ? 'Experience'
        : id === 'con'
          ? 'Con card'
          : id === 'buffs'
            ? 'Buff timers'
            : id === 'keep'
              ? 'Keep Advisor'
              : 'DPS meter'
  const chrome = overlayChromeStyle(look)
  const conFaction = id === 'con' ? considerFaction(card?.consider) : null
  const conTone = id === 'con' ? conAggroClass(card?.consider) : ''
  const showTitle = locked && look.showTitleWhenLocked
  const closeControl = overlayCloseControl(locked)
  const gripStyle = {
    backgroundColor: chrome.backgroundColor,
    color: chrome.color,
    borderColor: chrome.accent,
    fontSize: chrome.fontSize,
  }
  const bodyStyle = {
    backgroundColor: chrome.backgroundColor,
    color: chrome.color,
    borderColor: chrome.accent,
    fontSize: chrome.fontSize,
  }

  return (
    <div
      className={`${look.compact ? 'overlay-shell overlay-compact' : 'overlay-shell'}${conTone ? ` ${conTone}` : ''}`}
      data-overlay-id={id || 'dps'}
      data-locked={locked ? '1' : '0'}
      data-compact={look.compact ? '1' : '0'}
      data-xp-view={id === 'xp' ? xpView : undefined}
      data-aggro={id === 'con' ? (conFaction?.will_attack === true ? 'hostile' : conFaction?.will_attack === false ? 'peaceful' : 'unknown') : undefined}
    >
      {locked ? null : (
        <header className="overlay-grip" style={gripStyle} data-testid="overlay-grip">
          <span className="overlay-grip-title">{title}</span>
          <span className="overlay-grip-actions">
            <button
              type="button"
              className="overlay-no-drag"
              onClick={() => desktop()?.setOverlayLock?.({ id, locked: true })}
            >
              Lock
            </button>
            {closeControl.visible ? (
              <button
                type="button"
                className="overlay-no-drag overlay-close"
                aria-label={closeControl.label}
                data-testid="overlay-close"
                onClick={() => desktop()?.closeOverlay?.({ id })}
              >
                {closeControl.text}
              </button>
            ) : null}
          </span>
        </header>
      )}
      <div className="overlay-window overlay-body" style={bodyStyle}>
        {showTitle ? <header className="overlay-title">{title}</header> : null}
        {id === 'alert' ? (
          <p className="overlay-banner" data-testid="overlay-alert-banner">
            {formatAlertRates(banner?.message) || 'Waiting for an alert.'}
          </p>
        ) : id === 'xp' ? (
          <div className="overlay-banner overlay-xp" data-testid="overlay-xp">
            {character ? <XpOverlayCard payload={card} viewMode={xpView} onViewMode={changeXpView} /> : 'Choose a character log in the Parser.'}
          </div>
        ) : id === 'con' ? (
          <div className="overlay-banner" data-testid="overlay-con">
            {character ? <ConTargetCard consider={card?.consider} compact /> : 'Choose a character log in the Parser.'}
          </div>
        ) : id === 'buffs' ? (
          <p className="overlay-banner" data-testid="overlay-buffs">
            {character && loadout ? buffOverlayText(card) : 'Open buff timers from the overlays panel so this class loadout is included.'}
          </p>
        ) : id === 'keep' ? (
          <KeepAdvisorPanel character={character} compact />
        ) : (
          <>
            {scope === 'zone' ? <p className="overlay-note">{meter?.note || ZONE_METER_NOTE}</p> : null}
            {!character ? <p className="overlay-note">Choose a character log in the Parser.</p> : null}
            <ul className="overlay-rows" data-testid="overlay-meter-rows">
              {rows.map((row) => (
                <li key={row.source}>
                  <span>{row.source}</span>
                  {id === 'heal' ? (
                    <span>
                      {formatDamage(row.heals)}
                      {row.unknown_heals ? ` · ${row.unknown_heals} without amount` : ''}
                      {scope === 'fight' && row.hps != null ? ` · ${formatPerSecond(row.hps)} HPS` : ''}
                    </span>
                  ) : (
                    <span>
                      {formatDamage(row.damage)}
                      {scope === 'fight' && row.dps != null ? ` · ${formatPerSecond(row.dps)} DPS` : ''}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            <p className="overlay-note">{FULLSCREEN_NOTE}</p>
          </>
        )}
      </div>
    </div>
  )
}
