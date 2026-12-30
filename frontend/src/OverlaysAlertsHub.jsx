import { useState } from 'react'
import { AlertsPanel } from './AlertsTab.jsx'
import { OverlaysPanel } from './OverlaysPanel.jsx'

export function OverlaysAlertsHub({
  character = '',
  folder = '',
  loadout = '',
}) {
  const [pane, setPane] = useState('overlays')
  return (
    <div className="panel overlays-alerts-hub" data-testid="overlays-alerts-hub">
      <h2 style={{ marginTop: 0, fontSize: '1.1rem' }}>Overlays & Alerts</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Open, lock, and place every overlay from this page. Alert rules stay on the second tab.
      </p>
      <div className="hub-tabs" role="tablist" aria-label="Overlays and alerts">
        <button
          type="button"
          role="tab"
          aria-selected={pane === 'overlays'}
          className={pane === 'overlays' ? 'active' : ''}
          data-testid="hub-tab-overlays"
          onClick={() => setPane('overlays')}
        >
          Overlays
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pane === 'rules'}
          className={pane === 'rules' ? 'active' : ''}
          data-testid="hub-tab-rules"
          onClick={() => setPane('rules')}
        >
          Alert Rules
        </button>
      </div>
      {pane === 'overlays' ? (
        <OverlaysPanel character={character} folder={folder} loadout={loadout} />
      ) : (
        <AlertsPanel character={character} embedded />
      )}
    </div>
  )
}
