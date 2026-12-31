const BASE = ''
const DEFAULT_TIMEOUT_MS = 20000

async function req(path, opts = {}) {
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS
  const { timeoutMs: _ignored, signal: userSignal, ...fetchOpts } = opts
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onUserAbort = () => controller.abort()
  if (userSignal) {
    if (userSignal.aborted) controller.abort()
    else userSignal.addEventListener('abort', onUserAbort, { once: true })
  }
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(fetchOpts.headers || {}) },
      ...fetchOpts,
      signal: controller.signal,
    })
    if (!res.ok) {
      let detail = res.statusText
      try {
        const j = await res.json()
        detail = j.detail || j.error || JSON.stringify(j)
      } catch (_) {}
      throw new Error(detail)
    }
    return res.json()
  } catch (err) {
    if (err && (err.name === 'AbortError' || controller.signal.aborted)) {
      throw new Error(`Request timed out: ${path}`)
    }
    throw err
  } finally {
    clearTimeout(timer)
    if (userSignal) userSignal.removeEventListener('abort', onUserAbort)
  }
}

export const getMeta = () => req('/api/meta')
export const postBis = (body) => req('/api/bis', { method: 'POST', body: JSON.stringify(body), timeoutMs: 60000 })
export const getPriorityDefaults = (classes) => {
  const q = new URLSearchParams()
  for (const c of classes || []) q.append('classes', c)
  return req(`/api/priority-defaults?${q}`)
}
export const getItems = (params) => {
  const q = new URLSearchParams(params)
  return req(`/api/items?${q}`)
}
export const searchItems = (params) => {
  const q = new URLSearchParams(params)
  return req(`/api/item-search?${q}`)
}
export const getItemDetail = (name) => {
  const q = new URLSearchParams({ name })
  return req(`/api/item-detail?${q}`, { timeoutMs: 30000 })
}
export const ensureItemImage = async (name) => {
  const q = new URLSearchParams({ name })
  const info = await req(`/api/item-image/ensure?${q}`, { method: 'POST', timeoutMs: 30000 })
  if (!info || info.error || info.cached === false) {
    throw new Error((info && info.error) || 'image not available')
  }
  return info
}
export const itemImageUrl = (name) => {
  if (!name) return ''
  return `/api/item-image?name=${encodeURIComponent(name)}`
}
export const spellIconUrl = (icon) => {
  if (!icon) return ''
  return `/api/spell-icon?name=${encodeURIComponent(icon)}`
}
export const postSimulate = (body) => req('/api/simulate', { method: 'POST', body: JSON.stringify(body), timeoutMs: 60000 })
export const exportXlsx = (classes) => req('/api/export/xlsx', { method: 'POST', body: JSON.stringify({ classes }), timeoutMs: 120000 })
export const getZones = () => req('/api/zones')
export const getZone = (name, drops_mobs) => {
  const q = new URLSearchParams()
  if (drops_mobs != null) q.set('drops_mobs', drops_mobs)
  const qs = q.toString()
  return req(`/api/zones/${encodeURIComponent(name)}${qs ? `?${qs}` : ''}`)
}
export const getZoneDetail = (zone, drops_mobs = '') => {
  const q = new URLSearchParams({ zone, drops_mobs })
  return req(`/api/zone-detail?${q}`)
}
export const parseInventory = (text) =>
  req('/api/inventory/parse', { method: 'POST', body: JSON.stringify({ text }) })
export const importInventory = (text) =>
  req('/api/inventory/import', { method: 'POST', body: JSON.stringify({ text }) })
export const upgradeSuggestions = (body) =>
  req('/api/inventory/upgrade-suggestions', { method: 'POST', body: JSON.stringify(body), timeoutMs: 60000 })
export const getInventoryHelp = () => req('/api/help/inventory')
export const listQuests = (params = {}) => {
  const q = new URLSearchParams(params)
  return req(`/api/quests?${q}`)
}
export const getQuestGuide = (name, fetch = true) => {
  const q = new URLSearchParams({ name, fetch: String(!!fetch) })
  return req(`/api/quest-guide?${q}`)
}
export const getQuestDetail = (body) =>
  req('/api/quest-detail', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: body && body.fetch === false ? 12000 : 30000,
  })
export const listMobs = (params = {}) => {
  const q = new URLSearchParams(params)
  return req(`/api/mobs?${q}`)
}
export const getMobDetail = (body) =>
  req('/api/mob-detail', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: body && body.fetch === false ? 12000 : 30000,
  })
export const getCurrencies = (character) => {
  const q = new URLSearchParams({ character: character || '' })
  return req(`/api/currencies?${q}`)
}
export const setCurrencyAnchor = (body) =>
  req('/api/currencies/anchor', { method: 'POST', body: JSON.stringify(body) })
export const adjustCurrency = (body) =>
  req('/api/currencies/adjust', { method: 'POST', body: JSON.stringify(body) })
export const setAllCurrencyCounts = (body) =>
  req('/api/currencies/set-all', { method: 'POST', body: JSON.stringify(body) })
export const recordCurrencyUsed = (body) =>
  req('/api/currencies/used', { method: 'POST', body: JSON.stringify(body) })
export const condenseCurrency = (body) =>
  req('/api/currencies/condense', { method: 'POST', body: JSON.stringify(body) })
export const undoCurrency = (body) =>
  req('/api/currencies/undo', { method: 'POST', body: JSON.stringify(body) })
export const reconcileCurrencies = (body) =>
  req('/api/currencies/reconcile', { method: 'POST', body: JSON.stringify(body) })
export const postUpgradePlan = (body) =>
  req('/api/requirements/upgrades', { method: 'POST', body: JSON.stringify(body) })
export const postPlaneOfSky = (body) =>
  req('/api/requirements/pos', { method: 'POST', body: JSON.stringify(body) })
export const getKeepAdvisor = (q = '') => {
  const params = new URLSearchParams()
  if (q) params.set('q', q)
  const qs = params.toString()
  return req(`/api/keep-advisor${qs ? `?${qs}` : ''}`)
}
export const getKeepAdvisorClasses = () => req('/api/keep-advisor/classes')
export const getKeepAdvisorClass = (name) => {
  const q = new URLSearchParams({ name: name || '' })
  return req(`/api/keep-advisor/class?${q}`)
}
export const getKeepAdvisorLoot = (character, options = {}) => {
  const q = new URLSearchParams()
  if (character) q.set('character', character)
  if (options.keepOnly) q.set('keep_only', 'true')
  q.set('limit', String(options.limit || 40))
  return req(`/api/keep-advisor/loot?${q}`)
}
export const postKeepAdvisorScan = (names) =>
  req('/api/keep-advisor/scan', { method: 'POST', body: JSON.stringify({ names: names || [] }) })
export const getParserLoot = (character) => {
  const q = new URLSearchParams({ character: character || '', limit: '500' })
  return req(`/api/parser/loot?${q}`)
}
