/** Filename and bag-count helpers for the Currencies tab. Counts come from the import. */

export function characterFromInventoryFile(name) {
  const base = String(name || '').split(/[/\\]/).pop() || ''
  const withServer = /^([^_]+)_.*-Inventory\.txt$/i.exec(base)
  if (withServer) return withServer[1]
  const plain = /^(.+)-Inventory\.txt$/i.exec(base)
  return plain ? plain[1] : ''
}

export function characterFromParserLog(path) {
  const base = String(path || '').split(/[/\\]/).pop() || ''
  const match = /^eqlog_([^_]+)_.+\.txt$/i.exec(base)
  return match ? match[1] : ''
}

/** One active character for Parser, Companion, Maps, dashboards, and Keep Advisor. */
export function resolveActiveCharacter({
  parserLogPath = '',
  currencyCharacter = '',
  inventorySource = '',
} = {}) {
  return characterFromParserLog(parserLogPath)
    || String(currencyCharacter || '').trim()
    || characterFromInventoryFile(inventorySource)
}

export function bagCountsFromImport(parsed) {
  const counts = {}
  for (const row of parsed?.motes || []) {
    if (row?.name) counts[row.name] = Number(row.count) || 0
  }
  const voidTouched = parsed?.void_touched
  if (voidTouched?.name) counts[voidTouched.name] = Number(voidTouched.count) || 0
  for (const row of parsed?.wind_runes || []) {
    if (row?.name) counts[row.name] = Number(row.count) || 0
  }
  return counts
}
