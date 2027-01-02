import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  getItems,
  getMeta,
  postBis,
  postSimulate,
  exportXlsx,
  getZoneDetail,
  importInventory,
  upgradeSuggestions,
  getInventoryHelp,
  searchItems,
  getItemDetail,
  itemImageUrl,
  spellIconUrl,
  ensureItemImage,
  getPriorityDefaults,
  listQuests,
  getQuestDetail,
  listMobs,
  getMobDetail,
  getCurrencies,
  setCurrencyAnchor,
  adjustCurrency,
  setAllCurrencyCounts,
  recordCurrencyUsed,
  condenseCurrency,
  undoCurrency,
  reconcileCurrencies,
  postUpgradePlan,
  postPlaneOfSky,
  getParserLoot,
} from './api.js'
import { KeepAdvisorPanel } from './KeepAdvisorPanel.jsx'
import LoadingOverlay from './LoadingOverlay.jsx'
import { blockingLoadJobs } from './loadJobs.js'
import {
  APP_HELP,
  THEME_OPTIONS,
  applyThemeToDocument,
  loadUiSettings,
  saveUiSettings,
} from './uiSettings.js'
import {
  buildWorkspaceSnapshot,
  catalogFromMeta,
  defaultWorkspace,
  sanitizeWorkspace,
} from './workspaceSession.js'
import {
  WORKSPACE_SAVE_DEBOUNCE_MS,
  clearWorkspaceSession,
  loadWorkspaceSession,
  saveWorkspaceSession,
} from './workspaceStore.js'
import {
  SCALABLE_STAT_KEYS,
  clampUpgrade,
  isCatalogHasteKey,
  itemStatsAtLevel,
  scaleTooltipLines,
} from './itemUpgradeStats.js'
import ParserTab from './ParserTab.jsx'
import { openParserStream } from './parserApi.js'
import { LiveStatusBar } from './LiveStatusBar.jsx'
import { OverlaysAlertsHub } from './OverlaysAlertsHub.jsx'
import { overlayRetargetRequests, overlayTargetKey } from './overlayView.js'
import { CreditsDialog, WhatsNewDialog } from './parserChrome.jsx'
import { WHATS_NEW_ID } from './parserView.js'
import {
  WORKSPACES,
  resolveTab,
  subtabIsActive,
  trioIsProminent,
  workspaceForTab,
} from './workspaces.js'
import { AskAiControl } from './askAi.jsx'
import {
  DashboardToasts,
  LevelingPanel,
  LootPanel,
  OverviewPanel,
  RaidsPanel,
  RecentlyConsidered,
} from './dashboardsView.jsx'
import { CompanionPanel, MapsPanel } from './companionView.jsx'
import { loadoutKey } from './companionView.js'
import { CurrenciesPanel } from './currenciesView.jsx'
import { bagCountsFromImport, characterFromInventoryFile, resolveActiveCharacter } from './currenciesView.js'
import { SyncBridge } from './SyncBridge.jsx'
import { SyncSettingsHost, SyncStatusIndicatorHost } from './SyncSettings.jsx'
import { ShortcutsDialog } from './shortcuts.jsx'
import { CHORD_MS, isTypingTarget, nextShortcut } from './shortcuts.js'
import { TitleBar } from './TitleBar.jsx'
import { CloseActionSettingHost } from './CloseActionSetting.jsx'
import { snapshotFromWorkspace } from './syncSettings.js'
import { simulatorRecalcDecision } from './simulatorClasses.js'
import { InventoryWatchStatus } from './inventoryImport.jsx'
import {
  acceptInventoryDrop,
  defaultInventorySelection,
  inventoryPanelState,
  shouldAutoImport,
  withChangedFile,
} from './inventoryImport.js'
import { CharacterPanel, OwnedBadge } from './characterView.jsx'
import { applySectionImport, clearSection, localSectionStamp, sectionUpdatedLabel } from './inventorySections.js'
import {
  createHoverTipSession,
  dismissHover,
  floatingDismissAction,
  startItemHover,
} from './hoverTip.js'
import {
  isOwnedName,
  ownedItemLevels,
  ownedNameSet,
  visibleSearchItems,
} from './characterView.js'
import { DAMAGE_DELAY_SORT, buildItemSearchParams, searchStatLabel } from './itemSearchQuery.js'
import { BisItemName, ItemActionMenu, WishPin } from './itemActionMenu.jsx'
import { RequirementsPanel, WishListPanel } from './requirementsView.jsx'
import {
  copiesFromImport,
  inventoryRuneCounts,
  isWished,
  toggleWish,
  wishNamesFor,
} from './requirementsView.js'
import { itemIsLore, namesMatch } from './itemNames.js'

function StanceArteNote({ classes }) {
  const [data, setData] = useState(null)
  useEffect(() => {
    let cancel = false
    fetch('/api/stances')
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => { if (!cancel) setData(body) })
      .catch(() => { if (!cancel) setData(null) })
    return () => { cancel = true }
  }, [])
  if (!data) return null
  const selected = new Set(classes || [])
  const rows = [...(data.kunark_stances || []), ...(data.kunark_invocations || []), ...(data.artes || [])]
    .filter((row) => !selected.size || (row.classes || []).some((name) => selected.has(name)))
  if (!rows.length) return null
  return (
    <details className="stance-arte-note" style={{ marginTop: '0.6rem' }}>
      <summary>Kunark stances, invocations, and Artes</summary>
      <p className="muted" style={{ fontSize: '0.82rem' }}>{data.rule} {data.note}</p>
      <ul style={{ margin: '0.3rem 0 0', paddingLeft: '1.1rem' }}>
        {rows.map((row) => (
          <li key={`${row.kind}-${row.name}`}>
            <strong>{row.name}</strong> ({row.kind}): {row.description}
          </li>
        ))}
      </ul>
      {data.reincarnation?.stat_softcap ? (
        <p className="muted" style={{ fontSize: '0.82rem' }}>{data.reincarnation.stat_softcap} {data.reincarnation.note}</p>
      ) : null}
    </details>
  )
}

const EMPTY_EQ = {}
const BUILDS_KEY = 'eq-legends-bis-saved-builds-v1'
const MAX_LEVEL = 55
const EMPTY_TIERS = ['', '', '']

function quitDesktopApp() {
  const desktop = typeof window !== 'undefined' ? window.eqDesktop : null
  if (desktop && typeof desktop.quit === 'function') {
    desktop.quit()
    return
  }
  try {
    window.close()
  } catch (_) {
    /* ignore */
  }
}

function slotLabel(slot) {
  if (slot === 'ANY1') return 'ANY1 (Any Slot)'
  if (slot === 'ANY2') return 'ANY2 (Any Slot)'
  return slot
}

function fmtStats(stats, keys) {
  if (!stats) return ''
  const parts = []
  for (const k of keys) {
    const v = stats[k]
    if (v === undefined || v === null || v === 0 || v === '') continue
    parts.push(`${k}:${Number.isInteger(v) ? v : Number(v)}`)
  }
  return parts.join(' · ')
}

const SHOW0 = ['AC','HP','MANA','END','STR','STA','AGI','DEX','WIS','INT','CHA','Haste','DMG','DLY','HP_REGEN','MANA_REGEN','END_REGEN']
const SHOW10 = SHOW0

const SHOW_UP = SHOW0


function isEqlwikiUrl(url) {
  const raw = String(url || '').trim()
  if (!/^https?:\/\//i.test(raw)) return false
  try {
    const host = new URL(raw).hostname.toLowerCase()
    return host === 'eqlwiki.com' || host === 'eqlwiki.org'
      || host.endsWith('.eqlwiki.com') || host.endsWith('.eqlwiki.org')
  } catch (_) {
    return false
  }
}

function eqlwikiItemUrl(name, detail) {
  const candidates = [detail?.url, detail?.sourceUrl, detail?.source]
  for (const c of candidates) {
    const s = String(c || '').trim()
    if (isEqlwikiUrl(s)) return s
  }
  const n = (name || '').trim()
  if (!n) return 'https://eqlwiki.com/'
  return `https://eqlwiki.com/${encodeURIComponent(n.replace(/ /g, '_'))}`
}

/** Already-confirmed menu choices (Known Loot, rewards) call this — no second prompt. */
function openEqlwikiNow(url) {
  const href = String(url || '').trim()
  if (!href) return
  window.open(href, '_blank', 'noopener,noreferrer')
}

function sameItemName(a, b) {
  return namesMatch(a, b)
}

function menuCoords(e, w = 220, h = 128) {
  const pad = 8
  const cx = typeof e?.clientX === 'number' ? e.clientX : 80
  const cy = typeof e?.clientY === 'number' ? e.clientY : 80
  let x = cx + pad
  let y = cy + pad
  if (typeof window !== 'undefined') {
    if (x + w > window.innerWidth - 8) x = Math.max(8, cx - w - pad)
    if (y + h > window.innerHeight - 8) y = Math.max(8, window.innerHeight - h - 8)
  }
  if (x < 8) x = 8
  if (y < 8) y = 8
  return { x, y }
}

const STAT_DISPLAY_ORDER = [
  'AC', 'HP', 'MANA', 'END', 'STR', 'STA', 'AGI', 'DEX', 'WIS', 'INT', 'CHA',
  'Haste', 'DMG', 'DLY', 'ATK', 'HP_REGEN', 'MANA_REGEN', 'END_REGEN',
  'SVF', 'SVC', 'SVM', 'SVP', 'SVD', 'SVV', 'FIRE_DMG', 'COLD_DMG',
]

/** Every key actually present on the item — never fills in missing stats. */
function statEntries(stats) {
  if (!stats || typeof stats !== 'object') return []
  const keys = Object.keys(stats).filter((k) => {
    const v = stats[k]
    return v !== undefined && v !== null && v !== ''
  })
  const rank = new Map(STAT_DISPLAY_ORDER.map((k, i) => [k, i]))
  keys.sort((a, b) => {
    const ra = rank.has(a) ? rank.get(a) : 1000
    const rb = rank.has(b) ? rank.get(b) : 1000
    if (ra !== rb) return ra - rb
    return a.localeCompare(b)
  })
  return keys.map((key) => ({ key, value: stats[key] }))
}

function formatStatValue(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return String(v)
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000)
}

function StatChipGrid({ entries, ratio }) {
  if (!entries.length && ratio == null) return null
  return (
    <div className="item-stat-grid">
      {entries.map((e) => (
        <span key={e.key} className="item-stat-chip">{e.key} {formatStatValue(e.value)}</span>
      ))}
      {ratio != null ? (
        <span className="item-stat-chip">Ratio {Number(ratio).toFixed(4)}</span>
      ) : null}
    </div>
  )
}

function ItemStatsDetail({ item, upgrade, onUpgrade, sliderId }) {
  if (!item || item._loading) return null
  const showSlider = itemShowsUpgradeSlider(item)
  if (showSlider) {
    const stats = itemStatsAtLevel(item, upgrade)
    const entries = statEntries(stats)
    const ratio = itemRatioAtLevel(item, upgrade)
    return (
      <div className="item-stats-detail">
        <div className="quest-reward-upgrade">
          <label htmlFor={sliderId}>Compare at +{clampUpgrade(upgrade)}</label>
          <input
            id={sliderId}
            type="range"
            min={0}
            max={11}
            value={clampUpgrade(upgrade)}
            onChange={(e) => onUpgrade(clampUpgrade(e.target.value))}
            onClick={(e) => e.stopPropagation()}
          />
          <span className="muted">+{clampUpgrade(upgrade)}</span>
        </div>
        <div className="muted item-stats-caption">All catalog stats at +{clampUpgrade(upgrade)} (Compare at +{clampUpgrade(upgrade)})</div>
        {entries.length || ratio != null ? (
          <StatChipGrid entries={entries} ratio={ratio} />
        ) : (
          <p className="muted" style={{ fontSize: '0.78rem', margin: '0.35rem 0 0' }}>No catalog stats at this upgrade.</p>
        )}
      </div>
    )
  }
  const s0 = statEntries(item.stats_plus0)
  const s10 = statEntries(item.stats_plus10)
  let same = false
  try {
    same = JSON.stringify(item.stats_plus0 || {}) === JSON.stringify(item.stats_plus10 || {})
  } catch (_) {
    same = false
  }
  return (
    <div className="item-stats-detail">
      <div className="muted item-stats-caption">All catalog stats</div>
      <div className="stats-line">+0</div>
      {s0.length ? (
        <StatChipGrid entries={s0} />
      ) : (
        <p className="muted" style={{ fontSize: '0.78rem', margin: '0.25rem 0 0' }}>No +0 catalog stats.</p>
      )}
      {!same ? (
        <>
          <div className="stats-line">+10</div>
          {s10.length ? (
            <StatChipGrid entries={s10} />
          ) : (
            <p className="muted" style={{ fontSize: '0.78rem', margin: '0.25rem 0 0' }}>No +10 catalog stats.</p>
          )}
        </>
      ) : null}
    </div>
  )
}

function WikiConfirmMenu({ menu, onOpen, onCancel }) {
  if (!menu?.url) return null
  return (
    <div
      className="mob-drop-menu wiki-confirm-menu"
      style={{ left: menu.x, top: menu.y }}
      role="menu"
      aria-label="Confirm eqlwiki"
    >
      {menu.title ? <div className="mob-drop-menu-title">{menu.title}</div> : null}
      <button type="button" role="menuitem" className="mob-drop-menu-item" onClick={onOpen}>
        Open eqlwiki
      </button>
      <button type="button" role="menuitem" className="mob-drop-menu-item" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}

/** Plain eqlwiki jumps confirm first. Non-eqlwiki external links stay direct. */
function MaybeWikiLink({ href, children, onConfirmWiki, title, className }) {
  const url = String(href || '').trim()
  if (!url) return null
  if (isEqlwikiUrl(url) && typeof onConfirmWiki === 'function') {
    return (
      <button
        type="button"
        className={className || 'zone-link'}
        onClick={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onConfirmWiki(url, e, { title: title || 'eqlwiki' })
        }}
      >
        {children}
      </button>
    )
  }
  return (
    <a href={url} target="_blank" rel="noreferrer">{children}</a>
  )
}

function sourceConflictText(row) {
  if (!row) return ''
  const listed = Array.isArray(row.source_conflicts)
    ? row.source_conflicts.map((line) => String(line || '').trim()).filter(Boolean)
    : []
  if (listed.length) return listed.join(' ')
  const notes = String(row.reviewNotes || '')
  const at = notes.indexOf('CONFLICT:')
  return at >= 0 ? notes.slice(at).trim() : ''
}

function formatDamageDelayRatio(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return ''
  const text = String(value)
  if (/^-?\d+\.\d{3,}$/.test(text)) return text
  return n.toFixed(2)
}

/** Hover preview text from item-detail payload — never invents stats.
 * Raw tooltip lines are the +0 item, so the preview says so. */
function itemDetailTipText(detail) {
  if (!detail) return 'Loading…'
  const lines = detail.tooltipLines || []
  if (Array.isArray(lines) && lines.length) return ['+0', ...lines.slice(0, 24)].join('\n')
  const parts = []
  const s0 = fmtStats(detail.stats_plus0, SHOW0)
  const s10 = fmtStats(detail.stats_plus10, SHOW_UP)
  if (s0) parts.push(`+0  ${s0}`)
  if (s10 && s10 !== s0) parts.push(`+10 ${s10}`)
  if (detail.classes_str) parts.push(detail.classes_str)
  const slots = (detail.slots || []).join(', ') || detail.slot || ''
  if (slots) parts.push(slots)
  if (detail.description) parts.push(String(detail.description).slice(0, 280))
  if (detail.zone) parts.push(`Zone: ${detail.zone}`)
  return parts.join('\n') || 'No parsed stats yet — open Item Search or eqlwiki for details.'
}
const SHOW_REWARD = [
  'AC', 'HP', 'MANA', 'END', 'STR', 'STA', 'AGI', 'DEX', 'WIS', 'INT', 'CHA',
  'Haste', 'DMG', 'DLY', 'ATK', 'HP_REGEN', 'MANA_REGEN', 'END_REGEN',
  'SVF', 'SVC', 'SVM', 'SVP', 'SVD',
]

const UPGRADE_LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]

function enchantTag(level) {
  if (level == null || level === '') return ''
  return ` +${clampUpgrade(level)}`
}

/** Worn enchant vs BiS/suggested upgrade from suggestions payload (equipment_compare fallback). */
function suggestionEnchantPair(s, payload) {
  const cmp = (payload?.equipment_compare || []).find((r) => r.slot === s.slot)
  let current = s?.current_upgrade
  if (current == null) current = cmp?.worn?.upgrade
  let suggested = s?.suggested_upgrade
  if (suggested == null) suggested = cmp?.suggested_upgrade
  if (suggested == null) suggested = payload?.bis_summary?.upgrade
  if (suggested == null) suggested = 10
  return {
    current: current == null || current === '' ? null : clampUpgrade(current),
    suggested: clampUpgrade(suggested),
  }
}

function itemIsEquipable(detail) {
  if (!detail) return false
  const slots = Array.isArray(detail.slots) ? detail.slots.filter(Boolean) : []
  const slot = String(detail.slot || '').trim()
  if (slots.length) return true
  if (slot && !/non-?equip/i.test(slot)) return true
  return false
}

function itemHasUpgradeableStats(detail) {
  if (!detail) return false
  const s0 = detail.stats_plus0 || {}
  if (!s0 || typeof s0 !== 'object' || !Object.keys(s0).length) return false
  const hasScalable = Object.keys(s0).some((k) => SCALABLE_STAT_KEYS.has(k) || k === 'DMG' || isCatalogHasteKey(k))
  if (hasScalable) return true
  const s10 = detail.stats_plus10 || {}
  try {
    return JSON.stringify(s0) !== JSON.stringify(s10)
  } catch (_) {
    return false
  }
}

function itemShowsUpgradeSlider(detail) {
  return itemIsEquipable(detail) && itemHasUpgradeableStats(detail)
}

function itemRatioAtLevel(item, level) {
  if (!item) return null
  const stats = itemStatsAtLevel(item, level)
  const dmg = Number(stats?.DMG)
  const dly = Number(stats?.DLY)
  if (Number.isFinite(dmg) && Number.isFinite(dly) && dly) return dmg / dly
  const lvl = clampUpgrade(level)
  if (lvl >= 10 && item.ratio_plus10 != null) return Number(item.ratio_plus10)
  if (lvl === 0 && item.ratio_plus0 != null) return Number(item.ratio_plus0)
  return null
}

function upgradesFromImportHints(equipmentMap, hints, wornRows) {
  const out = {}
  const hintMap = hints || {}
  const wornBySlot = {}
  for (const row of wornRows || []) {
    const slot = row?.planner_slot
    if (slot && row.upgrade_from_name != null && row.upgrade_from_name !== '') {
      wornBySlot[slot] = clampUpgrade(row.upgrade_from_name)
    }
  }
  for (const slot of Object.keys(equipmentMap || {})) {
    if (hintMap[slot] != null && hintMap[slot] !== '') {
      out[slot] = clampUpgrade(hintMap[slot])
    } else if (wornBySlot[slot] != null) {
      out[slot] = wornBySlot[slot]
    } else {
      out[slot] = 0
    }
  }
  return out
}

function SlotUpgradeSelect({ value, onChange, title }) {
  return (
    <select
      className="slot-upgrade-select"
      value={clampUpgrade(value)}
      title={title || 'Enchant level +0…+11'}
      aria-label={title || 'Enchant level'}
      onChange={(e) => onChange(clampUpgrade(e.target.value))}
      onClick={(e) => e.stopPropagation()}
    >
      {UPGRADE_LEVELS.map((n) => (
        <option key={n} value={n}>+{n}</option>
      ))}
    </select>
  )
}

const DELTA_KEYS = [
  'AC', 'HP', 'MANA', 'END', 'STR', 'STA', 'AGI', 'DEX', 'WIS', 'INT', 'CHA',
  'Haste', 'DMG', 'DLY', 'HP_REGEN', 'MANA_REGEN', 'END_REGEN',
  'SVF', 'SVC', 'SVM', 'SVP', 'SVD',
]

function hideImg(e) {
  e.target.style.display = 'none'
}

/** Prefer tip to the right of the cursor; clamp into the viewport. */
function tipCoordsFromPointer(e, tipW = 320, tipH = 220) {
  const pad = 22
  const cx = e?.clientX
  const cy = e?.clientY
  const rect = e?.currentTarget?.getBoundingClientRect?.()
  let x = (typeof cx === 'number' && cx > 0 ? cx : (rect ? rect.right : 0)) + pad
  let y = typeof cy === 'number' && cy > 0 ? cy - 8 : (rect ? rect.top : 0)
  if (x + tipW > window.innerWidth - 8) {
    x = Math.max(8, (typeof cx === 'number' && cx > 0 ? cx : x) - tipW - pad)
  }
  if (y + tipH > window.innerHeight - 8) {
    y = Math.max(8, window.innerHeight - tipH - 8)
  }
  if (y < 8) y = 8
  if (x < 8) x = 8
  return { x, y }
}

/**
 * Catalog item name: hover stats card + click Item Search / eqlwiki menu.
 * Shared by Mobs Known Loot, Upgrade Priority, and Quest Hub rewards. No native title / hint chip.
 */
function CatalogItemName({
  name,
  label,
  className = 'zone-link',
  allowWiki = true,
  preview,
  openMenu,
  moveTip,
  hideTip,
  menuOpen,
  hoverTimerRef,
}) {
  const item = (name || '').trim()
  const shown = (label || item).trim()
  if (!item) return null
  return (
    <button
      type="button"
      className={className}
      data-item-tip-trigger="1"
      onMouseEnter={(e) => preview(item, e)}
      onMouseMove={(e) => {
        if (menuOpen) return
        moveTip(e)
      }}
      onMouseLeave={() => {
        if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
        hideTip()
      }}
      onClick={(e) => openMenu(item, e, { allowWiki })}
    >
      {shown}
    </button>
  )
}

