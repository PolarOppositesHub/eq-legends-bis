/**
 * Stage 3 navigation: 19 leaf pages grouped into 5 workspaces.
 * Saved tab ids stay the same so session restore, shortcuts, and jumps
 * still open the exact page.
 */

export const WORKSPACES = [
  {
    id: 'live',
    label: 'Live Play',
    defaultTab: 'overview',
    tabs: [
      { id: 'overview', label: 'Overview' },
      { id: 'parser', label: 'Parser' },
      { id: 'loot', label: 'Loot' },
      { id: 'leveling', label: 'Leveling' },
      { id: 'keep', label: 'Keep Advisor' },
    ],
  },
  {
    id: 'overlays',
    label: 'Overlays & Alerts',
    defaultTab: 'alerts',
    tabs: [
      { id: 'alerts', label: 'Overlays', pane: 'overlays' },
      { id: 'alerts', label: 'Alert Rules', pane: 'rules' },
    ],
  },
  {
    id: 'build',
    label: 'Build & BiS',
    defaultTab: 'bis',
    tabs: [
      { id: 'bis', label: 'Best in Slot' },
      { id: 'sim', label: 'Simulator' },
      { id: 'upgrades', label: 'Upgrade Priority' },
      { id: 'requirements', label: 'Requirements' },
      { id: 'wishlist', label: 'Wish list' },
    ],
  },
  {
    id: 'character',
    label: 'Character',
    defaultTab: 'character',
    tabs: [
      { id: 'character', label: 'Character' },
      { id: 'currencies', label: 'Currencies' },
      { id: 'companion', label: 'Companion' },
    ],
  },
  {
    id: 'world',
    label: 'World & Reference',
    defaultTab: 'maps',
    tabs: [
      { id: 'maps', label: 'Maps' },
      { id: 'quests', label: 'Quest Hub' },
      { id: 'raids', label: 'Raid targets' },
      { id: 'mobs', label: 'Mobs' },
      { id: 'search', label: 'Item Search' },
    ],
  },
]

export const LEAF_TABS = [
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

const TAB_ALIASES = {
  bags: 'character',
  overlays: 'alerts',
  'alert-rules': 'alerts',
  rules: 'alerts',
}

const LEAF_IDS = new Set(LEAF_TABS.map((row) => row.id))

export function resolveTab(value) {
  if (typeof value !== 'string' || !value) return 'overview'
  const aliased = TAB_ALIASES[value] || value
  return LEAF_IDS.has(aliased) ? aliased : 'overview'
}

export function workspaceForTab(tab) {
  const id = resolveTab(tab)
  return WORKSPACES.find((workspace) => workspace.tabs.some((row) => row.id === id)) || WORKSPACES[0]
}

export function defaultTabForWorkspace(workspaceId) {
  const workspace = WORKSPACES.find((row) => row.id === workspaceId)
  return workspace ? workspace.defaultTab : 'overview'
}

export function alertsPaneFromTab(value) {
  if (value === 'rules' || value === 'alert-rules') return 'rules'
  return 'overlays'
}

export function trioIsProminent(tab) {
  const workspace = workspaceForTab(tab)
  return workspace.id === 'build' || workspace.id === 'character'
}

export function subtabIsActive(tab, alertsPane, row) {
  if (resolveTab(tab) !== row.id) return false
  if (row.pane) return (alertsPane || 'overlays') === row.pane
  return true
}
