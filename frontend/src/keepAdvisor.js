/** Display helpers for Keep Advisor. Verdicts come from the sidecar. */

export const KEEP_ADVISOR_NOTE =
  'Checks the bundled Epic 1.0 dataset and the item catalog. Live loot comes from the EQ log. Inventory checks use the imported inventory file. This window does not read the game.'

export const KEEP_FILTERS = [
  { id: 'all', label: 'All Loot' },
  { id: 'keep', label: 'Epic / Keep Only' },
]

export function verdictClass(badge) {
  if (badge === 'epic') return 'keep-badge keep-badge-epic'
  if (badge === 'gear') return 'keep-badge keep-badge-gear'
  return 'keep-badge keep-badge-none'
}

export function flagLine(flags) {
  const list = Array.isArray(flags) ? flags.filter(Boolean) : []
  return list.join(' · ')
}

export function epicLine(advice) {
  const epics = Array.isArray(advice?.epics) ? advice.epics : []
  if (!epics.length) return ''
  return epics.map((row) => `${row.class}: ${row.epic}`).join(' · ')
}

export function lootItemName(row) {
  return String(row?.item || row?.name || '').trim()
}

export function filterLootRows(rows, filter) {
  const list = Array.isArray(rows) ? rows : []
  if (filter !== 'keep') return list
  return list.filter((row) => row?.keep?.keep)
}

export const KEEP_LOOT_REFRESH_WARNING = 'Could not refresh recent loot. Showing the last list.'

/** Keep the last good loot list when a poll is stale, cancelled, or failed. */
export function keepLootRefreshResult({
  requestSeq,
  latestSeq,
  cancelled = false,
  body = null,
  failed = false,
  previousLoot = [],
} = {}) {
  const previous = Array.isArray(previousLoot) ? previousLoot : []
  if (cancelled || requestSeq !== latestSeq) {
    return { apply: false, loot: previous, warning: null }
  }
  if (failed || body?.error) {
    const detail = body?.error ? String(body.error) : ''
    return {
      apply: true,
      loot: previous,
      warning: detail || KEEP_LOOT_REFRESH_WARNING,
    }
  }
  return {
    apply: true,
    loot: Array.isArray(body?.loot) ? body.loot : previous,
    warning: '',
  }
}

export function inventoryNames(importMeta) {
  const names = []
  const seen = new Set()
  const push = (value) => {
    const name = String(value || '').trim()
    if (!name) return
    const key = name.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    names.push(name)
  }
  for (const row of importMeta?.all_items || []) {
    push(typeof row === 'string' ? row : (row?.name || row?.base_name))
  }
  const equipment = importMeta?.equipment
  if (equipment && typeof equipment === 'object') {
    for (const value of Object.values(equipment)) {
      if (typeof value === 'string') push(value)
      else if (value && typeof value === 'object') push(value.name || value.base_name)
    }
  }
  return names
}