/** User-facing BiS reason — hide DW/ratio formulas from UI (API still has full why). */
function displayWhy(itemOrWhy) {
  if (itemOrWhy && typeof itemOrWhy === 'object') {
    if (itemOrWhy.why_ui) return String(itemOrWhy.why_ui)
    return displayWhy(itemOrWhy.why)
  }
  if (!itemOrWhy) return ''
  const w = String(itemOrWhy)
  if (/HandMod|DWChance\s*=|Skill\s*\/\s*400|DB\s*=|min\(DLY|eqlwiki Game_Mechanics|working Legends model|expected-dmg|DW main score|DW offhand|2H occupies|best DW pair/i.test(w)) {
    if (/2H occupies/i.test(w)) return 'Two-handed weapon (occupies both hands)'
    if (/DW offhand|offhand with/i.test(w)) return 'Dual-wield offhand'
    if (/DW main|dual.?wield|best DW pair/i.test(w)) return 'Best dual-wield pair'
    if (/2H expected|best 2H|two.?hand/i.test(w)) return 'Best two-handed weapon'
    if (/best ratio/i.test(w)) return 'Best weapon ratio'
    return 'Weapon pick'
  }
  if (/best ratio/i.test(w)) return 'Best weapon ratio'
  // Drop softcap plumbing tags from the visible line
  return w
    .replace(/;\s*AC→softcap/gi, '')
    .replace(/;\s*past AC softcap/gi, '')
    .replace(/;\s*AC softcap-aware/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function ItemIcon({ name, className = 'item-icon' }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(Boolean(name))
  const tries = useRef(0)

  useEffect(() => {
    if (!name) return undefined
    let cancelled = false
    tries.current = 0
    setFailed(false)
    setLoading(true)
    setSrc('')

    const paint = (bust = false) => {
      const base = itemImageUrl(name)
      setSrc(bust ? `${base}&_=${Date.now()}` : base)
      setFailed(false)
      setLoading(false)
    }

    const load = async () => {
      try {
        await ensureItemImage(name)
        if (cancelled) return
        paint()
      } catch (_) {
        if (cancelled) return
        // One retry after a short delay (wiki/network race on first BiS paint).
        if (tries.current < 1) {
          tries.current += 1
          await new Promise((r) => setTimeout(r, 450))
          if (cancelled) return
          try {
            await ensureItemImage(name)
            if (cancelled) return
            paint()
            return
          } catch (__) {
            /* fall through — GET also fetches/serves */
          }
        }
        // Soft-fallback: still try the GET endpoint (it runs ensure server-side).
        if (!cancelled) paint()
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [name])

  if (!name) return null
  if (failed) {
    return <span className={`${className} item-icon-placeholder`} title="No image" aria-hidden />
  }
  if (loading || !src) {
    return <span className={`${className} item-icon-placeholder`} title="Loading image…" aria-hidden />
  }
  return (
    <img
      className={className}
      src={src}
      alt=""
      onError={() => {
        // File existed at ensure time but GET failed — one more ensure then give up.
        if (tries.current >= 3) {
          setFailed(true)
          return
        }
        tries.current += 1
        ensureItemImage(name)
          .then(() => setSrc(`${itemImageUrl(name)}&_=${Date.now()}`))
          .catch(() => {
            // Last chance: bust cache on GET without ensure JSON.
            if (tries.current >= 3) setFailed(true)
            else setSrc(`${itemImageUrl(name)}&_=${Date.now()}&retry=${tries.current}`)
          })
      }}
    />
  )
}

function padTier(arr) {
  const next = Array.isArray(arr) ? [...arr] : []
  while (next.length < 3) next.push('')
  return next.slice(0, 3).map((v) => (v == null ? '' : String(v)))
}

function nonemptyStats(arr) {
  return padTier(arr).filter((s) => s && String(s).trim())
}

function computeStatDeltas(wornStats, bisStats) {
  const out = []
  for (const k of DELTA_KEYS) {
    const a = Number((wornStats && wornStats[k]) || 0)
    const b = Number((bisStats && bisStats[k]) || 0)
    const d = b - a
    if (Math.abs(d) < 1e-9) continue
    out.push({ stat: k, worn: a, bis: b, delta: d })
  }
  return out
}

function formatSignedDelta(d) {
  const n = d.delta
  const shown = Number.isInteger(n) ? n : Math.round(n * 10) / 10
  const sign = shown > 0 ? '+' : ''
  return `${d.stat} ${sign}${shown}`
}

function loadBuilds() {
  try {
    const raw = localStorage.getItem(BUILDS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch (_) {
    return []
  }
}

function persistBuilds(builds) {
  localStorage.setItem(BUILDS_KEY, JSON.stringify(builds))
}

function itemTipStatsText(item, upgrade) {
  if (!item) return ''
  const stats = item.stats_at_upgrade || item.stats_plus10 || item.stats_plus0
  const whyLine = displayWhy(item)
  const tipParts = [
    item.haste ? `Haste +${item.haste}% (highest item only; stacks with spell haste)` : null,
    (item.ratio_at_upgrade != null || item.ratio_plus10 != null)
      ? `Ratio@+${upgrade} ${Number(item.ratio_at_upgrade ?? item.ratio_plus10).toFixed(4)}`
      : null,
    fmtStats(stats, SHOW_UP) || null,
    item.zone ? `Zone: ${item.zone}` : null,
    whyLine || null,
  ].filter(Boolean)
  return tipParts.join('\n')
}

function tipCoordsRightOfCursor(e, tipW = 320, tipH = 220) {
  /** Always prefer the tip to the right of the cursor (buff / item tips). */
  const pad = 18
  const cx = typeof e?.clientX === 'number' ? e.clientX : 0
  const cy = typeof e?.clientY === 'number' ? e.clientY : 0
  let x = cx + pad
  let y = cy - 12
  if (x + tipW > window.innerWidth - 8) {
    x = Math.max(8, window.innerWidth - tipW - 8)
  }
  if (y + tipH > window.innerHeight - 8) {
    y = Math.max(8, window.innerHeight - tipH - 8)
  }
  if (y < 8) y = 8
  if (x < 8) x = 8
  return { x, y }
}

function BuffIcon({ icon, name, className = 'buff-icon' }) {
  const [src, setSrc] = useState(icon ? spellIconUrl(icon) : '')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setSrc(icon ? spellIconUrl(icon) : '')
    setFailed(false)
  }, [icon])
  if (!icon || failed || !src) {
    return <span className={`${className} buff-icon-placeholder`} title={name || ''} aria-hidden="true" />
  }
  return (
    <img
      className={className}
      src={src}
      alt=""
      width={32}
      height={32}
      onError={() => setFailed(true)}
    />
  )
}

function buffTipText(buff) {
  if (buff?.hover_text) return buff.hover_text
  const parts = []
  if (buff?.tooltip) parts.push(buff.tooltip)
  const effects = buff?.effects || {}
  const lines = Object.entries(effects)
    .filter(([, v]) => Number(v) !== 0)
    .map(([k, v]) => {
      const n = Number(v)
      if (k === 'HASTE') return `Haste +${n}%`
      return `${k} ${n > 0 ? '+' : ''}${n}`
    })
  if (lines.length) parts.push(`Effects:\n${lines.map((l) => `  ${l}`).join('\n')}`)
  const meta = []
  if (buff?.classes?.length) meta.push(buff.classes.join(', '))
  if (buff?.level != null) meta.push(`L${buff.level}`)
  if (meta.length) parts.push(meta.join(' · '))
  return parts.join('\n\n') || 'No buff details in catalog.'
}

function CastBuffsIconStrip({ castBuffs, onShowTip, onMoveTip, onHideTip }) {
  if (!castBuffs || castBuffs.mode === 'off') return null
  const buffs = castBuffs.active || []
  if (!buffs.length) {
    return (
      <div className="cast-buff-strip">
        <span className="muted" style={{ fontSize: '0.8rem' }}>
          Quick Buff: no spells castable for this trio at L{castBuffs.character_level ?? '—'}.
        </span>
      </div>
    )
  }
  return (
    <div className="cast-buff-strip" aria-label="Active cast buffs">
      {buffs.map((b) => {
        const show = (e) => {
          const { x, y } = tipCoordsRightOfCursor(e)
          onShowTip({
            name: b.name,
            statsText: buffTipText(b),
            x,
            y,
            image: b.icon_url || spellIconUrl(b.icon),
            icon: b.icon,
            kind: 'buff',
          })
        }
        return (
          <button
            type="button"
            className="cast-buff-icon-btn"
            key={b.id}
            title={b.name}
            aria-label={b.name}
            data-item-tip-trigger="1"
            onMouseEnter={show}
            onMouseMove={show}
            onFocus={show}
            onMouseLeave={onHideTip}
            onBlur={onHideTip}
          >
            <BuffIcon icon={b.icon} name={b.name} className="buff-icon buff-icon-lg" />
          </button>
        )
      })}
    </div>
  )
}

function AltRow({ a, upgrade, owned, onShowTip, onMoveTip, onHideTip, onOpenMenu, wish, onWish }) {
  const statsText = itemTipStatsText(a, upgrade)
  const show = (e) => {
    const { x, y } = tipCoordsFromPointer(e)
    onShowTip({
      name: a.name,
      statsText,
      x,
      y,
      image: itemImageUrl(a.name),
    })
  }
  return (
    <li className="alt-row">
      <span
        className="alt-name-wrap"
        data-item-tip-trigger="1"
        tabIndex={0}
        onMouseEnter={show}
        onMouseMove={onMoveTip}
        onFocus={show}
        onMouseLeave={onHideTip}
        onBlur={onHideTip}
      >
        <ItemIcon name={a.name} />
        <BisItemName
          name={a.name}
          className="alt-name zone-link"
          onHover={show}
          onMove={onMoveTip}
          onLeave={onHideTip}
          onOpenMenu={onOpenMenu}
        />
        <OwnedBadge owned={owned} />
        <WishPin name={a.name} pinned={wish} onToggle={onWish} />
      </span>
      {a.haste ? <span className="muted"> (haste +{a.haste}%)</span> : null}
      {(a.ratio_at_upgrade != null || a.ratio_plus10 != null) ? (
        <span className="muted"> · r@+{upgrade} {Number(a.ratio_at_upgrade ?? a.ratio_plus10).toFixed(3)}</span>
      ) : null}
    </li>
  )
}

function ZoneModal({ detail, onClose, onConfirmWiki }) {
  if (!detail) return null
  const ov = detail.overview || {}
  const drops = detail.drop_mobs || []
  const keys = detail.access_keys || ov.access_keys || []
  const walks = detail.walkthrough_urls || ov.walkthrough_urls || []
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2>{detail.zone || 'Zone'} {detail.found === false ? '(not in research)' : ''}</h2>
        {detail.message ? <p className="warn-box">{detail.message}</p> : null}
        {ov.brief ? <p>{ov.brief}</p> : null}
        <p className="muted">
          Level requirement: {ov.level_requirement || '—'}
        </p>
        {keys.length > 0 && (
          <div style={{ marginBottom: '0.75rem' }}>
            <strong>Access keys</strong>
            <ul className="mob-list">
              {keys.map((k, i) => {
                if (typeof k === 'string') return <li key={i}>{k}</li>
                return (
                  <li key={i}>
                    {k.name || k.key || JSON.stringify(k)}
                    {k.required ? ' (required)' : ''}
                    {k.walkthrough_url ? (
                      <>
                        {' — '}
                        <MaybeWikiLink href={k.walkthrough_url} onConfirmWiki={onConfirmWiki} title="walkthrough">
                          walkthrough
                        </MaybeWikiLink>
                      </>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {walks.length > 0 && (
          <div style={{ marginBottom: '0.75rem' }}>
            <strong>Walkthroughs</strong>
            <ul className="mob-list">
              {walks.map((u, i) => {
                const url = typeof u === 'string' ? u : (u.url || '')
                const label = typeof u === 'string' ? u : (u.label || u.title || url)
                return (
                  <li key={i}>
                    {url ? (
                      <MaybeWikiLink href={url} onConfirmWiki={onConfirmWiki} title={label}>
                        {label}
                      </MaybeWikiLink>
                    ) : label}
                  </li>
                )
              })}
            </ul>
          </div>
        )}
        {detail.map_url ? (
          <p>
            <MaybeWikiLink href={detail.map_url} onConfirmWiki={onConfirmWiki} title="Zone map">
              Zone map
            </MaybeWikiLink>
            <span className="muted"> (spawn markers only when research has coords)</span>
          </p>
        ) : (
          <p className="muted">No map URL in zone-research.</p>
        )}
        <h3 style={{ fontSize: '0.95rem', color: 'var(--accent)' }}>Drop mobs</h3>
        {drops.length === 0 ? (
          <p className="muted">No drop mobs listed on this item.</p>
        ) : (
          <ul className="mob-list">
            {drops.map((m) => (
              <li key={m.name}>
                <strong>{m.name}</strong>
                {m.level != null && m.level !== '' ? ` · L${m.level}` : ' · level unknown'}
                {' · '}
                {m.spawn_known ? (m.spawn_notes || 'spawn known') : (
                  <span className="spawn-unknown">{m.spawn_notes || 'mob location unknown'}</span>
                )}
                {String(m.spawn_notes || '').includes('CONFLICT') ? (
                  <div className="source-conflict" data-testid="source-conflict">Source conflict</div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <div className="modal-actions">
          <button type="button" className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

function HelpModal({ markdown, onClose }) {
  if (markdown == null) return null
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <h2>Inventory import help</h2>
        <div className="help-md">{markdown || '(no help text found)'}</div>
        <div className="modal-actions">
          <button type="button" className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}

function TierSelects({ label, values, options, onChange }) {
  const vals = padTier(values)
  return (
    <div className="priority-tier">
      <div className="priority-tier-label">{label}</div>
      <div className="priority-tier-selects">
        {[0, 1, 2].map((i) => (
          <select
            key={i}
            value={vals[i] || ''}
            onChange={(e) => onChange(i, e.target.value)}
          >
            <option value="">—</option>
            {options.map((p) => (
              <option key={p.key} value={p.key}>{p.label}</option>
            ))}
          </select>
        ))}
      </div>
    </div>
  )
}

export default function App() {
  const [meta, setMeta] = useState(null)
  const [tab, setTab] = useState('overview')
  const [alertsPane, setAlertsPane] = useState('overlays')
  const [classes, setClasses] = useState([])
  const [mode, setMode] = useState('priority')
  const [primaryStats, setPrimaryStats] = useState(() => [...EMPTY_TIERS])
  const [secondaryStats, setSecondaryStats] = useState(() => [...EMPTY_TIERS])
  const [tertiaryStats, setTertiaryStats] = useState(() => [...EMPTY_TIERS])
  const [maximizeHpRegen, setMaximizeHpRegen] = useState(false)
  const [upgrade, setUpgrade] = useState(10)
  const [wornUpgrades, setWornUpgrades] = useState({})
  const [bisUpgrades, setBisUpgrades] = useState({})
  const [preferRanged, setPreferRanged] = useState(true)
  const [bis, setBis] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [race, setRace] = useState('Human')
  const [characterLevel, setCharacterLevel] = useState(MAX_LEVEL)
  const [castBuffsMode, setCastBuffsMode] = useState('off') // off | quick
  const [assumeMaxAas, setAssumeMaxAas] = useState(true)
  const [equipment, setEquipment] = useState(EMPTY_EQ)
  const [slotItems, setSlotItems] = useState({})
  const [bisOverrides, setBisOverrides] = useState({})
  const [sim, setSim] = useState(null)
  const [exportMsg, setExportMsg] = useState('')

  const [zoneDetail, setZoneDetail] = useState(null)
  const [helpMd, setHelpMd] = useState(null)
  const [suggestions, setSuggestions] = useState(null)
  const [importMsg, setImportMsg] = useState('')
  const [importMeta, setImportMeta] = useState(null)
  const [replaceInventory, setReplaceInventory] = useState(false)
  const replaceInventoryRef = useRef(false)
  replaceInventoryRef.current = replaceInventory
  const [ownedOnly, setOwnedOnly] = useState(false)
  const [uiSettings, setUiSettings] = useState(() => loadUiSettings())
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [appHelpOpen, setAppHelpOpen] = useState(false)
  const [creditsOpen, setCreditsOpen] = useState(false)
  const [whatsNewOpen, setWhatsNewOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [parserLogPath, setParserLogPath] = useState('')
  const [parserMergePets, setParserMergePets] = useState(true)
  const [parserFightId, setParserFightId] = useState(null)
  const [parserSummary, setParserSummary] = useState(null)
  const [parserBusy, setParserBusy] = useState(false)
  const [parserGroupCollapsed, setParserGroupCollapsed] = useState(false)
  const [currencyCharacter, setCurrencyCharacter] = useState('')
  const [wishByCharacter, setWishByCharacter] = useState({})
  const [upgradeProgressByCharacter, setUpgradeProgressByCharacter] = useState({})
  const [upgradeTierByCharacter, setUpgradeTierByCharacter] = useState({})
  const [posManualByCharacter, setPosManualByCharacter] = useState({})
  const [posIgnoredByCharacter, setPosIgnoredByCharacter] = useState({})
  const [posGoalClasses, setPosGoalClasses] = useState([])
  const [achievementsByCharacter, setAchievementsByCharacter] = useState({})
  const [requirementsPane, setRequirementsPane] = useState('upgrades')
  const [requirementsPlan, setRequirementsPlan] = useState(null)
  const [posView, setPosView] = useState(null)
  const [requirementsSortScore, setRequirementsSortScore] = useState(false)
  const [currencyView, setCurrencyView] = useState(null)
  const [currencyStatus, setCurrencyStatus] = useState('idle')
  const [whatsNewSeenId, setWhatsNewSeenId] = useState('')
  const [loadJobs, setLoadJobs] = useState([])
  const loadJobsRef = useRef([])
  const [eqInstallFolder, setEqInstallFolder] = useState('')
  const [eqInventoryInfo, setEqInventoryInfo] = useState(null)
  const [autoImport, setAutoImport] = useState(true)
  const [inventoryFiles, setInventoryFiles] = useState([])
  const [inventoryCharacterName, setInventoryCharacterName] = useState('')
  const [importedAt, setImportedAt] = useState(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [inventoryDropActive, setInventoryDropActive] = useState(false)
  const autoImportRef = useRef(true)
  const inventoryCharacterRef = useRef('')
  const inventoryFilesRef = useRef([])
  const eqInstallFolderRef = useRef('')
  const importingPathRef = useRef('')
  const applyInventoryTextRef = useRef(null)
  const importMetaRef = useRef(null)
  const inventoryLoadRef = useRef('')
  const [bagsQ, setBagsQ] = useState('')
  const [bagsLoc, setBagsLoc] = useState('')
  const [questQ, setQuestQ] = useState('')
  const [questResults, setQuestResults] = useState(null)
  const [questLoading, setQuestLoading] = useState(false)
  const [questDetail, setQuestDetail] = useState(null)
  const [questDetailLoading, setQuestDetailLoading] = useState(false)
  const [questDetailError, setQuestDetailError] = useState('')
  const [selectedQuestName, setSelectedQuestName] = useState('')
  const [questListCollapsed, setQuestListCollapsed] = useState(false)
  const [questRewardUpgrade, setQuestRewardUpgrade] = useState(0)
  const [mobQ, setMobQ] = useState('')
  const [mobKind, setMobKind] = useState('all')
  const [mobEra, setMobEra] = useState('all')
  const [mobResults, setMobResults] = useState(null)
  const [mobLoading, setMobLoading] = useState(false)
  const [mobDetail, setMobDetail] = useState(null)
  const [mobDetailLoading, setMobDetailLoading] = useState(false)
  const [mobDetailError, setMobDetailError] = useState('')
  const [selectedMobName, setSelectedMobName] = useState('')
  const [mobListCollapsed, setMobListCollapsed] = useState(false)

  const [builds, setBuilds] = useState(() => loadBuilds())
  const [buildName, setBuildName] = useState('')
  const [selectedBuildId, setSelectedBuildId] = useState('')

  const [searchQ, setSearchQ] = useState('')
  const [searchSlot, setSearchSlot] = useState('')
  const [searchType, setSearchType] = useState('')
  const [searchClass, setSearchClass] = useState('')
  const [searchClasses, setSearchClasses] = useState(['', '', ''])
  const [searchClassMatch, setSearchClassMatch] = useState('any')
  const [searchCompareLevel, setSearchCompareLevel] = useState(0)
  const [searchStat, setSearchStat] = useState('')
  const [searchStatMin, setSearchStatMin] = useState('')
  const [searchSort1, setSearchSort1] = useState('')
  const [searchSort1Dir, setSearchSort1Dir] = useState('desc')
  const [searchSort2, setSearchSort2] = useState('')
  const [searchSort2Dir, setSearchSort2Dir] = useState('desc')
  const [searchSort3, setSearchSort3] = useState('')
  const [searchSort3Dir, setSearchSort3Dir] = useState('desc')
  const [searchRatioMin, setSearchRatioMin] = useState('')
  const [characterCollapsed, setCharacterCollapsed] = useState({})
  const [searchResults, setSearchResults] = useState(null)
  const [searchLoading, setSearchLoading] = useState(false)
  const [itemDetail, setItemDetail] = useState(null)
  const [searchItemUpgrade, setSearchItemUpgrade] = useState(0)
  const [hoverTip, setHoverTip] = useState(null)
  const hoverTipClearRef = useRef(null)
  const hoverSessionRef = useRef(null)
  if (!hoverSessionRef.current) hoverSessionRef.current = createHoverTipSession()
  const hoverHandleRef = useRef(null)
  const hoverTipRef = useRef(null)
  const dropItemMenuRef = useRef(null)
  const [dropItemMenu, setDropItemMenu] = useState(null)
  const [wikiConfirm, setWikiConfirm] = useState(null)
  const wikiConfirmRef = useRef(null)
  const itemDetailSeqRef = useRef(0)
  const mobDetailSeqRef = useRef(0)
  const questDetailSeqRef = useRef(0)
  const searchSelectedAtRef = useRef(0)
  const itemDetailPanelRef = useRef(null)
  const dropItemCacheRef = useRef(new Map())
  const dropHoverTimerRef = useRef(null)
  const dropHoverSeqRef = useRef(0)
  const skipStatDefaultsForKeyRef = useRef(null)
  const restoredBisOverridesRef = useRef(undefined)
  const pendingSearchUpgradeRef = useRef(null)
  const searchUpgradeItemRef = useRef('')
  const searchRestoreNameRef = useRef('')
  const sessionReadyRef = useRef(false)
  const bisRunEpochRef = useRef(0)
  const workspaceSnapshotRef = useRef(null)
  const overlayTargetRef = useRef(null)
  const [sessionReady, setSessionReady] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const ensuredImagesRef = useRef(new Set())

  const priorityStat = nonemptyStats(primaryStats)[0] || 'INT'

  const showHoverTip = useCallback((tip) => {
    const session = hoverSessionRef.current
    const gen = tip && tip.gen != null ? tip.gen : session.arm()
    if (!session.isCurrent(gen)) return
    if (hoverTipClearRef.current) {
      clearTimeout(hoverTipClearRef.current)
      hoverTipClearRef.current = null
    }
    setHoverTip(tip)
    // Item icons only — buff tips already carry icon_url / kind:'buff'.
    if (tip?.kind === 'buff' || tip?.skipItemImage) return
    if (tip?.name && !ensuredImagesRef.current.has(tip.name)) {
      ensuredImagesRef.current.add(tip.name)
      ensureItemImage(tip.name)
        .then(() => {
          if (!hoverSessionRef.current.isCurrent(gen)) return
          setHoverTip((t) =>
            t && t.name === tip.name
              ? { ...t, image: `${itemImageUrl(tip.name)}&_=${Date.now()}` }
              : t
          )
        })
        .catch(() => {})
    }
  }, [])

  const moveHoverTip = useCallback((e) => {
    const { x, y } = tipCoordsFromPointer(e)
    setHoverTip((t) => (t ? { ...t, x, y } : t))
  }, [])

  const hideHoverTip = useCallback((reason) => {
    // React passes the event into onMouseLeave / onBlur. Only named reasons count.
    const why = typeof reason === 'string' ? reason : 'pointerleave'
    if (hoverHandleRef.current) {
      const handle = hoverHandleRef.current
      hoverHandleRef.current = null
      handle.cancel()
    } else {
      dismissHover(hoverSessionRef.current, why)
    }
    if (hoverTipClearRef.current) {
      clearTimeout(hoverTipClearRef.current)
      hoverTipClearRef.current = null
    }
    setHoverTip(null)
  }, [])

  const openItemInSearch = useCallback(async (itemName) => {
    const name = (itemName || '').trim()
    if (!name) return
    const seq = ++itemDetailSeqRef.current
    setDropItemMenu(null)
    setWikiConfirm(null)
    hideHoverTip()
    setTab('search')
    setSearchQ(name)
    setSearchLoading(true)
    setItemDetail({ name, _loading: true })
    try {
      const res = await searchItems({ q: name, limit: 80 })
      setSearchResults(res)
      const hit = (res.items || []).find((it) => sameItemName(it.name, name))
        || (res.items || [])[0]
      const detailName = hit?.name || name
      try {
        const d = await getItemDetail(detailName)
        if (itemDetailSeqRef.current !== seq) return
        setItemDetail(d && d.name ? d : { ...(d || {}), name: detailName })
      } catch (detailErr) {
        if (itemDetailSeqRef.current !== seq) return
        setError(String(detailErr.message || detailErr))
      }
    } catch (err) {
      if (itemDetailSeqRef.current !== seq) return
      setSearchResults(null)
      setItemDetail(null)
      setError(String(err.message || err))
    } finally {
      if (itemDetailSeqRef.current === seq) setSearchLoading(false)
    }
  }, [hideHoverTip])

  // Shared Known Loot helpers — also used by Upgrade Priority worn/suggested names.
  const previewMobDrop = useCallback((itemName, e) => {
    const name = (itemName || '').trim()
    if (!name || dropItemMenu) return
    if (dropHoverTimerRef.current) clearTimeout(dropHoverTimerRef.current)
    if (hoverHandleRef.current) {
      hoverHandleRef.current.cancel()
      hoverHandleRef.current = null
    }
    const cached = dropItemCacheRef.current.get(name.toLowerCase())
    const handle = startItemHover(hoverSessionRef.current, {
      name,
      cached,
      load: async (item) => {
        const detail = await getItemDetail(item)
        if (detail) dropItemCacheRef.current.set(item.toLowerCase(), detail)
        return detail
      },
      tipText: (detail) => itemDetailTipText(detail),
      coords: () => tipCoordsFromPointer(e),
      onShow: (tip) => showHoverTip(tip),
    })
    hoverHandleRef.current = handle
  }, [dropItemMenu, showHoverTip])

  const openMobDropMenu = useCallback((itemName, e, opts = {}) => {
    e.preventDefault()
    e.stopPropagation()
    const name = (itemName || '').trim()
    if (!name) return
    const allowWiki = opts.allowWiki !== false
    if (dropHoverTimerRef.current) clearTimeout(dropHoverTimerRef.current)
    if (hoverHandleRef.current) {
      hoverHandleRef.current.cancel()
      hoverHandleRef.current = null
    } else {
      dismissHover(hoverSessionRef.current, 'menu')
    }
    if (hoverTipClearRef.current) {
      clearTimeout(hoverTipClearRef.current)
      hoverTipClearRef.current = null
    }
    setHoverTip(null)
    setWikiConfirm(null)
    const cached = dropItemCacheRef.current.get(name.toLowerCase())
    const pad = 8
    let x = e.clientX + pad
    let y = e.clientY + pad
    if (x + 220 > window.innerWidth - 8) x = Math.max(8, e.clientX - 220 - pad)
    if (y + 96 > window.innerHeight - 8) y = Math.max(8, window.innerHeight - 96 - 8)
    setDropItemMenu({
      name,
      url: allowWiki ? eqlwikiItemUrl(name, cached) : '',
      allowWiki,
      x,
      y,
    })
    // Refresh wiki URL from detail when the name is in the catalog. Unknown
    // names do not get an invented wiki page.
    if (!cached && allowWiki) {
      getItemDetail(name).then((d) => {
        if (!d) return
        dropItemCacheRef.current.set(name.toLowerCase(), d)
        setDropItemMenu((m) => (m && m.name === name && m.allowWiki !== false
          ? { ...m, url: eqlwikiItemUrl(name, d) }
          : m))
      }).catch(() => {})
    }
  }, [])

  useEffect(() => {
    wikiConfirmRef.current = wikiConfirm
  }, [wikiConfirm])

  const confirmOpenEqlwiki = useCallback((url, e, opts = {}) => {
    const href = String(url || '').trim()
    if (!href) return
    if (e?.preventDefault) e.preventDefault()
    if (e?.stopPropagation) e.stopPropagation()
    if (!isEqlwikiUrl(href)) {
      openEqlwikiNow(href)
      return
    }
    setDropItemMenu(null)
    const { x, y } = menuCoords(e)
    setWikiConfirm({
      url: href,
      x,
      y,
      title: opts.title || 'eqlwiki',
      clearSelection: !!opts.clearSelection,
    })
  }, [])

  const acceptWikiConfirm = useCallback(() => {
    const url = wikiConfirmRef.current?.url
    setWikiConfirm(null)
    if (url) openEqlwikiNow(url)
  }, [])

  const cancelWikiConfirm = useCallback(() => {
    const clear = !!wikiConfirmRef.current?.clearSelection
    setWikiConfirm(null)
    if (clear) setItemDetail(null)
  }, [])

  const catalogItemNameProps = {
    preview: previewMobDrop,
    openMenu: openMobDropMenu,
    moveTip: moveHoverTip,
    hideTip: hideHoverTip,
    menuOpen: !!dropItemMenu,
    hoverTimerRef: dropHoverTimerRef,
  }

  const beginLoad = useCallback((id, label) => {
    const job = { id, label }
    loadJobsRef.current = [...loadJobsRef.current.filter((j) => j.id !== id), job]
    setLoadJobs(loadJobsRef.current)
  }, [])

  const endLoad = useCallback((id) => {
    loadJobsRef.current = loadJobsRef.current.filter((j) => j.id !== id)
    setLoadJobs(loadJobsRef.current)
  }, [])

  const patchUiSettings = useCallback((patch) => {
    setUiSettings((prev) => {
      const next = { ...prev, ...patch }
      saveUiSettings(next)
      if (patch.theme != null) applyThemeToDocument(next.theme)
      if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-reduce-motion', next.reduceMotion ? '1' : '0')
      }
      return next
    })
  }, [])

  useEffect(() => {
    applyThemeToDocument(uiSettings.theme)
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-reduce-motion', uiSettings.reduceMotion ? '1' : '0')
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const applyWorkspaceState = useCallback((state, opts = {}) => {
    if (opts.keepStatTiers) {
      skipStatDefaultsForKeyRef.current = (state.classes || []).join('\u0000')
    } else {
      skipStatDefaultsForKeyRef.current = null
    }
    setTab(resolveTab(state.tab || 'overview'))
    setClasses(state.classes || [])
    setMode(state.mode || 'priority')
    setPrimaryStats(state.primaryStats || [...EMPTY_TIERS])
    setSecondaryStats(state.secondaryStats || [...EMPTY_TIERS])
    setTertiaryStats(state.tertiaryStats || [...EMPTY_TIERS])
    setMaximizeHpRegen(!!state.maximizeHpRegen)
    setUpgrade(state.upgrade ?? 10)
    setWornUpgrades(state.wornUpgrades || {})
    setBisUpgrades(state.bisUpgrades || {})
    setPreferRanged(state.preferRanged !== false)
    setRace(state.race || 'Human')
    setCharacterLevel(state.characterLevel || MAX_LEVEL)
    setCastBuffsMode(state.castBuffsMode || 'off')
    setAssumeMaxAas(state.assumeMaxAas !== false)
    setEquipment(state.equipment || {})
    setBisOverrides(state.bisOverrides || {})
    setBagsQ(state.bagsQ || '')
    setBagsLoc(state.bagsLoc || '')
    setQuestQ(state.questQ || '')
    setSelectedQuestName(state.selectedQuestName || '')
    setQuestListCollapsed(!!state.questListCollapsed)
    setQuestRewardUpgrade(state.questRewardUpgrade || 0)
    setMobQ(state.mobQ || '')
    setMobKind(state.mobKind || 'all')
    setMobEra(state.mobEra || 'all')
    setSelectedMobName(state.selectedMobName || '')
    setMobListCollapsed(!!state.mobListCollapsed)
    setSearchQ(state.searchQ || '')
    setSearchSlot(state.searchSlot || '')
    setSearchType(state.searchType || '')
    setSearchClass(state.searchClass || '')
    const picked = state.searchClasses?.length ? state.searchClasses : (state.searchClass ? [state.searchClass] : [])
    setSearchClasses([picked[0] || '', picked[1] || '', picked[2] || ''])
    setSearchClassMatch(state.searchClassMatch === 'all' ? 'all' : 'any')
    setSearchCompareLevel(state.searchCompareLevel || 0)
    setSearchStat(state.searchStat || '')
    setSearchStatMin(state.searchStatMin || '')
    setSearchSort1(state.searchSort1 || '')
    setSearchSort1Dir(state.searchSort1Dir === 'asc' ? 'asc' : 'desc')
    setSearchSort2(state.searchSort2 || '')
    setSearchSort2Dir(state.searchSort2Dir === 'asc' ? 'asc' : 'desc')
    setSearchSort3(state.searchSort3 || '')
    setSearchSort3Dir(state.searchSort3Dir === 'asc' ? 'asc' : 'desc')
    setSearchRatioMin(state.searchRatioMin || '')
    setCharacterCollapsed(state.characterCollapsed || {})
    setSearchItemUpgrade(state.searchItemUpgrade || 0)
    setBuildName(state.buildName || '')
    setSelectedBuildId(state.selectedBuildId || '')
    setOwnedOnly(!!state.ownedOnly)
    setImportMeta(state.importMeta || null)
    setParserLogPath(state.parserLogPath || '')
    setParserMergePets(state.parserMergePets !== false)
    setParserFightId(state.parserFightId || null)
    setParserGroupCollapsed(!!state.parserGroupCollapsed)
    setCurrencyCharacter(state.currencyCharacter || '')
    setWishByCharacter(state.wishByCharacter || {})
    setUpgradeProgressByCharacter(state.upgradeProgressByCharacter || {})
    setUpgradeTierByCharacter(state.upgradeTierByCharacter || {})
    setPosManualByCharacter(state.posManualByCharacter || {})
    setPosIgnoredByCharacter(state.posIgnoredByCharacter || {})
    setPosGoalClasses(state.posGoalClasses || [])
    setAchievementsByCharacter(state.achievementsByCharacter || {})
    setRequirementsPane(state.requirementsPane === 'pos' ? 'pos' : 'upgrades')
    setWhatsNewSeenId(state.whatsNewSeen || '')
  }, [])

  const resetWorkspaceToDefaults = useCallback(() => {
    restoredBisOverridesRef.current = undefined
    bisRunEpochRef.current += 1
    searchRestoreNameRef.current = ''
    pendingSearchUpgradeRef.current = null
    skipStatDefaultsForKeyRef.current = null
    const defaults = defaultWorkspace(catalogFromMeta(meta))
    applyWorkspaceState(defaults, { keepStatTiers: false })
    setBis(null)
    setSim(null)
    setSuggestions(null)
    setSlotItems({})
    setSearchResults(null)
    setItemDetail(null)
    setQuestResults(null)
    setQuestDetail(null)
    setMobResults(null)
    setMobDetail(null)
    setZoneDetail(null)
    setError('')
    setExportMsg('')
    setImportMsg('Started fresh. Tab, classes, gear, and searches are back to defaults. Saved builds were kept.')
    setResetArmed(false)
    clearWorkspaceSession()
  }, [meta, applyWorkspaceState])

  useEffect(() => {
    let cancelled = false
    beginLoad('meta', 'Loading catalog metadata…')
    ;(async () => {
      let saved = null
      try {
        saved = await loadWorkspaceSession()
      } catch (_) {
        saved = null
      }
      if (cancelled) return
      try {
        const m = await getMeta()
        if (cancelled) return
        setMeta(m)
        const { restored, state } = sanitizeWorkspace(saved, catalogFromMeta(m))
        if (restored) {
          if (state.bisOverrides && Object.keys(state.bisOverrides).length) {
            restoredBisOverridesRef.current = state.bisOverrides
          }
          if (state.searchSelectedName) {
            searchRestoreNameRef.current = state.searchSelectedName
            pendingSearchUpgradeRef.current = state.searchItemUpgrade
          }
          applyWorkspaceState(state, { keepStatTiers: true })
          if (state.uiSettings) patchUiSettings(state.uiSettings)
          if (state.searchSelectedName) {
            setItemDetail({ name: state.searchSelectedName, _loading: true })
          }
        } else if (m) {
          if (typeof m.prefer_ranged_damage_default === 'boolean') {
            setPreferRanged(m.prefer_ranged_damage_default)
          }
          const levels = m.character_levels || []
          if (levels.length) {
            const maxLv = Math.min(MAX_LEVEL, Math.max(...levels))
            setCharacterLevel(maxLv)
          }
        }
        sessionReadyRef.current = true
        setSessionReady(true)
        if ((state?.whatsNewSeen || '') !== WHATS_NEW_ID) setWhatsNewOpen(true)
      } catch (e) {
        if (!cancelled) setError(String(e.message || e))
      } finally {
        if (!cancelled) endLoad('meta')
      }
    })()
    return () => { cancelled = true }
  }, [beginLoad, endLoad, applyWorkspaceState, patchUiSettings])

  useEffect(() => {
    const key = classes.join('\u0000')
    if (skipStatDefaultsForKeyRef.current != null && skipStatDefaultsForKeyRef.current === key) {
      const t = setTimeout(() => {
        if (skipStatDefaultsForKeyRef.current === key) skipStatDefaultsForKeyRef.current = null
      }, 0)
      return () => clearTimeout(t)
    }
    if (!classes.length) {
      setPrimaryStats([...EMPTY_TIERS])
      setSecondaryStats([...EMPTY_TIERS])
      setTertiaryStats([...EMPTY_TIERS])
      return undefined
    }
    let cancelled = false
    getPriorityDefaults(classes)
      .then((d) => {
        if (cancelled) return
        setPrimaryStats(padTier(d.primary_stats))
        setSecondaryStats(padTier(d.secondary_stats))
        setTertiaryStats(padTier(d.tertiary_stats))
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [classes])

  const toggleClass = (c) => {
    setClasses((prev) => {
      if (prev.includes(c)) return prev.filter((x) => x !== c)
      if (prev.length >= 3) return prev
      return [...prev, c]
    })
  }

  const setSearchClassAt = (index, value) => {
    setSearchClasses((prev) => {
      const next = [prev[0] || '', prev[1] || '', prev[2] || '']
      next[index] = value
      for (let i = 0; i < 3; i += 1) {
        if (i !== index && value && next[i] === value) next[i] = ''
      }
      const compact = next.filter(Boolean)
      setSearchClass(compact[0] || '')
      return [compact[0] || '', compact[1] || '', compact[2] || '']
    })
  }

  const setCompareLevel = (level) => {
    const n = clampUpgrade(level)
    setSearchCompareLevel(n)
    setSearchItemUpgrade(n)
  }

  const setTierAt = (setter, index, value) => {
    setter((prev) => {
      const next = padTier(prev)
      next[index] = value
      return next
    })
  }

  const ownedForBis = useMemo(() => ownedItemLevels(importMeta), [importMeta])
  const ownedBisKey = ownedOnly
    ? ownedForBis.map((row) => `${row.name}\0${row.upgrade ?? ''}`).join('\n')
    : ''

  const bisRequestBody = useCallback(() => {
    const body = {
      classes,
      mode,
      priority_stat: priorityStat,
      primary_stats: nonemptyStats(primaryStats),
      secondary_stats: nonemptyStats(secondaryStats),
      tertiary_stats: nonemptyStats(tertiaryStats),
      maximize_hp_regen: maximizeHpRegen,
      alts: 5,
      upgrade,
      prefer_ranged_damage: preferRanged,
      character_level: characterLevel,
    }
    if (ownedOnly) body.owned_items = ownedForBis
    return body
  }, [
    classes, mode, priorityStat, primaryStats, secondaryStats, tertiaryStats,
    maximizeHpRegen, upgrade, preferRanged, characterLevel, ownedOnly, ownedForBis,
  ])

  const runBis = useCallback(async (opts) => {
    const userInitiated = !!(opts && opts.nativeEvent)
    if (userInitiated) {
      bisRunEpochRef.current += 1
      restoredBisOverridesRef.current = undefined
    }
    const epochAtStart = bisRunEpochRef.current
    const shielded = restoredBisOverridesRef.current
    const shieldedCopy = shielded ? { ...shielded } : null
    if (shielded) {
      queueMicrotask(() => {
        if (restoredBisOverridesRef.current === shielded) {
          restoredBisOverridesRef.current = undefined
        }
      })
    }
    if (classes.length < 1) {
      setError('Pick at least one class (up to 3).')
      setBis(null)
      return
    }
    setLoading(true)
    beginLoad('bis', 'Calculating Best in Slot…')
    setError('')
    try {
      const data = await postBis(bisRequestBody())
      setBis(data)
      if (bisRunEpochRef.current !== epochAtStart) return
      if (shieldedCopy) setBisOverrides(shieldedCopy)
      else setBisOverrides({})
      const names = []
      for (const s of data.slots || []) {
        if (s.name) names.push(s.name)
        for (const a of s.alts || []) {
          if (a?.name) names.push(a.name)
        }
      }
      // Do not overwrite Simulator worn gear here — BiS mode/upgrades must leave
      // imported equipment alone. Use "Load from BiS" to copy BiS into worn slots.
      beginLoad('images', 'Fetching item icons…')
      const pending = []
      for (const name of names) {
        if (!name || ensuredImagesRef.current.has(name)) continue
        ensuredImagesRef.current.add(name)
        pending.push(ensureItemImage(name).catch(() => {}))
      }
      if (pending.length) await Promise.all(pending)
      endLoad('images')
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      endLoad('bis')
      endLoad('images')
      setLoading(false)
    }
  }, [classes, bisRequestBody, beginLoad, endLoad])

  useEffect(() => {
    if (meta && classes.length >= 1) runBis()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meta, upgrade, preferRanged, characterLevel, mode, maximizeHpRegen, ownedOnly, ownedBisKey])

  const loadSlotOptions = useCallback(async () => {
    if (!meta || classes.length < 1) return
    const [c1, c2, c3] = [classes[0] || '', classes[1] || '', classes[2] || '']
    const map = {}
    await Promise.all(
      (meta.slots || []).map(async (slot) => {
        try {
          const res = await getItems({
            c1, c2, c3, slot, limit: 400, upgrade, prefer_ranged_damage: preferRanged,
          })
          map[slot] = res.items || []
        } catch (_) {
          map[slot] = []
        }
      })
    )
    setSlotItems(map)
  }, [meta, classes, upgrade, preferRanged])

  useEffect(() => {
    if (tab === 'sim') loadSlotOptions()
  }, [tab, loadSlotOptions])

  useEffect(() => {
    if (tab === 'upgrades' && classes.length >= 1 && !suggestions) {
      runUpgradeSuggestions()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, classes])

  const suggestionBody = useCallback((eq, slotUpgradesOverride) => ({
    classes,
    equipment: eq,
    upgrade,
    slot_upgrades: slotUpgradesOverride || wornUpgrades,
    character_level: characterLevel,
    prefer_ranged_damage: preferRanged,
    mode,
    priority_stat: priorityStat,
    primary_stats: nonemptyStats(primaryStats),
    secondary_stats: nonemptyStats(secondaryStats),
    tertiary_stats: nonemptyStats(tertiaryStats),
    maximize_hp_regen: maximizeHpRegen,
    fetch_quest_guides: true,
  }), [
    classes, upgrade, wornUpgrades, characterLevel, preferRanged, mode, priorityStat,
    primaryStats, secondaryStats, tertiaryStats, maximizeHpRegen,
  ])

  const runSim = useCallback(async (equipmentOverride, wornUpgradesOverride) => {
    const decision = simulatorRecalcDecision(classes, characterLevel)
    if (!decision.recalc) return
    const eq =
      equipmentOverride && typeof equipmentOverride === 'object' && !equipmentOverride.nativeEvent
        ? equipmentOverride
        : equipment
    const slotUpg = wornUpgradesOverride && typeof wornUpgradesOverride === 'object'
      ? wornUpgradesOverride
      : wornUpgrades
    setLoading(true)
    beginLoad('sim', 'Updating Simulator totals…')
    setError('')
    try {
      const data = await postSimulate({
        classes,
        race,
        upgrade,
        slot_upgrades: slotUpg,
        character_level: characterLevel,
        equipment: eq,
        cast_buffs: castBuffsMode,
        assume_max_aas: assumeMaxAas,
      })
      setSim(data)
      // Also refresh upgrade priorities (replaces separate Suggest upgrades button).
      try {
        beginLoad('upgrades', 'Refreshing upgrade priorities…')
        const sug = await upgradeSuggestions(suggestionBody(eq, slotUpg))
        setSuggestions(sug)
      } catch (_) {
        /* sim totals still useful if upgrade ranking fails */
      } finally {
        endLoad('upgrades')
      }
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      endLoad('sim')
      setLoading(false)
    }
  }, [classes, race, upgrade, wornUpgrades, characterLevel, equipment, castBuffsMode, assumeMaxAas, suggestionBody, beginLoad, endLoad])

  useEffect(() => {
    // Wait for a full class set. Unselecting one class must not cover the
    // pickers with the loading screen.
    const decision = simulatorRecalcDecision(classes, characterLevel)
    if (tab !== 'sim' || !decision.recalc) return undefined
    const t = setTimeout(() => { runSim() }, 220)
    return () => clearTimeout(t)
  }, [tab, upgrade, wornUpgrades, race, characterLevel, castBuffsMode, assumeMaxAas, classes]) // eslint-disable-line react-hooks/exhaustive-deps

  const applyUpgradeToAllSlots = useCallback(() => {
    const slots = meta?.slots || Object.keys(equipment)
    const next = {}
    for (const slot of slots) next[slot] = clampUpgrade(upgrade)
    setWornUpgrades(next)
    setBisUpgrades(next)
    setImportMsg(`Set all slot upgrades to +${clampUpgrade(upgrade)}`)
  }, [meta, equipment, upgrade])

  const clearEquipment = () => {
    bisRunEpochRef.current += 1
    restoredBisOverridesRef.current = undefined
    setEquipment({})
    setWornUpgrades({})
    setBisUpgrades({})
    setSim(null)
    setSuggestions(null)
    setImportMeta(null)
    setBisOverrides({})
  }

  const loadFromBis = () => {
    if (!bis?.slots?.length) {
      setError('Run BiS first, then Load from BiS.')
      return
    }
    const eq = {}
    const upg = {}
    for (const s of bis.slots) {
      if (s.name) {
        eq[s.slot] = s.name
        upg[s.slot] = clampUpgrade(upgrade)
      }
    }
    setEquipment(eq)
    setWornUpgrades(upg)
    setBisUpgrades({ ...upg })
    setBisOverrides({})
    setTab('sim')
  }

  const resetToImportedWorn = () => {
    const eq = importMeta?.equipment
    if (!eq || !Object.keys(eq).length) {
      setError('Import Inventory.txt first to restore worn gear from that file.')
      return
    }
    const restored = { ...eq }
    const restoredUpg = { ...(importMeta.wornUpgrades || {}) }
    setEquipment(restored)
    setWornUpgrades(restoredUpg)
    setBisOverrides({})
    setImportMsg(`Restored ${Object.keys(restored).length} worn slots from last Inventory.txt import`)
    setTab('sim')
    if (classes.length >= 1) {
      runSim(restored, restoredUpg)
    }
  }

  const openZone = async (zone, dropsMobs = '') => {
    if (!zone) return
    try {
      const d = await getZoneDetail(zone, dropsMobs || '')
      setZoneDetail(d)
    } catch (e) {
      setZoneDetail({
        found: false,
        zone,
        message: String(e.message || e),
        drop_mobs: [],
        overview: {},
      })
    }
  }

  const isDesktopApp = typeof window !== 'undefined' && !!window.eqDesktop?.isDesktop

  useEffect(() => {
    if (!window.eqDesktop?.getSettings) return undefined
    let cancelled = false
    window.eqDesktop.getSettings().then((s) => {
      if (cancelled || !s) return
      if (s.eqInstallFolder) setEqInstallFolder(s.eqInstallFolder)
      if (s.autoImportInventory === false) setAutoImport(false)
      if (s.inventoryCharacterName) setInventoryCharacterName(s.inventoryCharacterName)
      if (s.lastInventoryImportedAt) setImportedAt(s.lastInventoryImportedAt)
      if (s.lastInventoryName) {
        setEqInventoryInfo({
          name: s.lastInventoryName,
          path: s.lastInventoryPath || '',
          mtimeMs: s.lastInventoryMtimeMs || null,
        })
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [])

  const applyInventoryText = useCallback(async (text, sourceLabel, opts = {}) => {
    beginLoad('import', 'Importing Inventory.txt…')
    try {
      const parsed = await importInventory(text)
      if (parsed && parsed.ok === false) {
        setImportMsg('')
        setError((parsed.warnings && parsed.warnings[0]) || parsed.note || 'Inventory import failed.')
        return false
      }
      const eq = parsed.equipment || {}
      const wornUpg = upgradesFromImportHints(eq, parsed.upgrade_hints, parsed.worn)
      const stamp = localSectionStamp()
      const merged = applySectionImport(importMetaRef.current, {
        ...parsed,
        equipment: eq,
        wornUpgrades: wornUpg,
      }, {
        ts: stamp,
        replaceAll: !!opts.replaceAll,
        source: sourceLabel || '',
      })
      setEquipment(merged.equipment || {})
      setWornUpgrades(merged.wornUpgrades || {})
      setImportMeta(merged)
      const importedCharacter = characterFromInventoryFile(sourceLabel)
      if (importedCharacter) {
        try {
          const ledger = await reconcileCurrencies({
            character: importedCharacter,
            bag_counts: bagCountsFromImport(parsed),
          })
          setCurrencyCharacter((current) => current || importedCharacter)
          if (!currencyCharacter || currencyCharacter === importedCharacter) setCurrencyView(ledger)
        } catch (_) {
          /* import succeeded; the ledger can be refreshed from the Currencies tab */
        }
      }
      const wornN = Object.keys(merged.equipment || {}).length
      const hinted = Object.values(merged.wornUpgrades || {}).filter((n) => n > 0).length
      const sectionNotes = Object.values(merged.section_status || {})
        .filter((row) => row && row.updated_at === stamp)
        .map((row) => `${row.title}: ${sectionUpdatedLabel(row)}`)
      setImportMsg(
        `Imported ${wornN} worn slots` +
        (hinted ? ` · ${hinted} at imported +N` : ' · all unmarked names treated as +0') +
        (parsed.skipped_count ? ` · skipped ${parsed.skipped_count} bag/nested lines` : '') +
        (sourceLabel ? ` from ${sourceLabel}` : '') +
        (parsed.unmatched_count ? ` · ${parsed.unmatched_count} names not in item catalog (see debug)` : '') +
        (opts.replaceAll ? ' · replaced every section' : '') +
        (sectionNotes.length ? ` · ${sectionNotes.join('; ')}` : '')
      )
      if (opts.switchTab) setTab(opts.switchTab)
      if (classes.length >= 1) {
        try {
          const sug = await upgradeSuggestions(suggestionBody(merged.equipment || {}, merged.wornUpgrades || {}))
          setSuggestions(sug)
        } catch (_) {
          /* import succeeded; upgrade list can be refreshed via Apply / Recalculate */
        }
        try {
          await runSim(merged.equipment || {}, merged.wornUpgrades || {})
        } catch (_) {
          /* runSim sets its own error */
        }
      }
      return true
    } finally {
      endLoad('import')
    }
  }, [classes, suggestionBody, runSim, beginLoad, endLoad, currencyCharacter])

  applyInventoryTextRef.current = applyInventoryText
  importMetaRef.current = importMeta
  autoImportRef.current = autoImport
  inventoryCharacterRef.current = inventoryCharacterName
  inventoryFilesRef.current = inventoryFiles
  eqInstallFolderRef.current = eqInstallFolder

  const noteImported = useCallback((info) => {
    const when = Date.now()
    setImportedAt(when)
    setNowTick(when)
    if (info?.name) {
      setEqInventoryInfo({
        name: info.name,
        path: info.path || '',
        mtimeMs: info.mtimeMs ?? null,
        count: info.count,
      })
      if (window.eqDesktop?.setSettings) {
        window.eqDesktop.setSettings({
          lastInventoryName: info.name,
          lastInventoryPath: info.path || '',
          lastInventoryMtimeMs: info.mtimeMs ?? null,
          lastInventoryImportedAt: when,
        }).catch(() => {})
      }
    }
  }, [])

  const refreshInventoryFiles = useCallback(async (folder) => {
    if (!window.eqDesktop?.listInventoryFiles) return inventoryFilesRef.current
    const target = String(folder || eqInstallFolderRef.current || '').trim()
    if (!target) return []
    try {
      const res = await window.eqDesktop.listInventoryFiles(target)
      const files = res?.ok ? (res.files || []) : []
      inventoryFilesRef.current = files
      setInventoryFiles(files)
      return files
    } catch (_) {
      return inventoryFilesRef.current
    }
  }, [])

  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 15000)
    return () => clearInterval(id)
  }, [])

  useEffect(() => {
    if (!eqInstallFolder || !window.eqDesktop?.listInventoryFiles) return undefined
    refreshInventoryFiles(eqInstallFolder)
    return undefined
  }, [eqInstallFolder, refreshInventoryFiles])

  useEffect(() => {
    if (!sessionReady || importMetaRef.current?.source) return undefined
    if (!window.eqDesktop?.readInventoryFile) return undefined
    if (!inventoryFiles.length) return undefined
    const name = defaultInventorySelection(inventoryFiles, inventoryCharacterName)
    const chosen = inventoryFiles.find((file) => file && file.name === name)
    if (!chosen?.path || inventoryLoadRef.current === chosen.path) return undefined
    inventoryLoadRef.current = chosen.path
    let cancelled = false
    ;(async () => {
      try {
        const read = await window.eqDesktop.readInventoryFile(chosen.path)
        if (cancelled || importMetaRef.current?.source) return
        if (!read?.ok) {
          if (inventoryLoadRef.current === chosen.path) inventoryLoadRef.current = ''
          return
        }
        setError('')
        const ok = await applyInventoryTextRef.current(read.text, chosen.name, {})
        if (ok && !cancelled) noteImported(chosen)
      } catch (_) {
        if (inventoryLoadRef.current === chosen.path) inventoryLoadRef.current = ''
      }
    })()
    return () => {
      cancelled = true
      if (inventoryLoadRef.current === chosen.path) inventoryLoadRef.current = ''
    }
  }, [sessionReady, inventoryFiles, inventoryCharacterName, noteImported])

  useEffect(() => {
    if (!window.eqDesktop?.watchInventory) return undefined
    const folder = (eqInstallFolder || '').trim()
    if (!folder || !autoImport) {
      window.eqDesktop.watchInventory({ enabled: false }).catch(() => {})
      return undefined
    }
    window.eqDesktop.watchInventory({ enabled: true, folder }).catch(() => {})
    return undefined
  }, [eqInstallFolder, autoImport])

  useEffect(() => {
    if (!window.eqDesktop?.onInventoryReady) return undefined
    return window.eqDesktop.onInventoryReady(async (info) => {
      if (!info?.name || !info?.path || !autoImportRef.current) return
      const files = await refreshInventoryFiles(eqInstallFolderRef.current)
      const merged = withChangedFile(files, info)
      inventoryFilesRef.current = merged
      setInventoryFiles(merged)
      if (!shouldAutoImport({
        enabled: true,
        selectedName: inventoryCharacterRef.current,
        changedName: info.name,
        files: merged,
      })) return
      if (importingPathRef.current === info.path) return
      importingPathRef.current = info.path
      try {
        const read = await window.eqDesktop.readInventoryFile(info.path)
        if (!read?.ok) {
          setError(read?.message || 'Could not read Inventory.txt.')
          return
        }
        setError('')
        const ok = await applyInventoryTextRef.current(read.text, info.name, {})
        if (ok) noteImported(info)
      } catch (err) {
        setError(String(err && err.message ? err.message : err))
      } finally {
        importingPathRef.current = ''
      }
    })
  }, [noteImported, refreshInventoryFiles])

  useEffect(() => {
    let depth = 0
    const hasFiles = (event) => {
      const types = event.dataTransfer && event.dataTransfer.types
      if (!types) return false
      return Array.from(types).includes('Files')
    }
    const onDragEnter = (event) => {
      if (!hasFiles(event)) return
      depth += 1
      setInventoryDropActive(true)
    }
    const onDragOver = (event) => {
      if (!hasFiles(event)) return
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    }
    const onDragLeave = () => {
      depth = Math.max(0, depth - 1)
      if (depth === 0) setInventoryDropActive(false)
    }
    const onDrop = async (event) => {
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0]
      depth = 0
      setInventoryDropActive(false)
      if (!file) return
      event.preventDefault()
      const result = await acceptInventoryDrop(file)
      if (!result.ok) {
        setImportMsg('')
        setError(result.message)
        return
      }
      setError('')
      try {
        const ok = await applyInventoryTextRef.current(result.text, result.name, { replaceAll: replaceInventoryRef.current })
        if (ok) noteImported({ name: result.name })
      } catch (err) {
        setImportMsg('')
        setError(String(err && err.message ? err.message : err))
      }
    }
    window.addEventListener('dragenter', onDragEnter)
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragenter', onDragEnter)
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [noteImported])

  const onAutoImportChange = async (next) => {
    setAutoImport(!!next)
    if (window.eqDesktop?.setSettings) {
      try {
        await window.eqDesktop.setSettings({ autoImportInventory: !!next })
      } catch (_) { /* settings are best effort */ }
    }
  }

  const onInventoryCharacter = async (name) => {
    const next = name || ''
    const files = inventoryFilesRef.current || []
    const resolved = defaultInventorySelection(files, next)
    const chosen = files.find((file) => file && file.name === resolved)
    if (chosen?.path && window.eqDesktop?.readInventoryFile) {
      try {
        const read = await window.eqDesktop.readInventoryFile(chosen.path)
        if (!read?.ok) {
          setError(read?.message || 'Could not read Inventory.txt.')
          return
        }
        setError('')
        const ok = await applyInventoryTextRef.current(read.text, chosen.name, {})
        if (!ok) return
        noteImported(chosen)
      } catch (err) {
        setError(String(err && err.message ? err.message : err))
        return
      }
    }
    setInventoryCharacterName(next)
    if (window.eqDesktop?.setSettings) {
      try {
        await window.eqDesktop.setSettings({ inventoryCharacterName: next })
      } catch (_) { /* settings are best effort */ }
    }
  }

  const onImportFile = async (file, opts = {}) => {
    if (!file) return
    setImportMsg('Reading…')
    const result = await acceptInventoryDrop(file)
    if (!result.ok) {
      setImportMsg('')
      setError(result.message)
      return
    }
    setError('')
    try {
      const ok = await applyInventoryText(result.text, result.name, { switchTab: opts.switchTab || 'sim', replaceAll: replaceInventory })
      if (ok) noteImported({ name: result.name })
    } catch (e) {
      setImportMsg('')
      setError(String(e.message || e))
    }
  }

  const pickEqInstallFolder = async () => {
    if (!window.eqDesktop?.pickEqInstallFolder) {
      setError('EQ install folder setup requires the desktop app.')
      return null
    }
    setError('')
    const res = await window.eqDesktop.pickEqInstallFolder()
    if (!res?.ok) {
      if (!res?.canceled) setError(res?.message || 'Could not set EQ install folder.')
      return null
    }
    setEqInstallFolder(res.path || res.eqInstallFolder || '')
    setImportMsg(`EQ install folder set: ${res.path || res.eqInstallFolder}`)
    return res.path || res.eqInstallFolder || ''
  }

  const updateInventoryFromEqFolder = async (opts = {}) => {
    if (!window.eqDesktop?.readInventoryFile || !(window.eqDesktop.listInventoryFiles || window.eqDesktop.findLatestInventory)) {
      setError('Auto-update from EQ folder requires the desktop app. Use Import Inventory.txt instead.')
      return
    }
    setError('')
    setImportMsg('Looking for latest Inventory.txt…')
    try {
      let folder = (eqInstallFolder || '').trim()
      if (!folder) {
        folder = await pickEqInstallFolder()
        if (!folder) {
          setImportMsg('')
          return
        }
      }
      let chosen = null
      if (window.eqDesktop.listInventoryFiles) {
        const listed = await window.eqDesktop.listInventoryFiles(folder)
        const files = listed?.ok ? (listed.files || []) : []
        inventoryFilesRef.current = files
        setInventoryFiles(files)
        if (!files.length) {
          setImportMsg('')
          setError(listed?.message || 'No Inventory.txt found in the EQ install folder.')
          return
        }
        const name = defaultInventorySelection(files, inventoryCharacterName)
        chosen = files.find((file) => file.name === name) || files[0]
      } else {
        const found = await window.eqDesktop.findLatestInventory(folder)
        if (!found?.ok) {
          setImportMsg('')
          setError(found?.message || 'No Inventory.txt found in the EQ install folder.')
          return
        }
        chosen = found
      }
      const read = await window.eqDesktop.readInventoryFile(chosen.path)
      if (!read?.ok) {
        setImportMsg('')
        setError(read?.message || 'Could not read Inventory.txt.')
        return
      }
      const ok = await applyInventoryText(read.text, chosen.name, { switchTab: opts.switchTab, replaceAll: replaceInventory })
      if (ok) noteImported(chosen)
    } catch (e) {
      setImportMsg('')
      setError(String(e.message || e))
    }
  }

  const runUpgradeSuggestions = async () => {
    if (classes.length < 1) {
      setError('Pick at least one class for upgrade suggestions.')
      return
    }
    setLoading(true)
    try {
      const sug = await upgradeSuggestions(suggestionBody(equipment))
      setSuggestions(sug)
    } catch (e) {
      setError(String(e.message || e))
    } finally {
      setLoading(false)
    }
  }

  const openHelp = async () => {
    try {
      const h = await getInventoryHelp()
      setHelpMd(h.markdown || '')
    } catch (e) {
      setHelpMd(`Help unavailable: ${e.message || e}`)
    }
  }

  const saveBuild = () => {
    const name = (buildName || '').trim()
    if (!name) {
      setError('Enter a name for the saved build.')
      return
    }
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const entry = {
      id,
      name,
      savedAt: new Date().toISOString(),
      classes,
      race,
      characterLevel,
      upgrade,
      wornUpgrades: { ...wornUpgrades },
      bisUpgrades: { ...bisUpgrades },
      preferRanged,
      equipment: { ...equipment },
      mode,
      priorityStat,
      primaryStats: padTier(primaryStats),
      secondaryStats: padTier(secondaryStats),
      tertiaryStats: padTier(tertiaryStats),
      maximizeHpRegen,
    }
    const next = [...builds.filter((b) => b.name !== name), entry]
    setBuilds(next)
    persistBuilds(next)
    setSelectedBuildId(id)
    setBuildName('')
    setImportMsg(`Saved build “${name}”`)
  }

  const loadBuild = (id) => {
    const b = builds.find((x) => x.id === id)
    if (!b) return
    skipStatDefaultsForKeyRef.current = (b.classes || []).join('\u0000')
    bisRunEpochRef.current += 1
    restoredBisOverridesRef.current = undefined
    setSelectedBuildId(id)
    setClasses(b.classes || [])
    setRace(b.race || 'Human')
    setCharacterLevel(Math.min(MAX_LEVEL, Math.max(1, b.characterLevel || MAX_LEVEL)))
    setUpgrade(b.upgrade ?? 10)
    setPreferRanged(!!b.preferRanged)
    setEquipment(b.equipment || {})
    setWornUpgrades(b.wornUpgrades || {})
    setBisUpgrades(b.bisUpgrades || {})
    if (b.mode) setMode(b.mode)
    if (b.primaryStats) setPrimaryStats(padTier(b.primaryStats))
    else if (b.priorityStat) setPrimaryStats([b.priorityStat, '', ''])
    if (b.secondaryStats) setSecondaryStats(padTier(b.secondaryStats))
    if (b.tertiaryStats) setTertiaryStats(padTier(b.tertiaryStats))
    if (typeof b.maximizeHpRegen === 'boolean') setMaximizeHpRegen(b.maximizeHpRegen)
    setBisOverrides({})
    setTab('sim')
    setImportMsg(`Loaded build “${b.name}”`)
  }

  const renameBuild = () => {
    const b = builds.find((x) => x.id === selectedBuildId)
    if (!b) return
    const name = (buildName || '').trim()
    if (!name) {
      setError('Enter a new name, then Rename.')
      return
    }
    const next = builds.map((x) => (x.id === b.id ? { ...x, name } : x))
    setBuilds(next)
    persistBuilds(next)
    setBuildName('')
    setImportMsg(`Renamed to “${name}”`)
  }

  const deleteBuild = () => {
    if (!selectedBuildId) return
    const next = builds.filter((x) => x.id !== selectedBuildId)
    setBuilds(next)
    persistBuilds(next)
    setSelectedBuildId('')
    setImportMsg('Deleted saved build')
  }

  const itemSearchParams = useCallback((limit) => buildItemSearchParams({
    q: searchQ,
    slot: searchSlot,
    typeName: searchType,
    usableClass: searchClasses.find((name) => name) || searchClass,
    usableClasses: searchClasses.filter(Boolean),
    usableMatch: searchClassMatch,
    compareLevel: searchCompareLevel,
    stat: searchStat,
    statMin: searchStatMin,
    ratioMin: searchRatioMin,
    sorts: [
      { key: searchSort1, dir: searchSort1Dir },
      { key: searchSort2, dir: searchSort2Dir },
      { key: searchSort3, dir: searchSort3Dir },
    ],
    limit,
  }), [
    searchQ, searchSlot, searchType, searchClass, searchClasses, searchClassMatch, searchCompareLevel,
    searchStat, searchStatMin, searchRatioMin,
    searchSort1, searchSort1Dir, searchSort2, searchSort2Dir, searchSort3, searchSort3Dir,
  ])

  const runSearch = async () => {
    setSearchLoading(true)
    setError('')
    try {
      const params = itemSearchParams(80)
      const res = await searchItems(params)
      setSearchResults(res)
      if (res?.warning) setError(String(res.warning))
    } catch (e) {
      setSearchResults(null)
      setError(String(e.message || e))
    } finally {
      setSearchLoading(false)
    }
  }

  const openItemDetail = async (name) => {
    if (!name) return
    const seq = ++itemDetailSeqRef.current
    searchSelectedAtRef.current = performance.now()
    setWikiConfirm(null)
    setItemDetail({ name, _loading: true })
    try {
      const d = await getItemDetail(name)
      if (itemDetailSeqRef.current !== seq) return
      setItemDetail(d && d.name ? d : { ...(d || {}), name: d?.name || name })
    } catch (e) {
      if (itemDetailSeqRef.current !== seq) return
      setError(String(e.message || e))
      setItemDetail(null)
    }
  }

  const searchNameWikiReady = (name) => {
    if (!itemDetail || itemDetail._loading) return false
    if (!sameItemName(itemDetail.name, name)) return false
    return performance.now() - searchSelectedAtRef.current > 500
  }

  const onSearchResultClick = (it, e) => {
    const name = it?.name
    if (!name) return
    const onName = !!(e?.target && e.target.closest && e.target.closest('[data-search-item-name]'))
    const selected = !!(itemDetail && sameItemName(itemDetail.name, name))
    // First click on the name (and any click on the row) opens the side panel.
    // A second click on the name, after the panel is already open, asks before eqlwiki.
    // The short guard keeps a double-click from treating the opening click as "already selected".
    if (onName && selected && searchNameWikiReady(name)) {
      e.preventDefault()
      e.stopPropagation()
      confirmOpenEqlwiki(eqlwikiItemUrl(name, itemDetail), e, { title: name, clearSelection: true })
      return
    }
    if (!selected || itemDetail._loading) openItemDetail(name)
  }


  useEffect(() => {
    hoverTipRef.current = hoverTip
  }, [hoverTip])

  useEffect(() => {
    dropItemMenuRef.current = dropItemMenu
  }, [dropItemMenu])

  useEffect(() => {
    const onKey = (event) => {
      const action = floatingDismissAction(event, {
        tip: !!hoverTipRef.current,
        menu: !!dropItemMenuRef.current,
        confirm: !!wikiConfirmRef.current,
        modal: !!(
          zoneDetail
          || helpMd != null
          || settingsOpen
          || appHelpOpen
          || creditsOpen
          || whatsNewOpen
          || shortcutsOpen
        ),
      })
      if (!action) return
      if (action === 'confirm') {
        setWikiConfirm(null)
        return
      }
      if (action === 'menu') {
        setDropItemMenu(null)
        return
      }
      if (action === 'tip' || action === 'outside') {
        hideHoverTip(action === 'tip' ? 'escape' : 'outside')
        if (action === 'outside') {
          setDropItemMenu(null)
          setWikiConfirm(null)
        }
        return
      }
      if (action === 'modal') {
        if (shortcutsOpen) setShortcutsOpen(false)
        else if (zoneDetail) setZoneDetail(null)
        else if (helpMd != null) setHelpMd(null)
        else if (settingsOpen) setSettingsOpen(false)
        else if (appHelpOpen) setAppHelpOpen(false)
        else if (creditsOpen) setCreditsOpen(false)
        else if (whatsNewOpen) setWhatsNewOpen(false)
      }
    }
    const onPtr = (event) => {
      const action = floatingDismissAction(event, {
        tip: !!hoverTipRef.current,
        menu: !!dropItemMenuRef.current,
        confirm: !!wikiConfirmRef.current,
      })
      if (action !== 'outside') return
      hideHoverTip('outside')
      setDropItemMenu(null)
      setWikiConfirm(null)
    }
    const onScroll = () => {
      if (hoverTipRef.current) hideHoverTip('scroll')
    }
    const onBlur = () => {
      if (hoverTipRef.current) hideHoverTip('blur')
    }
    const onVis = () => {
      if (document.hidden && hoverTipRef.current) hideHoverTip('blur')
    }
    const onOver = (event) => {
      if (!hoverTipRef.current) return
      const target = event.target
      if (!target || typeof target.closest !== 'function') return
      if (target.closest('[data-item-tip-trigger], .hover-tip')) return
      if (target.closest('.side-nav, .mob-drop-menu, .wiki-confirm-menu, .modal')) hideHoverTip('menu')
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onPtr)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onBlur)
    document.addEventListener('visibilitychange', onVis)
    document.addEventListener('mouseover', onOver)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPtr)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVis)
      document.removeEventListener('mouseover', onOver)
    }
  }, [
    hideHoverTip,
    zoneDetail,
    helpMd,
    settingsOpen,
    appHelpOpen,
    creditsOpen,
    whatsNewOpen,
    shortcutsOpen,
  ])

  useEffect(() => {
    let armed = false
    let timer = 0
    const modalOpen = () => !!(
      zoneDetail
      || helpMd != null
      || settingsOpen
      || appHelpOpen
      || creditsOpen
      || whatsNewOpen
      || shortcutsOpen
    )
    const onKey = (event) => {
      if (modalOpen()) {
        armed = false
        window.clearTimeout(timer)
        if (
          shortcutsOpen
          && !isTypingTarget(event.target)
          && event.key === '?'
          && !event.metaKey
          && !event.ctrlKey
          && !event.altKey
          && !event.repeat
        ) {
          event.preventDefault()
          setShortcutsOpen(false)
        }
        return
      }
      const action = nextShortcut(event, armed)
      if (!action) return
      if (action.type === 'arm') {
        armed = true
        window.clearTimeout(timer)
        timer = window.setTimeout(() => { armed = false }, CHORD_MS)
        return
      }
      armed = false
      window.clearTimeout(timer)
      if (action.type === 'clear') return
      event.preventDefault()
      if (action.type === 'help') setShortcutsOpen(true)
      else if (action.type === 'go') {
        const next = resolveTab(action.tab)
        setTab(next)
        if (next === 'alerts') setAlertsPane('overlays')
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.clearTimeout(timer)
    }
  }, [
    zoneDetail,
    helpMd,
    settingsOpen,
    appHelpOpen,
    creditsOpen,
    whatsNewOpen,
    shortcutsOpen,
  ])

  useEffect(() => {
    hideHoverTip('tab')
    setDropItemMenu(null)
    setWikiConfirm(null)
  }, [tab]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!dropItemMenu) return undefined
    const onKey = (ev) => {
      if (ev.key === 'Escape') setDropItemMenu(null)
    }
    const onPtr = (ev) => {
      const t = ev.target
      if (t && typeof t.closest === 'function' && t.closest('.mob-drop-menu')) return
      setDropItemMenu(null)
    }
    window.addEventListener('keydown', onKey)
    // next tick so the opening click does not immediately close
    const t = window.setTimeout(() => window.addEventListener('mousedown', onPtr), 0)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPtr)
    }
  }, [dropItemMenu])

  useEffect(() => {
    if (!wikiConfirm) return undefined
    const onKey = (ev) => {
      if (ev.key === 'Escape') setWikiConfirm(null)
    }
    const onPtr = (ev) => {
      const t = ev.target
      if (t && typeof t.closest === 'function' && t.closest('.wiki-confirm-menu')) return
      setWikiConfirm(null)
    }
    window.addEventListener('keydown', onKey)
    const t = window.setTimeout(() => window.addEventListener('mousedown', onPtr), 0)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onPtr)
    }
  }, [wikiConfirm])

  const ownedNames = useMemo(() => ownedNameSet(importMeta), [importMeta])
  const ownedFilterOn = ownedOnly && ownedNames.size > 0
  const bisSlots = bis?.slots || []
  const ownedSearchItems = useMemo(
    () => visibleSearchItems(searchResults?.items, ownedNames, ownedFilterOn),
    [searchResults, ownedNames, ownedFilterOn],
  )

  // Load full catalog size (and empty-query page) when opening Item Search.
  useEffect(() => {
    if (tab !== 'search') return undefined
    let cancelled = false
    const t = setTimeout(async () => {
      setSearchLoading(true)
      try {
        const params = itemSearchParams(ownedFilterOn ? 200 : 80)
        const res = await searchItems(params)
        if (!cancelled) {
          setSearchResults(res)
          if (res?.warning) setError(String(res.warning))
        }
      } catch (e) {
        if (!cancelled) {
          setSearchResults(null)
          setError(String(e.message || e))
        }
      } finally {
        if (!cancelled) setSearchLoading(false)
      }
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [tab, itemSearchParams, ownedFilterOn])

  useEffect(() => {
    const name = itemDetail?.name || ''
    const loading = !!itemDetail?._loading
    if (pendingSearchUpgradeRef.current != null && name && !loading) {
      const pending = pendingSearchUpgradeRef.current
      pendingSearchUpgradeRef.current = null
      searchUpgradeItemRef.current = name
      setSearchItemUpgrade(pending)
      setSearchCompareLevel((current) => (current ? current : pending))
      return undefined
    }
    if (loading && pendingSearchUpgradeRef.current != null) return undefined
    if (searchUpgradeItemRef.current === name) return undefined
    searchUpgradeItemRef.current = name
    return undefined
  }, [itemDetail?.name, itemDetail?._loading])

  useEffect(() => {
    if (!sessionReady) return undefined
    const name = searchRestoreNameRef.current
    if (!name) return undefined
    let cancelled = false
    const seq = ++itemDetailSeqRef.current
    getItemDetail(name).then((d) => {
      if (cancelled || itemDetailSeqRef.current !== seq) return
      searchRestoreNameRef.current = ''
      if (d && d.name) setItemDetail(d)
      else {
        pendingSearchUpgradeRef.current = null
        setItemDetail(null)
      }
    }).catch(() => {
      if (cancelled || itemDetailSeqRef.current !== seq) return
      searchRestoreNameRef.current = ''
      pendingSearchUpgradeRef.current = null
      setItemDetail(null)
    })
    return () => { cancelled = true }
  }, [sessionReady])

  useEffect(() => {
    if (tab !== 'search' || !itemDetail?.name) return
    itemDetailPanelRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab, itemDetail?.name])

  const races = meta?.races?.races || []
  const priorityOptions = meta?.priority_stats || []
  const classButtons = useMemo(() => meta?.classes || [], [meta])
  const levelOptions = useMemo(() => {
    const fromMeta = (meta?.character_levels || []).filter((lv) => lv >= 1 && lv <= MAX_LEVEL)
    if (fromMeta.length) return fromMeta
    return Array.from({ length: MAX_LEVEL }, (_, i) => i + 1)
  }, [meta])

  const workspaceSnapshot = useMemo(() => {
    if (!sessionReady) return null
    return buildWorkspaceSnapshot({
      tab,
      classes,
      mode,
      primaryStats,
      secondaryStats,
      tertiaryStats,
      maximizeHpRegen,
      upgrade,
      wornUpgrades,
      bisUpgrades,
      preferRanged,
      race,
      characterLevel,
      castBuffsMode,
      assumeMaxAas,
      equipment,
      bisOverrides,
      bagsQ,
      bagsLoc,
      questQ,
      selectedQuestName,
      questListCollapsed,
      questRewardUpgrade,
      mobQ,
      mobKind,
      mobEra,
      selectedMobName,
      mobListCollapsed,
      searchQ,
      searchSlot,
      searchType,
      searchClass: searchClasses.find((name) => name) || searchClass,
      searchClasses: searchClasses.filter(Boolean),
      searchClassMatch,
      searchCompareLevel,
      searchStat,
      searchStatMin,
      searchSort1,
      searchSort1Dir,
      searchSort2,
      searchSort2Dir,
      searchSort3,
      searchSort3Dir,
      searchRatioMin,
      characterCollapsed,
      searchSelectedName: itemDetail?.name || '',
      searchItemUpgrade: itemDetail?.name ? searchCompareLevel : searchItemUpgrade,
      buildName,
      selectedBuildId,
      ownedOnly,
      importMeta,
      uiSettings,
      parserLogPath,
      parserMergePets,
      parserFightId,
      parserGroupCollapsed,
      currencyCharacter,
      whatsNewSeen: whatsNewSeenId,
      wishByCharacter,
      upgradeProgressByCharacter,
      upgradeTierByCharacter,
      posManualByCharacter,
      posIgnoredByCharacter,
      posGoalClasses,
      achievementsByCharacter,
      requirementsPane,
    }, catalogFromMeta(meta))
  }, [
    sessionReady, meta, tab, classes, mode, primaryStats, secondaryStats, tertiaryStats,
    maximizeHpRegen, upgrade, wornUpgrades, bisUpgrades, preferRanged, race, characterLevel,
    castBuffsMode, assumeMaxAas, equipment, bisOverrides, bagsQ, bagsLoc, questQ,
    selectedQuestName, questListCollapsed, questRewardUpgrade, mobQ, mobKind, mobEra,
    selectedMobName, mobListCollapsed, searchQ, searchSlot, searchType, searchClass,
    searchStat, searchStatMin, searchSort1, searchSort1Dir, searchSort2, searchSort2Dir,
    searchSort3, searchSort3Dir, searchRatioMin, characterCollapsed, itemDetail, searchItemUpgrade,
    searchClasses, searchClassMatch, searchCompareLevel,
    buildName, selectedBuildId, ownedOnly, importMeta, uiSettings, parserLogPath, parserMergePets,
    parserFightId, parserGroupCollapsed, currencyCharacter, whatsNewSeenId,
    wishByCharacter, upgradeProgressByCharacter, upgradeTierByCharacter,
    posManualByCharacter, posIgnoredByCharacter, posGoalClasses,
    achievementsByCharacter, requirementsPane,
  ])
  workspaceSnapshotRef.current = workspaceSnapshot

  useEffect(() => {
    if (!sessionReady || !workspaceSnapshot) return undefined
    const handle = setTimeout(() => {
      saveWorkspaceSession(workspaceSnapshot)
    }, WORKSPACE_SAVE_DEBOUNCE_MS)
    return () => clearTimeout(handle)
  }, [sessionReady, workspaceSnapshot])

  useEffect(() => {
    const flush = () => {
      if (!sessionReadyRef.current || !workspaceSnapshotRef.current) return
      saveWorkspaceSession(workspaceSnapshotRef.current)
    }
    window.addEventListener('pagehide', flush)
    window.addEventListener('beforeunload', flush)
    return () => {
      window.removeEventListener('pagehide', flush)
      window.removeEventListener('beforeunload', flush)
    }
  }, [])

  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    document.documentElement.dataset.workspaceReady = sessionReady ? '1' : '0'
    return undefined
  }, [sessionReady])

  const trioLabel = classes.length ? classes.join(' · ') : '(none selected)'

  const equipCompareRows = useMemo(() => {
    const slots = meta?.slots || bis?.slots?.map((s) => s.slot) || []
    const sugBySlot = {}
    for (const row of suggestions?.equipment_compare || []) {
      if (row?.slot) sugBySlot[row.slot] = row
    }
    const bisBySlot = {}
    for (const row of bis?.slots || []) {
      if (row?.slot) bisBySlot[row.slot] = row
    }

    return slots.map((slot) => {
      const sug = sugBySlot[slot]
      const bisRow = bisBySlot[slot]
      const pool = slotItems[slot] || []
      const wornName = (equipment[slot] || '').trim()
      const wornLevel = clampUpgrade(wornUpgrades[slot] ?? upgrade)
      const bisLevel = clampUpgrade(bisUpgrades[slot] ?? upgrade)
      const wornItem = pool.find((it) => (it.name || '').toLowerCase() === wornName.toLowerCase())
      let wornStats = wornItem ? itemStatsAtLevel(wornItem, wornLevel) : {}
      // Suggestions may include worn stats for imported names missing from the slot pool.
      if ((!wornStats || !Object.keys(wornStats).length) && sug?.worn?.stats) {
        const sugWornName = (sug.worn?.name || '').trim().toLowerCase()
        if (!wornName || sugWornName === wornName.toLowerCase()) {
          wornStats = sug.worn.stats || {}
        }
      }

      const bis_options = []
      const pushOpt = (o) => {
        if (!o?.name) return
        if (bis_options.some((x) => x.name === o.name)) return
        bis_options.push({
          name: o.name,
          why: o.why,
          url: o.url || '',
          stats_plus0: o.stats_plus0,
          stats_plus10: o.stats_plus10,
          stats_at_upgrade: o.stats_at_upgrade || o.stats_plus10 || {},
        })
      }
      if (sug?.bis_options?.length) {
        for (const o of sug.bis_options) pushOpt(o)
      }
      if (bisRow) {
        pushOpt({
          name: bisRow.name,
          why: bisRow.why,
          url: bisRow.url || '',
          stats_plus0: bisRow.stats_plus0,
          stats_plus10: bisRow.stats_plus10,
          stats_at_upgrade: bisRow.stats_at_upgrade || bisRow.stats_plus10 || {},
        })
        for (const a of bisRow.alts || []) pushOpt(a)
      }
      if (!bis_options.length && pool.length) {
        for (const it of pool.slice(0, 40)) {
          pushOpt({
            name: it.name,
            stats_plus0: it.stats_plus0,
            stats_plus10: it.stats_plus10,
            stats_at_upgrade: it.stats_at_upgrade || it.stats_plus10 || {},
          })
        }
      }

      const selectedBis = (sug?.selected_bis || bisRow?.name || '').trim() || null
      const selectedOpt = bis_options.find((o) => o.name === selectedBis)
      const poolBis = selectedBis
        ? pool.find((it) => (it.name || '').toLowerCase() === selectedBis.toLowerCase())
        : null
      let bisStats = {}
      if (poolBis) bisStats = itemStatsAtLevel(poolBis, bisLevel)
      else if (selectedOpt) {
        bisStats = selectedOpt.stats_plus0
          ? itemStatsAtLevel(selectedOpt, bisLevel)
          : (selectedOpt.stats_at_upgrade || {})
      } else if (bisRow && bisRow.name === selectedBis) {
        bisStats = bisRow.stats_plus0
          ? itemStatsAtLevel(bisRow, bisLevel)
          : (bisRow.stats_at_upgrade || bisRow.stats_plus10 || {})
      }

      return {
        slot,
        worn: { name: wornName || null, stats: wornStats, upgrade: wornLevel },
        bis_options,
        selected_bis: selectedBis,
        bis_upgrade: bisLevel,
        deltas: selectedBis ? computeStatDeltas(wornStats, bisStats) : [],
      }
    })
  }, [suggestions, bis, equipment, slotItems, meta, wornUpgrades, bisUpgrades, upgrade])

  const resolveCompareDeltas = (row) => {
    const slot = row.slot
    const selected = bisOverrides[slot] || row.selected_bis || ''
    const wornName = (equipment[slot] || row.worn?.name || '').trim()
    const wornLevel = clampUpgrade(wornUpgrades[slot] ?? upgrade)
    const bisLevel = clampUpgrade(bisUpgrades[slot] ?? upgrade)
    const pool = slotItems[slot] || []
    let effectiveWorn = {}
    if (wornName) {
      const found = pool.find((it) => (it.name || '').toLowerCase() === wornName.toLowerCase())
      if (found) {
        effectiveWorn = itemStatsAtLevel(found, wornLevel)
      } else if (
        row.worn?.name
        && String(row.worn.name).toLowerCase() === wornName.toLowerCase()
        && row.worn?.stats
      ) {
        effectiveWorn = row.worn.stats
      }
    }
    if (!selected) return []
    // Same item + same level on both sides → no delta chips.
    if (
      wornName
      && wornName.toLowerCase() === String(selected).toLowerCase()
      && wornLevel === bisLevel
    ) return []
    const opt = (row.bis_options || []).find((o) => o.name === selected)
    let bisStats = null
    const poolBis = pool.find((it) => (it.name || '').toLowerCase() === String(selected).toLowerCase())
    if (poolBis) {
      bisStats = itemStatsAtLevel(poolBis, bisLevel)
    } else if (opt?.stats_plus0) {
      bisStats = itemStatsAtLevel(opt, bisLevel)
    } else if (opt) {
      bisStats = opt.stats_at_upgrade || opt.stats_plus10 || null
    }
    if (!bisStats && bis?.slots) {
      const slotRow = bis.slots.find((s) => s.slot === slot)
      if (slotRow && slotRow.name === selected) {
        bisStats = slotRow.stats_plus0
          ? itemStatsAtLevel(slotRow, bisLevel)
          : (slotRow.stats_at_upgrade || slotRow.stats_plus10 || {})
      } else {
        const alt = (slotRow?.alts || []).find((a) => a.name === selected)
        bisStats = alt
          ? (alt.stats_plus0 ? itemStatsAtLevel(alt, bisLevel) : (alt.stats_at_upgrade || alt.stats_plus10 || {}))
          : {}
      }
    }
    if ((!bisStats || !Object.keys(bisStats).length) && pool.length) {
      const found = pool.find((it) => (it.name || '').toLowerCase() === String(selected).toLowerCase())
      bisStats = found ? itemStatsAtLevel(found, bisLevel) : {}
    }
    return computeStatDeltas(effectiveWorn, bisStats || {}).filter((d) => Math.abs(d.delta) >= 1e-9)
  }

  const openQuestHub = useCallback((questName) => {
    const n = (questName || '').trim()
    if (!n) return
    setSelectedQuestName(n)
    setQuestQ(n)
    setTab('quests')
  }, [])

  const loadQuestDetail = useCallback(async (questName) => {
    const n = (questName || '').trim()
    if (!n) return
    const seq = ++questDetailSeqRef.current
    setQuestDetailLoading(true)
    setSelectedQuestName(n)
    setQuestDetailError('')
    setError('')
    const inv = importMeta?.all_items || []
    try {
      const local = await getQuestDetail({
        name: n,
        fetch: false,
        inventory_items: inv,
      })
      if (questDetailSeqRef.current !== seq) return
      setQuestDetail(local)
      setQuestDetailLoading(false)
      try {
        const d = await getQuestDetail({
          name: n,
          fetch: true,
          inventory_items: inv,
        })
        if (questDetailSeqRef.current !== seq) return
        setQuestDetail(d)
      } catch (wikiErr) {
        if (questDetailSeqRef.current !== seq) return
        setQuestDetailError(`eqlwiki steps unavailable: ${wikiErr.message || wikiErr}`)
      }
    } catch (e) {
      if (questDetailSeqRef.current !== seq) return
      setQuestDetail(null)
      setQuestDetailError(String(e.message || e))
      setError(String(e.message || e))
    } finally {
      if (questDetailSeqRef.current === seq) setQuestDetailLoading(false)
    }
  }, [importMeta])

  useEffect(() => {
    if (tab !== 'quests') return undefined
    let cancelled = false
    const t = setTimeout(async () => {
      setQuestLoading(true)
      try {
        const res = await listQuests({ q: questQ || '', limit: 120 })
        if (!cancelled) setQuestResults(res)
      } catch (e) {
        if (!cancelled) {
          setQuestResults(null)
          setError(String(e.message || e))
        }
      } finally {
        if (!cancelled) setQuestLoading(false)
      }
    }, 220)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [tab, questQ])

  useEffect(() => {
    if (tab !== 'quests' || !selectedQuestName) return
    loadQuestDetail(selectedQuestName)
  }, [tab, selectedQuestName, loadQuestDetail])

  const loadMobDetail = useCallback(async (mobName) => {
    const n = (mobName || '').trim()
    if (!n) return
    const seq = ++mobDetailSeqRef.current
    setMobDetailLoading(true)
    setSelectedMobName(n)
    setMobDetailError('')
    setError('')
    try {
      const local = await getMobDetail({ name: n, fetch: false })
      if (mobDetailSeqRef.current !== seq) return
      if (local?.error) {
        setMobDetail(null)
        setMobDetailError(String(local.error))
        setError(String(local.error))
        return
      }
      setMobDetail(local)
      setMobDetailLoading(false)
      try {
        const d = await getMobDetail({ name: n, fetch: true })
        if (mobDetailSeqRef.current !== seq) return
        if (d?.error) {
          setMobDetailError(String(d.error))
          return
        }
        setMobDetail(d)
      } catch (wikiErr) {
        if (mobDetailSeqRef.current !== seq) return
        setMobDetailError(`eqlwiki detail unavailable: ${wikiErr.message || wikiErr}`)
      }
    } catch (e) {
      if (mobDetailSeqRef.current !== seq) return
      setMobDetail(null)
      setMobDetailError(String(e.message || e))
      setError(String(e.message || e))
    } finally {
      if (mobDetailSeqRef.current === seq) setMobDetailLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab !== 'mobs') return undefined
    let cancelled = false
    const t = setTimeout(async () => {
      setMobLoading(true)
      try {
        const res = await listMobs({
          q: mobQ || '',
          kind: mobKind && mobKind !== 'all' ? mobKind : '',
          era: mobEra && mobEra !== 'all' ? mobEra : '',
          limit: 120,
        })
        if (!cancelled) setMobResults(res)
      } catch (e) {
        if (!cancelled) {
          setMobResults(null)
          setError(String(e.message || e))
        }
      } finally {
        if (!cancelled) setMobLoading(false)
      }
    }, 220)
    return () => {
      cancelled = true
      clearTimeout(t)
    }
  }, [tab, mobQ, mobKind, mobEra])

  useEffect(() => {
    if (tab !== 'mobs' || !selectedMobName) return
    loadMobDetail(selectedMobName)
  }, [tab, selectedMobName, loadMobDetail])

  useEffect(() => {
    if (tab !== 'currencies') return undefined
    const name = (currencyCharacter || '').trim()
    if (!name) {
      setCurrencyView(null)
      setCurrencyStatus('idle')
      return undefined
    }
    let cancelled = false
    const handle = setTimeout(() => {
      setCurrencyStatus('loading')
      getCurrencies(name).then((view) => {
        if (cancelled) return
        setCurrencyView(view)
        setCurrencyStatus('ready')
      }).catch((err) => {
        if (cancelled) return
        setCurrencyStatus('error')
        setError(String(err.message || err))
      })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(handle)
    }
  }, [tab, currencyCharacter])

  useEffect(() => {
    if (tab !== 'currencies') return undefined
    const name = (currencyCharacter || '').trim()
    if (!name) return undefined
    let cancelled = false
    const load = () => {
      getCurrencies(name).then((view) => {
        if (cancelled) return
        setCurrencyView(view)
        setCurrencyStatus('ready')
      }).catch(() => {})
    }
    const timer = setInterval(load, 20000)
    const stream = openParserStream({
      fight: () => load(),
      message: () => load(),
    })
    return () => {
      cancelled = true
      clearInterval(timer)
      stream.close()
    }
  }, [tab, currencyCharacter])

  useEffect(() => {
    const stream = openParserStream({
      events: ['progress', 'upgrade'],
      progress: (data) => setParserBusy(!(data && data.done)),
      upgrade: (data) => setParserBusy(!!(data && data.active && !data.done)),
    })
    return () => stream.close()
  }, [])

  const wishCharacter = resolveActiveCharacter({
    parserLogPath,
    currencyCharacter,
    inventorySource: importMeta?.source || '',
  })

  useEffect(() => {
    const loadout = loadoutKey(classes, characterLevel)
    const next = overlayTargetKey(wishCharacter, loadout)
    if (overlayTargetRef.current == null) {
      overlayTargetRef.current = next
      return undefined
    }
    if (overlayTargetRef.current === next) return undefined
    overlayTargetRef.current = next
    const desk = typeof window !== 'undefined' ? window.eqDesktop : null
    if (!desk?.getOverlayState || !desk?.openOverlay) return undefined
    let cancel = false
    desk.getOverlayState().then((state) => {
      if (cancel || !state) return
      for (const payload of overlayRetargetRequests(state, {
        character: wishCharacter || '',
        loadout,
      })) {
        desk.openOverlay(payload).catch(() => {})
      }
    }).catch(() => {})
    return () => { cancel = true }
  }, [wishCharacter, classes, characterLevel])

  useEffect(() => {
    setError('')
  }, [tab])
  const syncSnapshot = useMemo(() => snapshotFromWorkspace({
    wishByCharacter,
    upgradeProgressByCharacter,
    upgradeTierByCharacter,
    posManualByCharacter,
    posIgnoredByCharacter,
    achievementsByCharacter,
    importMeta,
    inventoryCharacter: wishCharacter,
  }), [
    wishByCharacter,
    upgradeProgressByCharacter,
    upgradeTierByCharacter,
    posManualByCharacter,
    posIgnoredByCharacter,
    achievementsByCharacter,
    importMeta,
    wishCharacter,
  ])
  const applySync = useCallback((next) => {
    if (!next) return
    if (next.wishByCharacter) setWishByCharacter(next.wishByCharacter)
    if (next.upgradeProgressByCharacter) setUpgradeProgressByCharacter(next.upgradeProgressByCharacter)
    if (next.upgradeTierByCharacter) setUpgradeTierByCharacter(next.upgradeTierByCharacter)
    if (next.posManualByCharacter) setPosManualByCharacter(next.posManualByCharacter)
    if (next.posIgnoredByCharacter) setPosIgnoredByCharacter(next.posIgnoredByCharacter)
    if (next.achievementsByCharacter) setAchievementsByCharacter(next.achievementsByCharacter)
    if (next.importMeta) setImportMeta(next.importMeta)
  }, [])
  const wishNames = wishNamesFor(wishByCharacter, wishCharacter)
  const toggleWishItem = useCallback((itemName) => {
    setWishByCharacter((current) => toggleWish(current, wishCharacter, itemName))
  }, [wishCharacter])

  const dashboardTab = tab === 'overview' || tab === 'loot' || tab === 'leveling' || tab === 'raids'
  const navItems = [
    { id: 'overview', label: 'Overview' },
    { id: 'loot', label: 'Loot' },
    { id: 'leveling', label: 'Leveling' },
    { id: 'raids', label: 'Raid targets' },
    { id: 'companion', label: 'Companion' },
    { id: 'maps', label: 'Maps' },
    { id: 'bis', label: 'Best in Slot' },
    { id: 'sim', label: 'Simulator' },
    { id: 'upgrades', label: 'Upgrade Priority' },
    { id: 'requirements', label: 'Requirements' },
    { id: 'wishlist', label: 'Wish list' },
    { id: 'character', label: 'Character' },
    { id: 'currencies', label: 'Currencies' },
    { id: 'quests', label: 'Quest Hub' },
    { id: 'mobs', label: 'Mobs' },
    { id: 'search', label: 'Item Search' },
    { id: 'parser', label: 'Parser' },
    { id: 'alerts', label: 'Overlays & Alerts' },
    { id: 'keep', label: 'Keep Advisor' },
  ]
  const activeWorkspace = workspaceForTab(tab)
  const openTab = (nextTab, pane) => {
    const resolved = resolveTab(nextTab)
    setTab(resolved)
    if (resolved === 'alerts') setAlertsPane(pane === 'rules' ? 'rules' : 'overlays')
  }
  const openWorkspace = (workspace) => {
    if (workspace.tabs.some((row) => row.id === tab)) return
    openTab(workspace.defaultTab)
  }
  const simClassDecision = simulatorRecalcDecision(classes, characterLevel)

  const unmatchedNames = (importMeta?.unmatched || [])
    .map((u) => (typeof u === 'string' ? u : (u.name || u.base_name || '')))
    .filter(Boolean)
  const allImportedItems = importMeta?.all_items || []
  const wornSlotCount = Object.keys(importMeta?.equipment || equipment || {}).length
  const inventoryView = inventoryPanelState({
    files: inventoryFiles,
    selectedName: inventoryCharacterName,
    importedName: importMeta?.source || '',
    importedAt: importedAt || eqInventoryInfo?.mtimeMs || null,
    items: allImportedItems,
    now: nowTick,
  })

  const renderCharacterItem = useCallback((node, ctx) => (
    <>
      <CatalogItemName
        name={node.catalogName || node.displayName}
        label={node.displayName}
        allowWiki={!node.unknown}
        className="zone-link character-item-name"
        {...catalogItemNameProps}
        openMenu={(item, event, opts) => {
          catalogItemNameProps.openMenu(item, event, { ...opts, allowWiki: !node.unknown })
          if (ctx && typeof ctx.onLocate === 'function' && node.key) ctx.onLocate(node.key)
        }}
      />
      <WishPin
        name={node.catalogName || node.displayName}
        pinned={isWished(wishByCharacter, wishCharacter, node.catalogName || node.displayName)}
        onToggle={toggleWishItem}
      />
    </>
  ), [catalogItemNameProps, wishByCharacter, wishCharacter, toggleWishItem])

  useEffect(() => {
    if (tab !== 'requirements' && tab !== 'wishlist') return undefined
    let cancelled = false
    const copies = copiesFromImport(importMeta)
    const items = []
    const seen = new Set()
    const addItem = (row) => {
      const key = String(row.name || '').toLowerCase()
      if (!key || seen.has(key)) return
      seen.add(key)
      items.push(row)
    }
    for (const slot of bis?.slots || []) {
      if (!slot?.name) continue
      const manual = upgradeTierByCharacter[wishCharacter]?.[slot.name]
      addItem({
        id: slot.slot,
        name: slot.name,
        slot: slot.slot,
        score: slot.score,
        target_tier: clampUpgrade(upgrade),
        progress: upgradeProgressByCharacter[wishCharacter]?.[slot.name] || 0,
        ...(manual == null ? {} : { current_tier: manual }),
      })
    }
    for (const name of wishNamesFor(wishByCharacter, wishCharacter)) {
      const manual = upgradeTierByCharacter[wishCharacter]?.[name]
      addItem({
        id: `wish:${name}`,
        name,
        slot: '',
        score: null,
        target_tier: clampUpgrade(upgrade),
        progress: upgradeProgressByCharacter[wishCharacter]?.[name] || 0,
        ...(manual == null ? {} : { current_tier: manual }),
      })
    }
    const timer = setTimeout(async () => {
      try {
        const plan = await postUpgradePlan({ character: wishCharacter, items, copies })
        if (!cancelled) setRequirementsPlan(plan)
      } catch (err) {
        if (!cancelled) setError(String(err.message || err))
      }
      let offers = []
      if (wishCharacter) {
        try {
          const loot = await getParserLoot(wishCharacter)
          offers = (loot?.gives || []).map((row) => ({
            item: row.item,
            qty: row.qty,
            npc: row.npc,
          }))
        } catch (_) {
          offers = []
        }
      }
      try {
        const pos = await postPlaneOfSky({
          character: wishCharacter,
          achievements_text: achievementsByCharacter[wishCharacter] || '',
          offers,
          owned: copies.map((row) => ({ name: row.name, count: row.count })),
          manual: posManualByCharacter[wishCharacter] || {},
          ignored: posIgnoredByCharacter[wishCharacter] || [],
          goal_classes: [...(classes || []), ...(posGoalClasses || [])],
          linked_names: items.map((row) => row.name),
          inventory_runes: inventoryRuneCounts(copies),
        })
        if (!cancelled) setPosView(pos)
      } catch (err) {
        if (!cancelled) setError(String(err.message || err))
      }
    }, 200)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [
    tab, bis, upgrade, importMeta, wishCharacter, wishByCharacter,
    upgradeTierByCharacter, upgradeProgressByCharacter, achievementsByCharacter,
    posManualByCharacter, posIgnoredByCharacter, posGoalClasses, classes,
  ])

  const setItemProgress = useCallback((name, value) => {
    const n = Math.max(0, Math.min(1024, Math.trunc(Number(value) || 0)))
    setUpgradeProgressByCharacter((current) => ({
      ...current,
      [wishCharacter]: { ...(current[wishCharacter] || {}), [name]: n },
    }))
  }, [wishCharacter])

  const setItemTier = useCallback((name, value) => {
    setUpgradeTierByCharacter((current) => {
      const inner = { ...(current[wishCharacter] || {}) }
      if (value === '' || value == null) delete inner[name]
      else inner[name] = Math.max(0, Math.min(11, Math.trunc(Number(value) || 0)))
      return { ...current, [wishCharacter]: inner }
    })
  }, [wishCharacter])

  const setPosManual = useCallback((quest, flag) => {
    setPosManualByCharacter((current) => ({
      ...current,
      [wishCharacter]: { ...(current[wishCharacter] || {}), [quest]: flag },
    }))
  }, [wishCharacter])

  const ignorePosTest = useCallback((quest) => {
    setPosIgnoredByCharacter((current) => {
      const list = current[wishCharacter] || []
      if (list.includes(quest)) return current
      return { ...current, [wishCharacter]: [...list, quest] }
    })
  }, [wishCharacter])

  const blockingJobs = blockingLoadJobs(loadJobs)

  return (
    <div className="app" data-workspace-ready={sessionReady ? '1' : '0'} data-active-tab={tab} data-active-workspace={activeWorkspace.id} data-leaf-tabs={navItems.length}>
      <SyncBridge snapshot={syncSnapshot} onApply={applySync} enabled={sessionReady} />
      <LoadingOverlay
        open={blockingJobs.length > 0}
        jobs={blockingJobs}
        funnyTips={uiSettings.funnyLoadingTips !== false}
        light={parserBusy}
      />
      {inventoryDropActive && (
        <div className="inventory-drop-overlay" role="status">
          Drop Inventory.txt to import
        </div>
      )}
      {isDesktopApp ? <TitleBar /> : null}
      <LiveStatusBar
        logPath={parserLogPath}
        onLogPath={setParserLogPath}
        onOpenParser={() => openTab('parser')}
      />
      <header className="app-header">
        <div>
          <h1>EQ Legends — BiS + Build Simulator</h1>
          <p>
            Local BiS planner & simulator
            {meta?.catalog_weapons ? ` · ${meta.catalog_weapons} catalog weapons` : ''}
            {meta?.version ? ` · v${meta.version}` : ''}
          </p>
        </div>
        <div className="header-actions">
          <AskAiControl
            tab={tab}
            snapshot={{
              character: wishCharacter || '',
              classes,
              level: characterLevel,
              race,
              upgrade,
              equipment,
              wornUpgrades,
              bisUpgrades,
              bisOverrides,
              bis,
              slotItems,
              slots: meta?.slots || [],
              parser: parserSummary,
              buildName,
              view: tab,
              currencies: currencyView,
            }}
          />
          <SyncStatusIndicatorHost onOpen={() => setSettingsOpen(true)} />
          <button
            type="button"
            className="header-text-btn"
            onClick={() => setShortcutsOpen(true)}
          >
            Shortcuts
          </button>
          <button
            type="button"
            className="header-text-btn"
            onClick={() => setCreditsOpen(true)}
          >
            Credits
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Help"
            aria-label="Open help"
            onClick={() => setAppHelpOpen(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M9.5 9.5a2.5 2.5 0 1 1 3.6 2.2c-.8.4-1.1.8-1.1 1.8" />
              <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Settings"
            aria-label="Open settings"
            onClick={() => setSettingsOpen(true)}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M12 2.8v2.2M12 19v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.8 12h2.2M19 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6" />
            </svg>
          </button>
          <span className="ui-build-badge" title="App version">{meta?.version ? `Version ${meta.version}` : "Version …"}</span>
        </div>
      </header>

      <div className="app-shell">
        <nav className="side-nav" aria-label="Main" data-testid="workspace-nav">
          <div className="side-nav-heading">Menu</div>
          {WORKSPACES.map((workspace) => (
            <button
              key={workspace.id}
              type="button"
              className={activeWorkspace.id === workspace.id ? 'active' : ''}
              data-testid={`workspace-${workspace.id}`}
              onClick={() => openWorkspace(workspace)}
            >
              {workspace.label}
            </button>
          ))}
          {isDesktopApp && (
            <div className="side-nav-quit">
              <button type="button" className="quit-app-btn" onClick={quitDesktopApp}>
                Quit
              </button>
            </div>
          )}
        </nav>

        <div className="main-pane">
          <div className="workspace-subtabs" role="tablist" aria-label={`${activeWorkspace.label} pages`} data-testid="workspace-subtabs">
            {activeWorkspace.tabs.map((row) => (
              <button
                key={`${row.id}-${row.pane || row.label}`}
                type="button"
                role="tab"
                aria-selected={subtabIsActive(tab, alertsPane, row)}
                className={subtabIsActive(tab, alertsPane, row) ? 'active' : ''}
                data-testid={`subtab-${row.pane || row.id}`}
                onClick={() => openTab(row.id, row.pane)}
              >
                {row.label}
              </button>
            ))}
          </div>
          {(trioIsProminent(tab) || classes.length > 0) ? (
            <div className={`trio-banner${trioIsProminent(tab) ? '' : ' trio-banner-compact'}`} aria-live="polite">
              <span className="label">Selected trio</span>
              <span className="trio-value">{trioLabel}</span>
            </div>
          ) : null}

          <div className="panel" hidden={dashboardTab || tab === 'parser' || tab === 'alerts' || tab === 'keep'}>
            <div className="row">
              <div className="field" style={{ minWidth: '100%' }}>
                <label>Classes (pick up to 3)</label>
                <div className="class-picks">
                  {classButtons.map((c) => {
                    const on = classes.includes(c)
                    const disabled = !on && classes.length >= 3
                    return (
                      <button key={c} className={on ? 'on' : ''} disabled={disabled} onClick={() => toggleClass(c)}>
                        {c}
                      </button>
                    )
                  })}
                </div>
                {tab === 'sim' && simClassDecision.hint ? (
                  <p className="note" data-testid="sim-class-hint">{simClassDecision.hint}</p>
                ) : null}
              </div>
              {tab === 'bis' && (
                <>
                  <div className="field">
                    <label>Mode</label>
                    <select value={mode} onChange={(e) => setMode(e.target.value)}>
                      <option value="priority">Priority Stat</option>
                      <option value="max">Max All Stats</option>
                      <option value="ai">AI Choice</option>
                    </select>
                    <span className="muted mode-hint">
                      Priority Stat · Max All Stats · AI Choice
                    </span>
                  </div>
                  {mode === 'priority' && (
                    <div className="field" style={{ minWidth: '100%' }}>
                      <label>Priority tiers (empty allowed)</label>
                      <div className="priority-tiers">
                        <TierSelects
                          label="Primary"
                          values={primaryStats}
                          options={priorityOptions}
                          onChange={(i, v) => setTierAt(setPrimaryStats, i, v)}
                        />
                        <TierSelects
                          label="Secondary"
                          values={secondaryStats}
                          options={priorityOptions}
                          onChange={(i, v) => setTierAt(setSecondaryStats, i, v)}
                        />
                        <TierSelects
                          label="Tertiary"
                          values={tertiaryStats}
                          options={priorityOptions}
                          onChange={(i, v) => setTierAt(setTertiaryStats, i, v)}
                        />
                      </div>
                      <p className="note priority-defaults-note">
                        Defaults from selected classes — change any dropdown
                      </p>
                    </div>
                  )}
                  <div className="field">
                    <label>HP regen</label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.35rem' }}>
                      <input
                        type="checkbox"
                        checked={maximizeHpRegen}
                        onChange={(e) => setMaximizeHpRegen(e.target.checked)}
                      />
                      <span className="muted">Maximize HP regen</span>
                    </label>
                  </div>
                  <div className="field">
                    <label>Upgrade +0…+11</label>
                    <input
                      type="range"
                      min={0}
                      max={11}
                      value={upgrade}
                      onChange={(e) => setUpgrade(Number(e.target.value))}
                    />
                    <span className="muted">+{upgrade}</span>
                  </div>
                  <div className="field">
                    <label>Character Level (max {MAX_LEVEL})</label>
                    <select
                      value={characterLevel}
                      onChange={(e) => setCharacterLevel(Math.min(MAX_LEVEL, Number(e.target.value)))}
                    >
                      {levelOptions.map((lv) => (
                        <option key={lv} value={lv}>{lv}</option>
                      ))}
                    </select>
                    <span className="muted" style={{ fontSize: '0.75rem' }}>DW vs 2H model</span>
                  </div>
                  <div className="field">
                    <label>Prefer ranged damage</label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginTop: '0.35rem' }}>
                      <input
                        type="checkbox"
                        checked={preferRanged}
                        onChange={(e) => setPreferRanged(e.target.checked)}
                      />
                      <span className="muted">RANGE BiS by DMG/DLY ratio</span>
                    </label>
                  </div>
                  <div className="field">
                    <label>&nbsp;</label>
                    <button className="primary" disabled={loading} onClick={runBis}>
                      {loading ? 'Calculating…' : 'Update BiS'}
                    </button>
                  </div>
                  <div className="field">
                    <label>&nbsp;</label>
                    <button
                      disabled={loading || classes.length < 1}
                      onClick={async () => {
                        setExportMsg('Exporting XLSX…')
                        try {
                          const r = await exportXlsx(classes)
                          setExportMsg(r.ok ? `XLSX refreshed: ${r.path}` : `Export rc=${r.returncode} ${r.path || ''}`)
                        } catch (e) {
                          setExportMsg(String(e.message || e))
                        }
                      }}
                    >
                      Export XLSX
                    </button>
                  </div>
                </>
              )}
              {tab === 'sim' && (
                <>
                  <div className="field">
                    <label>Race</label>
                    <select value={race} onChange={(e) => setRace(e.target.value)}>
                      {races.map((r) => (
                        <option key={r.id} value={r.name}>{r.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Character Level (max {MAX_LEVEL})</label>
                    <select
                      value={characterLevel}
                      onChange={(e) => setCharacterLevel(Math.min(MAX_LEVEL, Number(e.target.value)))}
                    >
                      {levelOptions.map((lv) => (
                        <option key={lv} value={lv}>{lv}</option>
                      ))}
                    </select>
                    <span className="muted" style={{ fontSize: '0.75rem' }}>Pools use race+class+STA (EQLT)</span>
                  </div>
                  <div className="field">
                    <label>Cast Buffs</label>
                    <select value={castBuffsMode} onChange={(e) => setCastBuffsMode(e.target.value)}>
                      <option value="off">Off</option>
                      <option value="quick">Quick Buff (at Character Level)</option>
                    </select>
                    <span className="muted" style={{ fontSize: '0.75rem' }}>
                      Trio casters → best stacking lines castable at level {characterLevel}
                    </span>
                  </div>
                  <div className="field">
                    <label className="check">
                      <input type="checkbox" checked={assumeMaxAas} onChange={(e) => setAssumeMaxAas(e.target.checked)} />
                      Max AAs (sheet)
                    </label>
                  </div>
                  <div className="field">
                    <label>Default upgrade +0…+11</label>
                    <input
                      type="range"
                      min={0}
                      max={11}
                      value={upgrade}
                      onChange={(e) => setUpgrade(Number(e.target.value))}
                    />
                    <span className="muted">+{upgrade}</span>
                    <button
                      type="button"
                      style={{ marginTop: '0.35rem' }}
                      onClick={applyUpgradeToAllSlots}
                      title="Copy this default onto every Worn and BiS slot"
                    >
                      Apply to all slots
                    </button>
                    <span className="muted" style={{ fontSize: '0.72rem' }}>
                      Each row has its own +N; import sets Worn from Inventory.txt
                    </span>
                  </div>
                  <div className="field">
                    <label>&nbsp;</label>
                    <button className="primary" disabled={loading || !simClassDecision.recalc} onClick={runSim}>
                      {loading ? 'Updating…' : 'Apply / Recalculate'}
                    </button>
                  </div>
                </>
              )}
            </div>
            {(tab === 'bis' || tab === 'sim') && (
              <div
                className={uiSettings.compactBadges !== false ? 'badge-row-compact' : undefined}
                style={{ marginTop: '0.75rem', display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}
              >
                <span className="badge">Default +{upgrade}</span>
                {tab === 'sim' && (
                  <span className="badge">
                    Per-slot +N
                  </span>
                )}
                <span className="badge warn">Haste: highest item + spell (cap 175/185)</span>
                {preferRanged && <span className="badge">Prefer ranged</span>}
                {maximizeHpRegen && <span className="badge">Max HP regen</span>}
                {bis?.dual_wield_enabled && (
                  <span className="badge">
                    DW vs 2H @L{bis.character_level ?? characterLevel}
                    {bis?.dual_wield_eval?.mode ? ` · ${bis.dual_wield_eval.mode}` : ''}
                  </span>
                )}
                {bis?.haste_in_loadout?.[0] && (
                  <span className="badge">
                    BiS haste: {bis.haste_in_loadout[0].name} +{bis.haste_in_loadout[0].haste}%
                  </span>
                )}
              </div>
            )}
          </div>

          {dashboardTab && (
            <>
              {tab === 'overview' && (
                <OverviewPanel
                  character={wishCharacter}
                  wishes={wishNames}
                  onOpenTab={openTab}
                />
              )}
              {tab === 'loot' && <LootPanel character={wishCharacter} wishes={wishNames} />}
              {tab === 'leveling' && <LevelingPanel character={wishCharacter} />}
              {tab === 'raids' && (
                <RaidsPanel character={wishCharacter} onSelectMob={(name) => { setSelectedMobName(name); openTab('mobs') }} />
              )}
            </>
          )}

          {(tab === 'companion' || tab === 'maps') && (
            <>
              {tab === 'companion' && (
                <CompanionPanel
                  character={wishCharacter}
                  loadout={loadoutKey(classes, characterLevel)}
                  classes={classes}
                  level={characterLevel}
                  race={race}
                  equipment={equipment}
                  wornUpgrades={wornUpgrades}
                  items={allImportedItems}
                  ui={uiSettings}
                  onUi={(next) => {
                    if (!next || typeof next !== 'object') return
                    const merged = { ...uiSettings, ...next }
                    setUiSettings(merged)
                    saveUiSettings(merged)
                    applyThemeToDocument(merged.theme)
                  }}
                />
              )}
              {tab === 'maps' && (
                <MapsPanel
                  character={wishCharacter}
                />
              )}
            </>
          )}

          {error && <div className="error" style={{ marginBottom: '1rem' }}>{error}</div>}
          {exportMsg && <div className="note" style={{ marginBottom: '1rem' }}>{exportMsg}</div>}
          {importMsg && <div className="note" style={{ marginBottom: '1rem' }}>{importMsg}</div>}

          {tab === 'bis' && !classes.length && (
            <div className="panel">
              <p className="muted" style={{ margin: 0 }}>Select 1–3 classes, then Update BiS.</p>
            </div>
          )}

          {tab === 'bis' && bis && (
            <div className="panel">
              <p className="muted" style={{ marginTop: 0 }}>
                Mode: <strong>{bis.mode}</strong>
                {bis.priority_stat ? <> · Priority: <strong>{bis.priority_stat}</strong></> : null}
                {(bis.primary_stats || []).length ? (
                  <> · Primary: <strong>{(bis.primary_stats || []).join(', ')}</strong></>
                ) : null}
                {(bis.secondary_stats || []).length ? (
                  <> · Secondary: <strong>{(bis.secondary_stats || []).join(', ')}</strong></>
                ) : null}
                {(bis.tertiary_stats || []).length ? (
                  <> · Tertiary: <strong>{(bis.tertiary_stats || []).join(', ')}</strong></>
                ) : null}
                {bis.maximize_hp_regen ? <> · <strong>HP regen maximized</strong></> : null}
                <> · Pool: {bis.pool_size} gear (any selected class)</>
                {bis.weapon_pool_size != null ? <> · Weapons pool: {bis.weapon_pool_size}</> : null}
                <> · Stats / ratios at <strong>+{bis.upgrade ?? upgrade}</strong></>
                <> · Level <strong>{bis.character_level ?? characterLevel}</strong></>
                <> · Weapons &amp; armor: any selected class (multi-class preferred on ties)</>
              </p>
              {bis.dual_wield_enabled ? (
                <p className="note" style={{ marginTop: '0.5rem' }}>
                  Dual-wield classes: primary/secondary chosen as the best DW pair or two-hander
                  (formulas stay in the API only).
                </p>
              ) : null}
              <p className="note" style={{ marginTop: '0.5rem' }}>
                ANY1/ANY2 are the two worn Any Slots — BiS scored on stats only (weapon damage ignored);
                filled after dedicated slots from leftover gear.
              </p>
              <label className="muted" style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center', marginTop: '0.5rem' }}>
                <input
                  type="checkbox"
                  checked={ownedOnly}
                  onChange={(event) => setOwnedOnly(event.target.checked)}
                />
                Owned only
              </label>
              <p className="note" style={{ marginTop: '0.35rem' }}>
                An Owned badge marks a name from the last import. Owned only ranks each slot again using only owned items (worn, bags, bank, shared bank, Dragon&apos;s Hoard, storage, and any other imported container). Scoring, class, level, and the single-haste rule stay the same, and a copy&apos;s +N is used when the import recorded one. A slot stays empty when nothing owned fits it.
              </p>
              <div className="grid-slots">
                {bisSlots.map((s) => (
                  <div className="slot-card" key={s.slot}>
                    <h3>{slotLabel(s.slot)}{s.haste ? ` · Haste +${s.haste}%` : ''}</h3>
                    <div className="item-name">
                      {s.name ? <ItemIcon name={s.name} /> : null}
                      {s.name ? (
                        <>
                        <BisItemName
                          name={s.name}
                          onHover={(e) => {
                            const { x, y } = tipCoordsFromPointer(e)
                            showHoverTip({
                              name: s.name,
                              statsText: itemTipStatsText(s, upgrade),
                              x,
                              y,
                              image: itemImageUrl(s.name),
                            })
                          }}
                          onMove={moveHoverTip}
                          onLeave={hideHoverTip}
                          onOpenMenu={openMobDropMenu}
                        />
                        <OwnedBadge owned={isOwnedName(s.name, ownedNames, s.itemID)} />
                        <WishPin
                          name={s.name}
                          pinned={isWished(wishByCharacter, wishCharacter, s.name)}
                          onToggle={toggleWishItem}
                        />
                        </>
                      ) : (
                        bis?.owned_only ? 'Nothing owned fits this slot.' : '—'
                      )}
                    </div>
                    <div className="meta">
                      {s.zone ? (
                        <button
                          type="button"
                          className="zone-link"
                          onClick={() => openZone(s.zone, s.drops_mobs || '')}
                        >
                          {s.zone}
                        </button>
                      ) : (
                        'Unknown zone'
                      )}
                      {s.classes_str ? ` · ${s.classes_str}` : ''}
                      {s.is_weapon && (s.ratio_at_upgrade != null || s.ratio_plus10 != null)
                        ? ` · Ratio@+${upgrade} ${Number(s.ratio_at_upgrade ?? s.ratio_plus10).toFixed(4)}`
                        : ''}
                    </div>
                    {displayWhy(s) ? <div className="why">{displayWhy(s)}</div> : null}
                    <div className="stats-line">+0 {fmtStats(s.stats_plus0, SHOW0) || '—'}</div>
                    <div className="stats-line">
                      +{upgrade} {fmtStats(s.stats_at_upgrade || (upgrade === 10 ? s.stats_plus10 : null), SHOW_UP) || fmtStats(s.stats_plus10, SHOW10) || '—'}
                    </div>
                    {s.alts?.length > 0 && (
                      <details className="alts" open>
                        <summary>Alternates ({s.alts.length})</summary>
                        <ul>
                          {s.alts.map((a) => (
                            <AltRow
                              key={a.name}
                              a={a}
                              upgrade={upgrade}
                              owned={isOwnedName(a.name, ownedNames, a.itemID)}
                              wish={isWished(wishByCharacter, wishCharacter, a.name)}
                              onShowTip={showHoverTip}
                              onMoveTip={moveHoverTip}
                              onHideTip={hideHoverTip}
                              onOpenMenu={openMobDropMenu}
                              onWish={toggleWishItem}
                            />
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'requirements' && (
            <div className="panel">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Requirements</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                XP and motes use the Currencies ledger for {wishCharacter || 'the character you set on Currencies'}.
                Turn-in items use the last inventory import. A copy with no +N is not treated as +0.
              </p>
              <label className="gold" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', marginBottom: '0.75rem' }}>
                Import achievements
                <input
                  type="file"
                  accept=".txt,text/plain"
                  style={{ display: 'none' }}
                  onChange={(event) => {
                    const file = event.target.files && event.target.files[0]
                    event.target.value = ''
                    if (!file) return
                    file.text().then((text) => {
                      setAchievementsByCharacter((current) => ({
                        ...current,
                        [wishCharacter]: String(text || '').slice(0, 200000),
                      }))
                    }).catch((err) => setError(String(err.message || err)))
                  }}
                />
              </label>
              <RequirementsPanel
                plan={requirementsPlan}
                pos={posView}
                pane={requirementsPane}
                onPane={setRequirementsPane}
                onProgress={setItemProgress}
                onTier={setItemTier}
                sortByScore={requirementsSortScore}
                onSortByScore={setRequirementsSortScore}
                onManual={setPosManual}
                onIgnore={ignorePosTest}
              />
            </div>
          )}

          {tab === 'wishlist' && (
            <div className="panel">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Wish list</h2>
              <WishListPanel
                names={wishNames}
                plan={requirementsPlan}
                isOwned={(name) => isOwnedName(name, ownedNames)}
                onUnpin={toggleWishItem}
              />
            </div>
          )}

          {tab === 'character' && (
            <div className="panel item-search">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Character</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Worn gear, then items that can be merged, then bags, bank, shared bank, Dragon&apos;s Hoard, storage, and depot.
                Section headers collapse. Hover a name for catalog stats. Click it for Item Search or eqlwiki. A name with no wiki page does not offer eqlwiki.
              </p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem', alignItems: 'center' }}>
                {isDesktopApp && (
                  <>
                    <button
                      type="button"
                      onClick={pickEqInstallFolder}
                      title="Point once at your EverQuest Legends install folder"
                    >
                      {eqInstallFolder ? 'Change EQ folder' : 'Set EQ folder'}
                    </button>
                    <button
                      type="button"
                      className="primary"
                      onClick={() => updateInventoryFromEqFolder({ switchTab: 'character' })}
                      title="Find the newest *-Inventory.txt in your EQ install folder and import it"
                    >
                      Update from EQ folder
                    </button>
                  </>
                )}
                <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                  <input
                    type="checkbox"
                    checked={replaceInventory}
                    onChange={(event) => setReplaceInventory(event.target.checked)}
                  />
                  Replace everything
                </label>
                <label className="gold" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 0.85rem', borderRadius: 8, border: '1px solid #b8962e', background: 'var(--accent)', color: 'var(--accent-text)', fontWeight: 600, cursor: 'pointer' }}>
                  Import Inventory.txt
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files && e.target.files[0]
                      e.target.value = ''
                      if (f) onImportFile(f, { switchTab: 'character' })
                    }}
                  />
                </label>
              </div>
              {isDesktopApp && (
                <InventoryWatchStatus
                  folder={eqInstallFolder}
                  files={inventoryFiles}
                  selectedName={inventoryCharacterName}
                  onSelect={onInventoryCharacter}
                  autoImport={autoImport}
                  onAutoImport={onAutoImportChange}
                  importedName={importMeta?.source || ''}
                  importedAt={importedAt || eqInventoryInfo?.mtimeMs || null}
                  now={nowTick}
                />
              )}
              <CharacterPanel
                importMeta={importMeta}
                query={bagsQ}
                onQuery={setBagsQ}
                renderItemName={renderCharacterItem}
                collapsed={characterCollapsed}
                onCollapsedChange={setCharacterCollapsed}
                onClearSection={(section) => {
                  const next = clearSection(importMeta, section, localSectionStamp())
                  if (!next) return
                  setImportMeta(next)
                  setEquipment(next.equipment || {})
                  setWornUpgrades(next.wornUpgrades || {})
                }}
              />
            </div>
          )}

          {tab === 'quests' && (
            <div className="panel item-search">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Quest Hub</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Single-click a quest for a preview. Double-click (or use the side arrow) to maximize the walkthrough.
                Steps come from eqlwiki when available.
              </p>
              <div className={`quest-hub-layout${questListCollapsed ? ' list-collapsed' : ''}`}>
                <div className="quest-hub-list-col">
                  <div className="item-search-bar">
                    <input
                      type="text"
                      placeholder="Search quests…"
                      value={questQ}
                      onChange={(e) => setQuestQ(e.target.value)}
                    />
                  </div>
                  {questResults && (
                    <p className="muted" style={{ marginTop: '0.65rem', marginBottom: '0.35rem' }}>
                      {questLoading ? 'Searching…' : `${questResults.total} quest${questResults.total === 1 ? '' : 's'}`}
                      {questResults.catalog_size != null ? ` · index ${questResults.catalog_size}` : ''}
                    </p>
                  )}
                  {questResults?.note ? (
                    <p className="muted" style={{ fontSize: '0.78rem' }}>{questResults.note}</p>
                  ) : null}
                  <ul className="item-search-list quest-hub-list">
                    {(questResults?.quests || []).map((q) => (
                      <li key={q.name}>
                        <button
                          type="button"
                          className="item-search-result"
                          title="Click to preview · Double-click to maximize walkthrough"
                          onClick={() => setSelectedQuestName(q.name)}
                          onDoubleClick={() => {
                            setSelectedQuestName(q.name)
                            setQuestListCollapsed(true)
                          }}
                          style={selectedQuestName === q.name ? { outline: '1px solid var(--accent)' } : undefined}
                        >
                          <div>
                            <div className="item-search-name">{q.name}</div>
                            <div className="muted" style={{ fontSize: '0.78rem' }}>
                              {q.item_count ? `${q.item_count} linked item${q.item_count === 1 ? '' : 's'}` : '—'}
                              {(q.sample_items || [])[0] ? ` · e.g. ${q.sample_items[0]}` : ''}
                            </div>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  className="quest-hub-rail"
                  title={questListCollapsed ? 'Show quest list' : 'Maximize walkthrough (hide list)'}
                  aria-label={questListCollapsed ? 'Expand quest list' : 'Collapse quest list'}
                  onClick={() => setQuestListCollapsed((v) => !v)}
                >
                  <span className="quest-hub-rail-arrow" aria-hidden="true">
                    {questListCollapsed ? '›' : '‹'}
                  </span>
                </button>
                <div className="item-detail-panel quest-hub-detail">
                  {!selectedQuestName && (
                    <p className="muted">Select a quest to view steps, prerequisites, and inventory checks.</p>
                  )}
                  {questDetailLoading && <p className="muted">Loading quest…</p>}
                  {questDetailError ? <p className="error">{questDetailError}</p> : null}
                  {questDetail && !questDetailLoading && (
                    <>
                      <div className="item-name">
                        <strong>{questDetail.quest || selectedQuestName}</strong>
                        {questDetail.url ? (
                          <>
                            {' · '}
                            <MaybeWikiLink href={questDetail.url} onConfirmWiki={confirmOpenEqlwiki} title="eqlwiki">
                              eqlwiki
                            </MaybeWikiLink>
                          </>
                        ) : null}
                      </div>
                      {questDetail.inventory?.imported ? (
                        <p className="muted" style={{ fontSize: '0.82rem' }}>
                          Inventory check: have {questDetail.inventory.have_count || 0} / need{' '}
                          {(questDetail.inventory.have_count || 0) + (questDetail.inventory.need_count || 0)} component
                          {(questDetail.inventory.have_count || 0) + (questDetail.inventory.need_count || 0) === 1 ? '' : 's'}
                        </p>
                      ) : (
                        <p className="muted" style={{ fontSize: '0.82rem' }}>
                          Import Inventory.txt to mark which turn-in items you already have.
                        </p>
                      )}
                      <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>Rewards</h3>
                      {(questDetail.rewards || []).length ? (
                        <>
                          {(questDetail.rewards || []).some((r) => r.in_catalog && (r.stats_plus0 || r.stats_by_upgrade)) ? (
                            <div className="quest-reward-upgrade">
                              <label htmlFor="quest-reward-upgrade">Upgrade +0…+11</label>
                              <input
                                id="quest-reward-upgrade"
                                type="range"
                                min={0}
                                max={11}
                                value={questRewardUpgrade}
                                onChange={(e) => setQuestRewardUpgrade(Number(e.target.value))}
                              />
                              <span className="muted">+{questRewardUpgrade}</span>
                            </div>
                          ) : null}
                          <ul className="quest-rewards">
                            {(questDetail.rewards || []).map((r, i) => {
                              const by = r.stats_by_upgrade || {}
                              const stats = by[String(questRewardUpgrade)]
                                || by[questRewardUpgrade]
                                || r.stats_at_upgrade
                                || r.stats_plus0
                              const ratioBy = r.ratio_by_upgrade || {}
                              const ratio = ratioBy[String(questRewardUpgrade)]
                                ?? ratioBy[questRewardUpgrade]
                                ?? r.ratio_at_upgrade
                              return (
                                <li key={`${r.name}-${i}`} className="quest-reward">
                                  <div className="quest-reward-head">
                                    {r.image_url || r.name ? (
                                      <img
                                        className="item-icon"
                                        src={itemImageUrl(r.name)}
                                        alt=""
                                        onError={hideImg}
                                      />
                                    ) : null}
                                    <div>
                                      <div className="item-search-name">
                                        {r.name ? (
                                          <CatalogItemName
                                            name={r.name}
                                            className="zone-link"
                                            {...catalogItemNameProps}
                                          />
                                        ) : null}
                                      </div>
                                      <div className="muted" style={{ fontSize: '0.78rem' }}>
                                        {(r.slots || []).join(', ') || r.slot || 'item'}
                                        {r.classes_str ? ` · ${r.classes_str}` : ''}
                                      </div>
                                    </div>
                                  </div>
                                  {r.in_catalog === false ? (
                                    <p className="muted" style={{ fontSize: '0.78rem', margin: '0.25rem 0 0' }}>
                                      {r.note || 'No catalog stats for this reward name.'}
                                    </p>
                                  ) : (
                                    <div className="stats-line" style={{ marginTop: '0.35rem' }}>
                                      +{questRewardUpgrade}{' '}
                                      {fmtStats(stats, SHOW_REWARD) || '—'}
                                      {ratio != null ? (
                                        <span className="muted"> · Ratio {Number(ratio).toFixed(4)}</span>
                                      ) : null}
                                    </div>
                                  )}
                                </li>
                              )
                            })}
                          </ul>
                        </>
                      ) : (
                        <p className="muted" style={{ fontSize: '0.8rem' }}>
                          {questDetail.rewards_note || 'No item rewards linked in the decoded catalog for this quest.'}
                        </p>
                      )}
                      <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>Prerequisites</h3>
                      {(questDetail.prerequisites || []).length ? (
                        <ul className="mob-list">
                          {(questDetail.prerequisites || []).map((p, i) => {
                            const openable = p.kind === 'quest' && p.in_hub !== false
                            return (
                              <li key={`${p.name}-${i}`}>
                                {openable ? (
                                  <button
                                    type="button"
                                    className="zone-link"
                                    onClick={() => {
                                      setSelectedQuestName(p.name)
                                      setQuestQ(p.name)
                                      setQuestListCollapsed(true)
                                    }}
                                  >
                                    {p.name}
                                  </button>
                                ) : (
                                  <span>{p.name}</span>
                                )}
                                {p.mentioned_as && String(p.mentioned_as).toLowerCase() !== String(p.name || '').toLowerCase() ? (
                                  <span className="muted"> (as {p.mentioned_as})</span>
                                ) : null}
                                {p.kind === 'quest' && p.in_hub === false ? (
                                  <span className="muted"> · not in Quest Hub index</span>
                                ) : null}
                                {p.source ? <span className="muted"> · {p.source}</span> : null}
                              </li>
                            )
                          })}
                        </ul>
                      ) : (
                        <p className="muted" style={{ fontSize: '0.8rem' }}>
                          {questDetail.prerequisites_note || 'No prerequisites listed in available sources.'}
                        </p>
                      )}
                      {(questDetail.components || []).length > 0 && (
                        <>
                          <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>Components</h3>
                          <table className="quest-components">
                            <thead>
                              <tr>
                                <th>Have?</th>
                                <th>Item</th>
                                <th>Who / Where</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(questDetail.components || []).map((c, i) => (
                                <tr key={`${c.item}-${i}`}>
                                  <td>{c.have ? 'Yes' : 'No'}</td>
                                  <td>
                                    {c.item}
                                    {c.have_locations?.length ? (
                                      <div className="muted" style={{ fontSize: '0.72rem' }}>
                                        {c.have_locations.join(' · ')}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td>{[c.who, c.where].filter(Boolean).join(' · ')}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </>
                      )}
                      <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>Steps</h3>
                      {(questDetail.steps || []).length ? (
                        <ol className="quest-steps">
                          {(questDetail.steps || []).map((step, i) => (
                            <li key={i}>{step}</li>
                          ))}
                        </ol>
                      ) : (
                        <p className="muted" style={{ fontSize: '0.8rem' }}>
                          {questDetail.note || questDetail.error || 'Steps not available locally.'}
                        </p>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'mobs' && (
            <div className="panel item-search">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Mobs</h2>
              <RecentlyConsidered character={wishCharacter} onSelectMob={setSelectedMobName} />
              <p className="muted" style={{ marginTop: 0 }}>
                Single-click a mob for a preview. Double-click (or use the side arrow) to maximize the detail panel.
                Names and kinds come from eqlwiki (raid / mini boss / named / standard). Filter by Classic / Kunark / Velious era (eqlwiki era categories).
              </p>
              <div className={`quest-hub-layout${mobListCollapsed ? ' list-collapsed' : ''}`}>
                <div className="quest-hub-list-col">
                  <div className="item-search-bar" style={{ flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      placeholder="Search mobs…"
                      value={mobQ}
                      onChange={(e) => setMobQ(e.target.value)}
                    />
                    <select
                      value={mobKind}
                      onChange={(e) => setMobKind(e.target.value)}
                      style={{ maxWidth: 160 }}
                      title="Filter by mob kind"
                    >
                      <option value="all">All combat mobs</option>
                      <option value="raid">Raid</option>
                      <option value="mini_boss">Mini Boss</option>
                      <option value="named">Named</option>
                      <option value="standard">Standard</option>
                    </select>
                    <select
                      value={mobEra}
                      onChange={(e) => setMobEra(e.target.value)}
                      style={{ maxWidth: 200 }}
                      title="Filter by EverQuest era / expansion"
                    >
                      <option value="all">All eras</option>
                      <option value="classic">Classic</option>
                      <option value="kunark">Kunark</option>
                      <option value="velious">Velious</option>
                      <option value="planes">Planes (Fear / Hate / Sky)</option>
                      <option value="untagged">No era tag</option>
                    </select>
                  </div>
                  {(mobResults?.kinds || []).length ? (
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                      {(mobResults.kinds || []).map((k) => (
                        <button
                          key={k.id}
                          type="button"
                          className={mobKind === k.id ? 'primary' : ''}
                          style={{ padding: '0.25rem 0.55rem', fontSize: '0.78rem' }}
                          onClick={() => setMobKind(mobKind === k.id ? 'all' : k.id)}
                        >
                          {k.label}{k.count != null ? ` (${k.count})` : ''}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {(mobResults?.eras || []).length ? (
                    <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
                      {(mobResults.eras || []).map((e) => (
                        <button
                          key={e.id}
                          type="button"
                          className={mobEra === e.id ? 'primary' : ''}
                          style={{ padding: '0.25rem 0.55rem', fontSize: '0.78rem' }}
                          title="Filter by EverQuest era / expansion (eqlwiki era categories)"
                          onClick={() => setMobEra(mobEra === e.id ? 'all' : e.id)}
                        >
                          {e.label}{e.count != null ? ` (${e.count})` : ''}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {mobResults && (
                    <p className="muted" style={{ marginTop: '0.65rem', marginBottom: '0.35rem' }}>
                      {mobLoading ? 'Searching…' : `${mobResults.total} mob${mobResults.total === 1 ? '' : 's'}`}
                      {mobResults.catalog_size != null ? ` · index ${mobResults.catalog_size}` : ''}
                    </p>
                  )}
                  {mobResults?.warning ? (
                    <p className="muted" style={{ fontSize: '0.78rem', color: 'var(--warn, #c9a227)' }}>
                      {mobResults.warning}
                    </p>
                  ) : null}
                  {mobResults?.note ? (
                    <p className="muted" style={{ fontSize: '0.78rem' }}>{mobResults.note}</p>
                  ) : null}
                  {!mobLoading && mobResults && mobResults.total === 0 ? (
                    <p className="muted" style={{ fontSize: '0.85rem' }}>
                      No mobs matched. If the index is 0, the mob database file is missing from this install —
                      rebuild/update the app so <code>eqlwiki_mob_names.json</code> is included.
                    </p>
                  ) : null}
                  <ul className="item-search-list quest-hub-list">
                    {(mobResults?.mobs || []).map((m) => (
                      <li key={m.name}>
                        <button
                          type="button"
                          className="item-search-result"
                          title="Click to preview · Double-click to maximize"
                          onClick={() => setSelectedMobName(m.name)}
                          onDoubleClick={() => {
                            setSelectedMobName(m.name)
                            setMobListCollapsed(true)
                          }}
                          style={selectedMobName === m.name ? { outline: '1px solid var(--accent)' } : undefined}
                        >
                          <div>
                            <div className="item-search-name">{m.name}</div>
                            <div className="muted" style={{ fontSize: '0.78rem' }}>
                              {(m.kind_labels || []).filter(Boolean).join(' · ') || m.primary_kind || '—'}
                              {(m.era_labels || []).length ? ` · ${(m.era_labels || []).join(', ')}` : ''}
                            </div>
                          </div>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
                <button
                  type="button"
                  className="quest-hub-rail"
                  title={mobListCollapsed ? 'Show mob list' : 'Maximize detail (hide list)'}
                  aria-label={mobListCollapsed ? 'Expand mob list' : 'Collapse mob list'}
                  onClick={() => setMobListCollapsed((v) => !v)}
                >
                  <span className="quest-hub-rail-arrow" aria-hidden="true">
                    {mobListCollapsed ? '›' : '‹'}
                  </span>
                </button>
                <div className="item-detail-panel quest-hub-detail">
                  {!selectedMobName && (
                    <p className="muted">Select a mob to view zone, level, and known drops.</p>
                  )}
                  {mobDetailLoading && <p className="muted">Loading mob…</p>}
                  {mobDetailError ? <p className="error">{mobDetailError}</p> : null}
                  {mobDetail && !mobDetailLoading && (
                    <>
                      <div className="item-name">
                        <strong>{mobDetail.name || selectedMobName}</strong>
                        {mobDetail.url ? (
                          <>
                            {' · '}
                            <MaybeWikiLink href={mobDetail.url} onConfirmWiki={confirmOpenEqlwiki} title="eqlwiki">
                              eqlwiki
                            </MaybeWikiLink>
                          </>
                        ) : null}
                      </div>
                      <div className="meta" style={{ marginTop: '0.35rem' }}>
                        {(mobDetail.kind_labels || []).join(' · ') || '—'}
                        {mobDetail.level ? ` · Level ${mobDetail.level}` : ''}
                        {mobDetail.zone ? ` · ${mobDetail.zone}` : ''}
                      </div>
                      {mobDetail.location ? (
                        <p className="muted" style={{ fontSize: '0.82rem' }}>Location: {mobDetail.location}</p>
                      ) : null}
                      {mobDetail.description ? (
                        <p style={{ marginTop: '0.65rem', fontSize: '0.85rem' }}>{mobDetail.description}</p>
                      ) : null}
                      {Object.keys(mobDetail.fields || {}).length > 0 && (
                        <>
                          <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>Wiki fields</h3>
                          <ul className="mob-list">
                            {Object.entries(mobDetail.fields || {}).map(([k, v]) => (
                              <li key={k}>
                                <strong>{k.replace(/_/g, ' ')}</strong>: {String(v)}
                              </li>
                            ))}
                          </ul>
                        </>
                      )}
                      <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>
                        Known drops
                        {mobDetail.drop_count ? ` (${mobDetail.drop_count})` : ''}
                      </h3>
                      <p className="muted" style={{ fontSize: '0.75rem', marginTop: 0 }}>
                        eqlwiki Known Loot ∪ catalog
                      </p>
                      {(mobDetail.drops || []).length ? (
                        <ul className="quest-rewards mob-drop-list">
                          {(mobDetail.drops || []).map((d, i) => {
                            const sources = Array.isArray(d.source)
                              ? d.source
                              : (d.source ? [d.source] : [])
                            return (
                            <li key={`${d.item}-${i}`}>
                              <CatalogItemName
                                name={d.item}
                                className="zone-link mob-drop-item"
                                {...catalogItemNameProps}
                              />
                              {d.zone ? <span className="muted"> · {d.zone}</span> : null}
                              {sources.length ? (
                                <span className="muted mob-drop-source"> · {sources.join(' · ')}</span>
                              ) : null}
                            </li>
                            )
                          })}
                        </ul>
                      ) : (
                        <p className="muted" style={{ fontSize: '0.8rem' }}>
                          No eqlwiki Known Loot or catalog drops linked to this name yet.
                        </p>
                      )}
                      {mobDetail.drop_count > (mobDetail.drops || []).length ? (
                        <p className="muted" style={{ fontSize: '0.75rem' }}>
                          Showing {(mobDetail.drops || []).length} of {mobDetail.drop_count}.
                        </p>
                      ) : null}
                      {mobDetail.note ? (
                        <p className="muted" style={{ fontSize: '0.75rem', marginTop: '0.75rem' }}>{mobDetail.note}</p>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'keep' && (
            <div className="panel">
              <KeepAdvisorPanel
                character={wishCharacter}
                importMeta={importMeta}
              />
            </div>
          )}

          {tab === 'parser' && (
            <ParserTab
              logPath={parserLogPath}
              onLogPath={setParserLogPath}
              mergePets={parserMergePets}
              onMergePets={setParserMergePets}
              fightId={parserFightId}
              onFightId={setParserFightId}
              eqInstallFolder={eqInstallFolder}
              onSetEqFolder={pickEqInstallFolder}
              canSetFolder={isDesktopApp}
              onOpenCredits={() => setCreditsOpen(true)}
              itemNameProps={catalogItemNameProps}
              groupCollapsed={parserGroupCollapsed}
              onToggleGroup={() => setParserGroupCollapsed((open) => !open)}
              loadout={loadoutKey(classes, characterLevel)}
              onFightSummary={setParserSummary}
              onManageOverlays={() => openTab('alerts', 'overlays')}
            />
          )}

          {tab === 'currencies' && (
            <CurrenciesPanel
              character={currencyCharacter}
              onCharacter={setCurrencyCharacter}
              view={currencyView}
              status={currencyStatus}
              onAnchor={async (currency, count) => {
                const who = (currencyCharacter || '').trim()
                if (!who) return
                try {
                  const view = await setCurrencyAnchor({
                    character: who,
                    currency,
                    count: Number(count) || 0,
                  })
                  setCurrencyView(view)
                } catch (err) {
                  setError(String(err.message || err))
                }
              }}
              onUse={async (currency, qty) => {
                const who = (currencyCharacter || '').trim()
                if (!who) return
                try {
                  const view = await recordCurrencyUsed({
                    character: who,
                    currency,
                    qty: Number(qty) || 0,
                  })
                  setCurrencyView(view)
                } catch (err) {
                  setError(String(err.message || err))
                }
              }}
              onCondense={async (currency) => {
                const who = (currencyCharacter || '').trim()
                if (!who) return
                try {
                  const view = await condenseCurrency({ character: who, currency })
                  setCurrencyView(view)
                } catch (err) {
                  setError(String(err.message || err))
                }
              }}
              onUndo={async (entryId) => {
                const who = (currencyCharacter || '').trim()
                if (!who) return
                try {
                  const view = await undoCurrency({ character: who, entry_id: entryId })
                  setCurrencyView(view)
                } catch (err) {
                  setError(String(err.message || err))
                }
              }}
              onAdjust={async (currency, delta) => {
                const who = (currencyCharacter || '').trim()
                if (!who) return
                try {
                  const view = await adjustCurrency({ character: who, currency, delta })
                  setCurrencyView(view)
                } catch (err) {
                  setError(String(err.message || err))
                }
              }}
              onSetAll={async (counts) => {
                const who = (currencyCharacter || '').trim()
                if (!who) return
                try {
                  const view = await setAllCurrencyCounts({ character: who, counts })
                  setCurrencyView(view)
                } catch (err) {
                  setError(String(err.message || err))
                }
              }}
            />
          )}

          {tab === 'alerts' && (
            <OverlaysAlertsHub
              character={wishCharacter}
              folder={eqInstallFolder}
              loadout={loadoutKey(classes, characterLevel)}
              pane={alertsPane}
              onPane={setAlertsPane}
              hideTabs
            />
          )}

          {tab === 'search' && (
            <div className="panel item-search">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Item Search</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Full EQ Legends catalog (~11k+ names from eqlwiki Category:Items, plus tools stats when known).
                Click a row to expand every catalog stat. Compare at +N uses that upgrade for the filter, the sort, and the listed stats
                (catalog +0 scaled like Quest Hub — never invented).
                Click the item name again while it is expanded for Open eqlwiki or Cancel.
                Stats and descriptions come from decoded tools data or the item’s eqlwiki page — never invented.
              </p>
              <div className="item-search-bar">
                <input
                  type="text"
                  placeholder="Search any item…"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') runSearch() }}
                />
                <select value={searchSlot} onChange={(e) => setSearchSlot(e.target.value)}>
                  <option value="">All slots</option>
                  {(meta?.slots || []).map((s) => (
                    <option key={s} value={s}>{slotLabel(s)}</option>
                  ))}
                </select>
                <button type="button" className="primary" disabled={searchLoading} onClick={runSearch}>
                  {searchLoading ? 'Searching…' : 'Search'}
                </button>
                <label className="muted" style={{ display: 'inline-flex', gap: '0.4rem', alignItems: 'center' }}>
                  <input
                    type="checkbox"
                    checked={ownedOnly}
                    onChange={(event) => setOwnedOnly(event.target.checked)}
                  />
                  Owned only
                </label>
              </div>
              <div className="item-search-filters">
                <label>
                  Type
                  <select value={searchType} onChange={(e) => setSearchType(e.target.value)} aria-label="Item type">
                    <option value="">Any type</option>
                    {(searchResults?.types || []).map((typeName) => (
                      <option key={typeName} value={typeName}>{typeName}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Usable by
                  <span className="item-search-sort">
                    {[0, 1, 2].map((index) => (
                      <select
                        key={index}
                        value={searchClasses[index] || ''}
                        aria-label={`Usable class ${index + 1}`}
                        onChange={(e) => setSearchClassAt(index, e.target.value)}
                      >
                        <option value="">{index === 0 ? 'Any class' : '—'}</option>
                        {(meta?.classes || []).map((className) => (
                          <option key={className} value={className}>{className}</option>
                        ))}
                      </select>
                    ))}
                    <select
                      value={searchClassMatch}
                      aria-label="Usable class match"
                      onChange={(e) => setSearchClassMatch(e.target.value === 'all' ? 'all' : 'any')}
                    >
                      <option value="any">Any</option>
                      <option value="all">All</option>
                    </select>
                  </span>
                </label>
                <label>
                  Has stat
                  <select value={searchStat} onChange={(e) => setSearchStat(e.target.value)} aria-label="Has stat">
                    <option value="">Any stat</option>
                    {(searchResults?.stat_keys || []).map((key) => (
                      <option key={key} value={key}>{searchStatLabel(key)}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Min
                  <input
                    type="number"
                    className="item-search-min"
                    aria-label="Minimum stat"
                    value={searchStatMin}
                    disabled={!searchStat}
                    onChange={(e) => setSearchStatMin(e.target.value)}
                  />
                </label>
                <label>
                  Damage/Delay min
                  <input
                    type="number"
                    className="item-search-min"
                    step="0.01"
                    aria-label="Damage/Delay minimum"
                    value={searchRatioMin}
                    onChange={(e) => setSearchRatioMin(e.target.value)}
                  />
                </label>
                <label>
                  Compare at +{searchCompareLevel}
                  <input
                    type="range"
                    min={0}
                    max={11}
                    aria-label={`Compare at +${searchCompareLevel}`}
                    value={searchCompareLevel}
                    onChange={(e) => setCompareLevel(e.target.value)}
                  />
                </label>
                {[
                  ['Primary sort', searchSort1, setSearchSort1, searchSort1Dir, setSearchSort1Dir],
                  ['Secondary sort', searchSort2, setSearchSort2, searchSort2Dir, setSearchSort2Dir],
                  ['Tertiary sort', searchSort3, setSearchSort3, searchSort3Dir, setSearchSort3Dir],
                ].map(([label, value, setValue, dir, setDir]) => (
                  <label key={label}>
                    {label}
                    <span className="item-search-sort">
                      <select value={value} onChange={(e) => setValue(e.target.value)} aria-label={label}>
                        <option value="">None</option>
                        <option value="name">Name</option>
                        <option value={DAMAGE_DELAY_SORT}>Damage/Delay ratio</option>
                        {(searchResults?.stat_keys || []).map((key) => (
                          <option key={key} value={key}>{searchStatLabel(key)}</option>
                        ))}
                      </select>
                      <select value={dir} onChange={(e) => setDir(e.target.value)} aria-label={`${label} direction`} disabled={!value}>
                        <option value="desc">Desc</option>
                        <option value="asc">Asc</option>
                      </select>
                    </span>
                  </label>
                ))}
              </div>
              {searchResults && (
                <p className="muted" style={{ marginTop: '0.65rem' }}>
                  {searchResults.total} match{searchResults.total === 1 ? '' : 'es'}
                  {searchResults.catalog_size != null ? ` · catalog ${searchResults.catalog_size}` : ''}
                  {searchResults.tools_items != null ? ` · tools ${searchResults.tools_items}` : ''}
                  {searchResults.eqlwiki_names != null ? ` · eqlwiki ${searchResults.eqlwiki_names}` : ''}
                  {ownedFilterOn ? ` · ${ownedSearchItems.length} owned shown, search order unchanged` : ''}
                </p>
              )}
              <div className="item-search-layout">
                <ul className="item-search-list">
                  {ownedSearchItems.map((it, searchIdx) => {
                    const rowSelected = !!(itemDetail && sameItemName(itemDetail.name, it.name))
                    const rowStatItem = rowSelected ? (itemDetail._loading ? it : itemDetail) : null
                    const collapsedLevel = clampUpgrade(searchCompareLevel)
                    const collapsedPreview = fmtStats(it.stats_at_compare || itemStatsAtLevel(it, collapsedLevel), SHOW_UP)
                    return (
                    <li key={it.name} className={rowSelected ? 'item-search-open' : ''}>
                      <button
                        type="button"
                        className={`item-search-result${rowSelected ? ' is-selected' : ''}`}
                        aria-expanded={rowSelected}
                        onClick={(e) => onSearchResultClick(it, e)}
                      >
                        <img
                          className="item-icon"
                          src={itemImageUrl(it.name)}
                          alt=""
                          onError={hideImg}
                        />
                        <div>
                          <div className="item-search-name">
                            <span
                              className="item-search-name-hit"
                              data-search-item-name="1"
                              title={rowSelected ? 'Click again: Open eqlwiki or Cancel' : 'Show all stats'}
                            >
                              {it.name}
                            </span>
                            <OwnedBadge owned={isOwnedName(it.name, ownedNames, it.itemID)} />
                            {it.catalog_source === 'eqlwiki' && !it.has_stats ? (
                              <span className="badge" style={{ marginLeft: 6 }}>eqlwiki</span>
                            ) : null}
                            {sourceConflictText(it) ? (
                              <span className="source-conflict" data-testid="source-conflict"> Source conflict</span>
                            ) : null}
                          </div>
                          <div className="muted" style={{ fontSize: '0.78rem' }}>
                            {it.classes_str || (it.classes || []).join(', ') || (it.catalog_source === 'eqlwiki' ? 'Non-tools / open for wiki details' : '—')}
                            {it.zone ? ` · ${it.zone}` : ''}
                          </div>
                          {it.damage_delay_ratio != null ? (
                            <div className="stats-line">Damage/Delay {formatDamageDelayRatio(it.damage_delay_ratio)}</div>
                          ) : null}
                          {sourceConflictText(it) ? (
                            <div className="source-conflict" data-testid="source-conflict">{sourceConflictText(it)}</div>
                          ) : null}
                          {it.damage_delay_note ? (
                            <div className="muted" style={{ fontSize: '0.75rem' }}>{it.damage_delay_note}</div>
                          ) : null}
                          {!rowSelected ? (
                            <div className="stats-line">
                              {collapsedPreview
                                ? `+${collapsedLevel} ${collapsedPreview}`
                                : (it.has_stats ? '—' : 'Open for wiki stats / description')}
                            </div>
                          ) : null}
                        </div>
                      </button>
                      <WishPin
                        name={it.name}
                        pinned={isWished(wishByCharacter, wishCharacter, it.name)}
                        onToggle={toggleWishItem}
                      />
                      {rowSelected ? (
                        <div className="item-search-expand">
                          {rowStatItem ? (
                            <ItemStatsDetail
                              item={rowStatItem}
                              upgrade={searchCompareLevel}
                              onUpgrade={setCompareLevel}
                              sliderId={`item-row-upgrade-${searchIdx}`}
                            />
                          ) : (
                            <p className="muted" style={{ fontSize: '0.8rem', margin: '0.35rem 0' }}>Loading full stats…</p>
                          )}
                        </div>
                      ) : null}
                    </li>
                    )
                  })}
                </ul>
                {itemDetail && (() => {
                  const searchHit = (searchResults?.items || []).find((it) => sameItemName(it.name, itemDetail.name))
                  const panelItem = itemDetail._loading ? (searchHit || null) : itemDetail
                  const panelMeta = panelItem || itemDetail
                  const tipLevel = itemShowsUpgradeSlider(panelItem) ? clampUpgrade(searchCompareLevel) : 0
                  const tipLines = itemDetail._loading
                    ? []
                    : scaleTooltipLines(itemDetail.tooltipLines, tipLevel)
                  return (
                  <div className="item-detail-panel" ref={itemDetailPanelRef}>
                    <div className="item-name">
                      <img
                        className="item-icon"
                        src={itemImageUrl(itemDetail.name)}
                        alt=""
                        onError={hideImg}
                      />
                      <button
                        type="button"
                        className="zone-link"
                        data-search-item-name="1"
                        title="Open eqlwiki or Cancel"
                        onClick={(e) => {
                          if (!searchNameWikiReady(itemDetail.name)) return
                          confirmOpenEqlwiki(
                            eqlwikiItemUrl(itemDetail.name, panelItem || itemDetail),
                            e,
                            { title: itemDetail.name, clearSelection: true },
                          )
                        }}
                      >
                        {itemDetail.name}
                      </button>
                      <OwnedBadge owned={isOwnedName(itemDetail.name, ownedNames, itemDetail.itemID)} />
                    </div>
                    <div className="meta">
                      {(panelMeta.slots || []).join(', ') || panelMeta.slot || (panelMeta.catalog_source === 'eqlwiki' ? 'Non-equipable / see description' : '—')}
                      {panelMeta.zone ? ` · ${panelMeta.zone}` : ''}
                      {panelMeta.catalog_source ? ` · ${panelMeta.catalog_source}` : ''}
                    </div>
                    <div className="muted" style={{ fontSize: '0.8rem', marginTop: '0.35rem' }}>
                      {panelMeta.classes_str || (panelMeta.classes || []).join(', ')}
                    </div>
                    {sourceConflictText(panelMeta) ? (
                      <div className="source-conflict" data-testid="source-conflict">{sourceConflictText(panelMeta)}</div>
                    ) : null}
                    {panelItem ? (
                      <ItemStatsDetail
                        item={panelItem}
                        upgrade={searchCompareLevel}
                        onUpgrade={setCompareLevel}
                        sliderId="item-detail-upgrade"
                      />
                    ) : (
                      <p className="muted" style={{ marginTop: '0.5rem', fontSize: '0.8rem' }}>Loading full stats…</p>
                    )}
                    {!itemDetail._loading && itemDetail.description ? (
                      <p style={{ marginTop: '0.65rem', fontSize: '0.85rem', whiteSpace: 'pre-wrap' }}>
                        {itemDetail.description}
                      </p>
                    ) : null}
                    {!itemDetail._loading && tipLines.length > 0 && (
                      <div style={{ marginTop: '0.65rem' }}>
                        <div className="muted item-stats-caption">Tooltip at +{tipLevel}</div>
                        <pre className="help-md item-tooltip-at-upgrade" style={{ marginTop: '0.25rem', fontSize: '0.75rem' }}>
                          {tipLines.join('\n')}
                        </pre>
                      </div>
                    )}
                    {!itemDetail._loading && !itemDetail.tooltipLines?.length && !itemDetail.description && itemDetail.catalog_source === 'eqlwiki' && (
                      <p className="muted" style={{ marginTop: '0.65rem', fontSize: '0.8rem' }}>
                        No parsed wiki tooltip yet — click the name for Open eqlwiki or Cancel.
                      </p>
                    )}
                    {!itemDetail._loading && (itemDetail.quests || []).length > 0 ? (
                      <div style={{ marginTop: '0.85rem' }}>
                        <div style={{ fontWeight: 600, fontSize: '0.85rem', marginBottom: '0.35rem' }}>
                          Quests this item is for
                        </div>
                        <ul className="mob-list" style={{ margin: 0, paddingLeft: '1.1rem' }}>
                          {(itemDetail.quests || []).map((q) => {
                            const qn = q?.name || q
                            const label = typeof qn === 'string' ? qn : String(qn || '')
                            if (!label) return null
                            const inHub = Boolean(q?.in_hub)
                            return (
                              <li key={label} style={{ marginBottom: '0.25rem', fontSize: '0.85rem' }}>
                                {inHub ? (
                                  <button
                                    type="button"
                                    className="zone-link"
                                    onClick={() => openQuestHub(label)}
                                    title="Open in Quest Hub"
                                  >
                                    {label}
                                  </button>
                                ) : (
                                  <span>{label}</span>
                                )}
                                {q?.mentioned_as && q.mentioned_as !== label ? (
                                  <span className="muted"> · as {q.mentioned_as}</span>
                                ) : null}
                                {!inHub ? (
                                  <span className="muted"> · not in Quest Hub</span>
                                ) : null}
                              </li>
                            )
                          })}
                        </ul>
                      </div>
                    ) : !itemDetail._loading ? (
                      <p className="muted" style={{ marginTop: '0.85rem', fontSize: '0.8rem' }}>
                        No linked quests in decoded rewards or eqlwiki Related quests yet.
                      </p>
                    ) : null}
                  </div>
                  )
                })()}
              </div>
            </div>
          )}

          {tab === 'sim' && (
            <div className="sim-grid">
              <div className="panel sim-equip-panel">
                <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Equipment</h2>
                <p className="muted" style={{ marginTop: 0, marginBottom: '0.65rem' }}>
                  Deltas update live as you change Worn / BiS. Apply / Recalculate also refreshes Upgrade Priority.
                </p>
                <div className="builds-bar">
                  <input
                    type="text"
                    placeholder="Build name"
                    value={buildName}
                    onChange={(e) => setBuildName(e.target.value)}
                    style={{ minWidth: 140 }}
                  />
                  <button type="button" className="gold" onClick={saveBuild}>Save build</button>
                    <select
                    value={builds.some((b) => b.id === selectedBuildId) ? selectedBuildId : ''}
                    onChange={(e) => {
                      const id = e.target.value
                      setSelectedBuildId(id)
                      if (id) loadBuild(id)
                    }}
                  >
                    <option value="">— saved builds —</option>
                    {builds.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                  <button type="button" onClick={renameBuild} disabled={!selectedBuildId}>Rename</button>
                  <button type="button" onClick={deleteBuild} disabled={!selectedBuildId}>Delete</button>
                </div>
                <p className="muted">
                  Import <code>Inventory.txt</code> from in-game <code>/outputfile inventory</code>.
                  Live Totals use race + class allotments + EQLT HP/Mana/END formulas. Turn on <strong>Cast Buffs</strong> for the best trio lines castable at your Character Level (not L50-only max spells).
                </p>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.75rem', alignItems: 'center' }}>
                  <button type="button" onClick={clearEquipment}>Clear equipment</button>
                  <button
                    type="button"
                    onClick={resetToImportedWorn}
                    disabled={!importMeta?.equipment || !Object.keys(importMeta.equipment).length}
                    title="Restore worn slots from the last Inventory.txt import"
                  >
                    Reset to imported worn
                  </button>
                  <button type="button" onClick={loadFromBis} disabled={!bis?.slots?.length}>
                    Load from BiS
                  </button>
                  {isDesktopApp && (
                    <>
                      <button
                        type="button"
                        onClick={pickEqInstallFolder}
                        title="Point once at your EverQuest Legends install folder"
                      >
                        {eqInstallFolder ? 'Change EQ folder' : 'Set EQ folder'}
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => updateInventoryFromEqFolder({ switchTab: 'sim' })}
                        title="Find the newest *-Inventory.txt in your EQ install folder and import it"
                      >
                        Update from EQ folder
                      </button>
                    </>
                  )}
                  <label className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
                    <input
                      type="checkbox"
                      checked={replaceInventory}
                      onChange={(event) => setReplaceInventory(event.target.checked)}
                    />
                    Replace everything
                  </label>
                  <label className="gold" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.45rem 0.85rem', borderRadius: 8, border: '1px solid #b8962e', background: 'var(--accent)', color: 'var(--accent-text)', fontWeight: 600, cursor: 'pointer' }}>
                    Import Inventory.txt
                    <input
                      type="file"
                      accept=".txt,text/plain"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const f = e.target.files && e.target.files[0]
                        onImportFile(f)
                        e.target.value = ''
                      }}
                    />
                  </label>
                  <button type="button" onClick={openHelp}>Help</button>
                </div>
                {isDesktopApp && (
                  <InventoryWatchStatus
                    folder={eqInstallFolder}
                    files={inventoryFiles}
                    selectedName={inventoryView.character || inventoryCharacterName}
                    onSelect={onInventoryCharacter}
                    autoImport={autoImport}
                    onAutoImport={onAutoImportChange}
                    importedName={inventoryView.freshness ? (importMeta?.source || '') : ''}
                    importedAt={inventoryView.freshness ? (importedAt || eqInventoryInfo?.mtimeMs || null) : null}
                    now={nowTick}
                  />
                )}

                {importMeta && (
                  <div className="import-unmatched">
                    <p style={{ marginTop: 0, marginBottom: '0.35rem' }}>
                      Inventory import: <strong>{wornSlotCount}</strong> worn slots filled
                      {importMeta.skipped_count ? ` · ${importMeta.skipped_count} bag/nested lines kept for Character search` : ''}
                    </p>
                    <p className="muted" style={{ marginTop: 0, fontSize: '0.8rem' }}>
                      Bag/bank contents are searchable on the <strong>Character</strong> tab.
                      Names are matched against eqlegendstools BiS data and eqlwiki item pages;
                      wiki-only matches do not invent stats.
                    </p>
                    {(importMeta.unmatched_count > 0 || unmatchedNames.length > 0) && (
                      <details>
                        <summary className="muted">Debug: {importMeta.unmatched_count ?? unmatchedNames.length} names not in item catalog</summary>
                        <ul className="mob-list">
                          {unmatchedNames.map((n, i) => <li key={`${n}-${i}`}>{n}</li>)}
                        </ul>
                      </details>
                    )}
                  </div>
                )}

                <div className="equip-compare-head">
                  <span>Slot</span>
                  <span>Worn</span>
                  <span>BiS</span>
                  <span>Deltas</span>
                </div>
                <div className="equip-list equip-compare">
                  {(meta?.slots || []).map((slot) => {
                    const row = equipCompareRows.find((r) => r.slot === slot) || {
                      slot,
                      worn: { name: equipment[slot] || null, stats: {} },
                      bis_options: [],
                      selected_bis: null,
                      deltas: [],
                    }
                    let bisOptions = row.bis_options || []
                    if (!bisOptions.length && (slotItems[slot] || []).length) {
                      bisOptions = (slotItems[slot] || []).slice(0, 40).map((it) => ({
                        name: it.name,
                        stats_at_upgrade: it.stats_at_upgrade || it.stats_plus10,
                      }))
                    }
                    const selectedBis = bisOverrides[slot] || row.selected_bis || ''
                    const deltas = resolveCompareDeltas({ ...row, bis_options: bisOptions })

                    return (
                      <div className="equip-compare-row" key={slot}>
                        <label>{slotLabel(slot)}</label>
                        <div className="equip-slot-cell">
                          <select
                            className="slot-select"
                            data-testid={`worn-slot-${slot}`}
                            value={equipment[slot] || ''}
                            onChange={(e) => {
                              const v = e.target.value
                              setEquipment((prev) => {
                                const next = { ...prev }
                                if (!v) {
                                  delete next[slot]
                                  return next
                                }
                                next[slot] = v
                                const picked = (slotItems[slot] || []).find((it) => namesMatch(it.name, v))
                                if (picked && itemIsLore(picked.flags)) {
                                  for (const other of Object.keys(next)) {
                                    if (other !== slot && namesMatch(next[other], v)) delete next[other]
                                  }
                                }
                                return next
                              })
                            }}
                            onBlur={runSim}
                          >
                            <option value="">— empty —</option>
                            {(slotItems[slot] || []).filter((it) => {
                              if (!itemIsLore(it.flags)) return true
                              return !Object.entries(equipment).some(([other, worn]) => (
                                other !== slot && namesMatch(worn, it.name)
                              ))
                            }).map((it) => (
                              <option key={it.name} value={it.name}>
                                {it.name}{it.haste ? ` (+${it.haste}% haste)` : ''}
                                {(it.ratio_at_upgrade != null || it.ratio_plus10 != null)
                                  ? ` [r ${Number(it.ratio_at_upgrade ?? it.ratio_plus10).toFixed(2)}]`
                                  : ''}
                              </option>
                            ))}
                            {equipment[slot] && !(slotItems[slot] || []).some((it) => namesMatch(it.name, equipment[slot])) && (
                              <option value={equipment[slot]}>{equipment[slot]} (imported)</option>
                            )}
                          </select>
                          <SlotUpgradeSelect
                            value={wornUpgrades[slot] ?? upgrade}
                            title={`${slotLabel(slot)} Worn +0…+11`}
                            onChange={(n) => {
                              setWornUpgrades((prev) => ({ ...prev, [slot]: n }))
                            }}
                          />
                        </div>
                        <div className="equip-slot-cell">
                          <select
                            className="slot-select"
                            value={selectedBis}
                            onChange={(e) => {
                              const v = e.target.value
                              bisRunEpochRef.current += 1
                              restoredBisOverridesRef.current = undefined
                              setBisOverrides((prev) => {
                                const next = { ...prev }
                                if (!v) delete next[slot]
                                else next[slot] = v
                                return next
                              })
                            }}
                          >
                            <option value="">— BiS —</option>
                            {bisOptions.map((opt) => (
                              <option key={opt.name} value={opt.name}>{opt.name}</option>
                            ))}
                          </select>
                          <SlotUpgradeSelect
                            value={bisUpgrades[slot] ?? upgrade}
                            title={`${slotLabel(slot)} BiS +0…+11`}
                            onChange={(n) => {
                              setBisUpgrades((prev) => ({ ...prev, [slot]: n }))
                            }}
                          />
                        </div>
                        <div className="equip-deltas">
                          {deltas.length === 0 ? (
                            <span className="muted">
                              {selectedBis && (equipment[slot] || '') &&
                              namesMatch(equipment[slot], selectedBis)
                                ? 'match'
                                : '—'}
                            </span>
                          ) : (
                            deltas.map((d) => (
                              <span
                                key={d.stat}
                                className={`delta-chip ${d.delta > 0 ? 'up' : 'down'}`}
                              >
                                {formatSignedDelta(d)}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div style={{ marginTop: '0.75rem' }}>
                  <button className="primary" onClick={runSim} disabled={loading}>
                    {loading ? 'Updating…' : 'Apply / Recalculate'}
                  </button>
                </div>
              </div>

              <div className="panel sim-totals-panel">
                <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Live Totals</h2>
                {sim ? (
                  <>
                    <div style={{ marginBottom: '0.75rem', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span className="badge">Haste applied: +{sim.haste?.applied_pct || 0}%</span>
                      {(sim.haste?.worn_pct || 0) > 0 && (
                        <span className="badge">Item haste +{sim.haste.worn_pct}%</span>
                      )}
                      {sim.haste?.applied_slot && (
                        <span className="badge">{sim.haste.applied_slot}: {sim.haste.candidates?.find(c => c.slot === sim.haste.applied_slot)?.name}</span>
                      )}
                      {(sim.haste?.candidates?.length || 0) > 1 && (
                        <span className="badge warn">Extra item haste ignored</span>
                      )}
                      <span className="badge">Pools: race+class+STA/INT/WIS (EQLT)</span>
                      {sim.assume_max_aas && <span className="badge">Max AAs</span>}
                      {sim.character_level != null && (
                        <span className="badge">Level {sim.character_level}</span>
                      )}
                      <StanceArteNote classes={classes} />
                      {sim.haste?.buff_pct ? (
                        <span className="badge">Spell haste +{sim.haste.buff_pct}%</span>
                      ) : null}
                      {sim.haste?.capped ? (
                        <span className="badge warn">
                          Cap {sim.haste.cap_pct}% (was {sim.haste.raw_pct}%)
                        </span>
                      ) : sim.haste?.cap_pct ? (
                        <span className="badge">Cap {sim.haste.cap_pct}%</span>
                      ) : null}
                      {sim.cast_buffs?.mode === 'quick' ? (
                        <span className="badge">Quick Buff</span>
                      ) : null}
                    </div>
                    <div className="totals">
                      {['HP','MANA','END','AC','STR','STA','AGI','DEX','WIS','INT','CHA','SVF','SVC','SVM','SVP','SVD','SVV','ATK'].map((k) => (
                        <div className="tot" key={k}>
                          <div className="k">
                            {k === 'MANA' ? 'Mana' : k === 'END' ? 'Endurance' : k === 'HP' ? 'HP' : k}
                          </div>
                          <div className="v">{sim.totals?.[k] ?? 0}</div>
                        </div>
                      ))}
                      <div className="tot">
                        <div className="k">Haste</div>
                        <div className="v">{sim.haste?.applied_pct || 0}%</div>
                      </div>
                    </div>
                    {sim.cast_buffs?.mode && sim.cast_buffs.mode !== 'off' ? (
                      <CastBuffsIconStrip
                        castBuffs={sim.cast_buffs}
                        onShowTip={showHoverTip}
                        onMoveTip={moveHoverTip}
                        onHideTip={hideHoverTip}
                      />
                    ) : null}
                    {sim.weapons?.length > 0 && (
                      <div style={{ marginTop: '1rem' }}>
                        <h3 style={{ fontSize: '0.95rem' }}>Weapon ratios (per-slot +N)</h3>
                        <ul className="muted">
                          {sim.weapons.map((w) => (
                            <li key={w.slot}>
                              <strong>{w.slot}</strong>: {w.name} — ratio {w.ratio != null ? Number(w.ratio).toFixed(4) : '—'}
                              {w.dmg ? ` (DMG ${w.dmg}` : ''}{w.dly ? ` / DLY ${w.dly})` : w.dmg ? ')' : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {sim.warnings?.length > 0 && (
                      <div className="error" style={{ marginTop: '0.75rem' }}>
                        {sim.warnings.map((w, i) => <div key={i}>{w}</div>)}
                      </div>
                    )}
                    <p className="muted" style={{ marginTop: '0.75rem', fontSize: '0.82rem' }}>{sim.note}</p>
                  </>
                ) : (
                  <p className="muted">Load BiS, import Inventory.txt, or pick gear, then recalculate.</p>
                )}

                {suggestions?.suggestions?.length > 0 && (
                  <div style={{ marginTop: '1.25rem' }}>
                    <h3 style={{ fontSize: '0.95rem', color: 'var(--accent)' }}>Upgrade priorities</h3>
                    <p className="muted" style={{ fontSize: '0.8rem' }}>
                      {suggestions.suggestions.length} upgrades ranked — open the{' '}
                      <button type="button" className="zone-link" onClick={() => setTab('upgrades')}>
                        Upgrade Priority
                      </button>{' '}
                      menu for the full rundown (zone, mobs, quest steps).
                    </p>
                    <ul className="upgrade-list">
                      {suggestions.suggestions.slice(0, 5).map((s) => {
                        const { current: wornN, suggested: sugN } = suggestionEnchantPair(s, suggestions)
                        return (
                        <li key={`${s.slot}-${s.suggested}`}>
                          <div className="pri">#{s.rank || s.priority} · {s.slot}</div>
                          <div>
                            {s.current ? (
                              <>Worn/Have <strong>{s.current}</strong>{enchantTag(wornN)} → </>
                            ) : (
                              <>Worn/Have Empty → </>
                            )}
                            Suggested <strong>{s.suggested}</strong>{enchantTag(sugN)}
                          </div>
                        </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'upgrades' && (
            <div className="panel upgrade-priority-panel">
              <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Upgrade Priority</h2>
              <p className="muted" style={{ marginTop: 0 }}>
                Ordered list of what to upgrade next for your selected trio — driven by the BiS list.
                Worn/Have uses the piece you have at its actual enchant (+N from inventory/sim);
                Suggested is the BiS pick at the planner upgrade (usually +10). Deltas are
                Δ worn +N → suggested +10.
                Each entry shows how to get the piece: zone + drop mobs and/or quest steps (from item DB + eqlwiki; never invented).
                Non-weapons recommended for Any that you already wear in their real slot (e.g. Valorium Chestplate on Chest listed for Any2) swap with that real-slot pick so the same piece is not double-listed. Weapons are never swapped — damage does not apply from Any.
              </p>
              <div className="row" style={{ marginBottom: '0.85rem' }}>
                <button type="button" className="primary" onClick={runUpgradeSuggestions} disabled={loading || classes.length < 1}>
                  {loading ? 'Building list…' : 'Refresh upgrade list'}
                </button>
                <label className="gold" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', padding: '0.45rem 0.85rem', borderRadius: 8, border: '1px solid #b8962e', background: 'var(--accent)', color: 'var(--accent-text)', fontWeight: 600 }}>
                  Import Inventory.txt
                  <input
                    type="file"
                    accept=".txt,text/plain"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      onImportFile(e.target.files?.[0])
                      e.target.value = ''
                    }}
                  />
                </label>
                <button type="button" onClick={openHelp}>Help</button>
              </div>
              {classes.length < 1 && (
                <p className="muted">Pick 1–3 classes above, optionally import Inventory.txt, then refresh.</p>
              )}
              {importMsg ? <div className="note" style={{ marginBottom: '0.75rem' }}>{importMsg}</div> : null}
              {suggestions?.note ? <p className="muted" style={{ fontSize: '0.82rem' }}>{suggestions.note}</p> : null}
              {!suggestions?.suggestions?.length && classes.length >= 1 && !loading && (
                <p className="muted">
                  No gaps yet — either you already match BiS, or click Refresh (empty slots count as upgrades).
                </p>
              )}
              <ol className="upgrade-priority-list">
                {(suggestions?.suggestions || []).map((s) => {
                  const obtain = s.obtain || {}
                  const guide = obtain.quest_guide || {}
                  const steps = guide.steps || []
                  const components = guide.components || []
                  const dropMobs = (obtain.zone_detail && obtain.zone_detail.drop_mobs) || []
                  const { current: wornN, suggested: sugN } = suggestionEnchantPair(s, suggestions)
                  return (
                    <li key={`${s.rank}-${s.slot}-${s.suggested}`} className="upgrade-priority-card">
                      <div className="upgrade-priority-head">
                        <span className="pri">#{s.rank || '—'} · {s.slot}</span>
                        {s.suggested_image_url ? (
                          <ItemIcon name={s.suggested} />
                        ) : null}
                        <div className="upgrade-priority-title">
                          {s.current ? (
                            <span>
                              <span className="muted">Worn/Have:</span>{' '}
                              <CatalogItemName
                                name={s.current}
                                className="zone-link upgrade-item-name"
                                {...catalogItemNameProps}
                              />
                              <span className="upgrade-enchant">{enchantTag(wornN)}</span>
                              {' → '}
                            </span>
                          ) : (
                            <span><span className="muted">Worn/Have:</span> Empty → </span>
                          )}
                          <span className="muted">Suggested:</span>{' '}
                          <CatalogItemName
                            name={s.suggested}
                            className="zone-link upgrade-item-name"
                            {...catalogItemNameProps}
                          />
                          <span className="upgrade-enchant">{enchantTag(sugN)}</span>
                        </div>
                      </div>
                      <p className="why" style={{ marginTop: '0.35rem' }}>{s.reason}</p>
                      {(s.deltas || []).length > 0 && (
                        <div className="equip-deltas" style={{ marginTop: '0.35rem' }}>
                          <div className="upgrade-delta-caption muted">
                            Δ worn {s.current ? `+${wornN ?? 0}` : 'empty'} → suggested +{sugN}
                          </div>
                          {s.deltas.slice(0, 10).map((d) => (
                            <span key={d.stat} className={d.delta > 0 ? 'delta-pos' : 'delta-neg'}>
                              {formatSignedDelta(d)}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="obtain-block">
                        <h4>How to get it</h4>
                        {obtain.how === 'drop' || s.suggested_drops_mobs || s.suggested_zone ? (
                          <div className="obtain-section">
                            <div>
                              <span className="muted">Zone: </span>
                              {s.suggested_zone ? (
                                <button
                                  type="button"
                                  className="zone-link"
                                  onClick={() => openZone(s.suggested_zone, s.suggested_drops_mobs || '')}
                                >
                                  {s.suggested_zone}
                                </button>
                              ) : (
                                <span className="muted">unknown</span>
                              )}
                            </div>
                            {(s.suggested_drops_mobs || dropMobs.length > 0) && (
                              <div style={{ marginTop: '0.35rem' }}>
                                <span className="muted">Drops from: </span>
                                {dropMobs.length > 0 ? (
                                  <ul className="mob-list" style={{ margin: '0.25rem 0 0' }}>
                                    {dropMobs.map((m) => (
                                      <li key={m.name}>
                                        <strong>{m.name}</strong>
                                        {m.level != null && m.level !== '' ? ` · L${m.level}` : ''}
                                        {m.spawn_notes ? ` · ${m.spawn_notes}` : ''}
                                        {String(m.spawn_notes || '').includes('CONFLICT') ? (
                                          <span className="source-conflict" data-testid="source-conflict"> Source conflict</span>
                                        ) : null}
                                      </li>
                                    ))}
                                  </ul>
                                ) : (
                                  <span>{s.suggested_drops_mobs}</span>
                                )}
                              </div>
                            )}
                          </div>
                        ) : null}
                        {(s.suggested_quest_name || obtain.quest_name) && (
                          <div className="obtain-section" style={{ marginTop: '0.55rem' }}>
                            <div>
                              <span className="muted">Quest: </span>
                              <strong>{s.suggested_quest_name || obtain.quest_name}</strong>
                              {guide.url ? (
                                <>
                                  {' · '}
                                  <MaybeWikiLink href={guide.url} onConfirmWiki={confirmOpenEqlwiki} title="eqlwiki">
                                    eqlwiki
                                  </MaybeWikiLink>
                                </>
                              ) : null}
                            </div>
                            {components.length > 0 && (
                              <table className="quest-components" style={{ marginTop: '0.4rem' }}>
                                <thead>
                                  <tr>
                                    <th>Item</th>
                                    <th>Who</th>
                                    <th>Where</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {components.map((c, i) => (
                                    <tr key={`${c.item}-${i}`}>
                                      <td>{c.item}</td>
                                      <td>{c.who}</td>
                                      <td>{c.where}</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                            <div style={{ marginTop: '0.45rem' }}>
                              <button
                                type="button"
                                className="primary"
                                onClick={() => openQuestHub(s.suggested_quest_name || obtain.quest_name)}
                              >
                                Open in Quest Hub
                              </button>
                            </div>
                            {steps.length > 0 ? (
                              <ol className="quest-steps">
                                {steps.map((step, i) => (
                                  <li key={i}>{step}</li>
                                ))}
                              </ol>
                            ) : (
                              <p className="muted" style={{ fontSize: '0.8rem', marginTop: '0.35rem' }}>
                                {guide.note || guide.error || 'Quest steps not in local DB — open eqlwiki link if shown.'}
                              </p>
                            )}
                          </div>
                        )}
                        {!s.suggested_zone && !s.suggested_drops_mobs && !s.suggested_quest_name && !obtain.quest_name && (
                          <p className="muted" style={{ fontSize: '0.8rem' }}>
                            No zone/drop/quest source recorded for this item in the decoded catalog.
                          </p>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}

          <footer className="muted" style={{ marginTop: '1.5rem', fontSize: '0.78rem', lineHeight: 1.45 }}>
            Stats from decoded catalog / eqlwiki only — never invented.
            Use <strong>Shortcuts</strong> or press <strong>?</strong>, the help icon, <strong>Credits</strong>, and the cog in the header anytime.
            {isDesktopApp && (
              <>
                {' '}Desktop: window <strong>X</strong>, <strong>Alt+F4</strong>, or{' '}
                <button type="button" className="zone-link" onClick={quitDesktopApp}>Quit</button>
                {' '}in Settings / the side menu.
              </>
            )}
          </footer>
        </div>
      </div>

      {settingsOpen && (
        <div className="modal-backdrop" onClick={() => setSettingsOpen(false)} role="presentation">
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Settings">
            <h2>Settings</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              Options save on this device. Themes apply immediately. Your working session is restored the next time you open the app.
            </p>
            <div className="settings-grid">
              <div className="settings-row">
                <div>
                  <label>Color theme</label>
                  <span className="muted">Pick a look that stays readable without clutter.</span>
                </div>
                <div className="theme-picks">
                  {THEME_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className={`theme-pick${uiSettings.theme === t.id ? ' on' : ''}`}
                      onClick={() => patchUiSettings({ theme: t.id })}
                    >
                      <strong>{t.label}</strong>
                      <span>{t.blurb}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-row">
                <div>
                  <label htmlFor="set-funny-tips">Funny loading tips</label>
                  <span className="muted">EQ-style quips under the load bar.</span>
                </div>
                <label className="check" style={{ marginTop: 0 }}>
                  <input
                    id="set-funny-tips"
                    type="checkbox"
                    checked={uiSettings.funnyLoadingTips !== false}
                    onChange={(e) => patchUiSettings({ funnyLoadingTips: e.target.checked })}
                  />
                  Enabled
                </label>
              </div>
              <div className="settings-row">
                <div>
                  <label htmlFor="set-compact-badges">Compact status badges</label>
                  <span className="muted">Tighter badge row under BiS / Simulator controls.</span>
                </div>
                <label className="check" style={{ marginTop: 0 }}>
                  <input
                    id="set-compact-badges"
                    type="checkbox"
                    checked={uiSettings.compactBadges !== false}
                    onChange={(e) => patchUiSettings({ compactBadges: e.target.checked })}
                  />
                  Enabled
                </label>
              </div>
              <div className="settings-row">
                <div>
                  <label htmlFor="set-reduce-motion">Reduce motion</label>
                  <span className="muted">Steady progress bar instead of a sliding animation.</span>
                </div>
                <label className="check" style={{ marginTop: 0 }}>
                  <input
                    id="set-reduce-motion"
                    type="checkbox"
                    checked={!!uiSettings.reduceMotion}
                    onChange={(e) => patchUiSettings({ reduceMotion: e.target.checked })}
                  />
                  Enabled
                </label>
              </div>
              <SyncSettingsHost />
              <div className="settings-row">
                <div>
                  <label>Working session</label>
                  <span className="muted">
                    Remembers your tab, classes, race, level, filters, simulator gear, searches, and Parser log — including after a crash.
                    Saved builds and the EQ install folder are kept.
                  </span>
                </div>
                <div>
                  <button type="button" onClick={() => setResetArmed((on) => !on)}>
                    Reset to defaults
                  </button>
                  {resetArmed && (
                    <div style={{ marginTop: '0.45rem' }}>
                      <p className="muted" style={{ margin: '0 0 0.35rem' }}>
                        Clear the remembered session and start fresh?
                      </p>
                      <button type="button" className="primary" onClick={resetWorkspaceToDefaults}>
                        Start fresh
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {isDesktopApp && <CloseActionSettingHost />}
              {isDesktopApp && (
                <div className="settings-row">
                  <div>
                    <label>Quit application</label>
                    <span className="muted">
                      Closes the planner. The window X quits unless Minimize to tray is selected. Alt+F4 quits. The stock File menu is hidden.
                    </span>
                  </div>
                  <button type="button" className="quit-app-btn" onClick={quitDesktopApp}>
                    Quit
                  </button>
                </div>
              )}
            </div>
            <div className="modal-actions">
              {isDesktopApp && (
                <button type="button" className="quit-app-btn" onClick={quitDesktopApp}>
                  Quit
                </button>
              )}
              <button type="button" onClick={() => setSettingsOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {appHelpOpen && (
        <div className="modal-backdrop" onClick={() => setAppHelpOpen(false)} role="presentation">
          <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Help">
            <h2>{APP_HELP.title}</h2>
            <p className="muted" style={{ marginTop: 0 }}>{APP_HELP.intro}</p>
            <div className="help-sections">
              {APP_HELP.sections.map((sec) => (
                <section key={sec.id} className="help-section">
                  <h3>{sec.title}</h3>
                  <ul>
                    {sec.body.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
            <div className="modal-actions">
              {isDesktopApp && (
                <button type="button" className="quit-app-btn" onClick={quitDesktopApp}>
                  Quit
                </button>
              )}
              <button type="button" className="primary" onClick={() => setAppHelpOpen(false)}>Got it</button>
            </div>
          </div>
        </div>
      )}

      <DashboardToasts />
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
      {creditsOpen && <CreditsDialog onClose={() => setCreditsOpen(false)} />}
      {whatsNewOpen && (
        <WhatsNewDialog
          onClose={() => {
            setWhatsNewSeenId(WHATS_NEW_ID)
            setWhatsNewOpen(false)
          }}
        />
      )}

      <ZoneModal detail={zoneDetail} onClose={() => setZoneDetail(null)} onConfirmWiki={confirmOpenEqlwiki} />
      <HelpModal markdown={helpMd} onClose={() => setHelpMd(null)} />

      <ItemActionMenu
        menu={dropItemMenu}
        wishPinned={dropItemMenu ? isWished(wishByCharacter, wishCharacter, dropItemMenu.name) : false}
        onSearch={(name) => openItemInSearch(name)}
        onWiki={(url) => {
          setDropItemMenu(null)
          openEqlwikiNow(url)
        }}
        onWish={(name) => {
          toggleWishItem(name)
        }}
        onClose={() => setDropItemMenu(null)}
      />

      <WikiConfirmMenu menu={wikiConfirm} onOpen={acceptWikiConfirm} onCancel={cancelWikiConfirm} />

      {hoverTip ? (
        <div
          className="hover-tip"
          style={{ left: hoverTip.x, top: hoverTip.y }}
          role="tooltip"
        >
          <button
            type="button"
            className="hover-tip-close"
            aria-label="Close item details"
            onClick={() => hideHoverTip('escape')}
          >
            ×
          </button>
          {hoverTip.kind === 'buff' ? (
            <img
              className="item-icon buff-icon"
              src={hoverTip.image || spellIconUrl(hoverTip.icon)}
              alt=""
              width={40}
              height={40}
              onError={(e) => { e.currentTarget.style.display = 'none' }}
            />
          ) : (
            <ItemIcon name={hoverTip.name} />
          )}
          <div className="hover-tip-body">
            <div className="hover-tip-name">{hoverTip.name}</div>
            {hoverTip.statsText ? (
              <pre className="hover-tip-stats">{hoverTip.statsText}</pre>
            ) : (
              <div className="muted">No stats</div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
