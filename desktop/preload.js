const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('eqDesktop', {
  isDesktop: true,
  platform: process.platform,
  checkForUpdates: () => ipcRenderer.invoke('eq:check-updates'),
  appInfo: () => ipcRenderer.invoke('eq:app-info'),
  quit: () => ipcRenderer.invoke('eq:quit'),
  getSettings: () => ipcRenderer.invoke('eq:settings-get'),
  setSettings: (patch) => ipcRenderer.invoke('eq:settings-set', patch),
  getWorkspace: () => ipcRenderer.invoke('eq:workspace-get'),
  setWorkspace: (session) => ipcRenderer.invoke('eq:workspace-set', session),
  clearWorkspace: () => ipcRenderer.invoke('eq:workspace-clear'),
  pickEqInstallFolder: () => ipcRenderer.invoke('eq:pick-eq-install-folder'),
  findLatestInventory: (folder) => ipcRenderer.invoke('eq:find-latest-inventory', folder),
  listInventoryFiles: (folder) => ipcRenderer.invoke('eq:list-inventory-files', folder),
  readInventoryFile: (filePath) => ipcRenderer.invoke('eq:read-inventory-file', filePath),
  watchInventory: (args) => ipcRenderer.invoke('eq:watch-inventory', args),
  onInventoryReady: (cb) => {
    const listener = (_event, info) => {
      try { cb(info); } catch (_) { /* ignore */ }
    };
    ipcRenderer.on('eq:inventory-ready', listener);
    return () => ipcRenderer.removeListener('eq:inventory-ready', listener);
  },
  openOverlay: (args) => ipcRenderer.invoke('eq:overlay-open', args),
  closeOverlay: (args) => ipcRenderer.invoke('eq:overlay-close', args),
  setOverlayLock: (args) => ipcRenderer.invoke('eq:overlay-lock', args),
  setOverlayOpacity: (args) => ipcRenderer.invoke('eq:overlay-opacity', args),
  setOverlayAppearance: (args) => ipcRenderer.invoke('eq:overlay-appearance', args),
  setOverlayXpView: (args) => ipcRenderer.invoke('eq:overlay-xp-view', args),
  getOverlayState: () => ipcRenderer.invoke('eq:overlay-state'),
  getVideoMode: (args) => ipcRenderer.invoke('eq:video-mode', args),
  getLogFlag: (args) => ipcRenderer.invoke('eq:log-flag', args),
  resetOverlayBounds: (args) => ipcRenderer.invoke('eq:overlay-reset-bounds', args),
  pickEqLogFile: () => ipcRenderer.invoke('eq:pick-eq-log-file'),
  onOverlayState: (cb) => {
    const listener = (_event, state) => {
      try { cb(state); } catch (_) { /* ignore */ }
    };
    ipcRenderer.on('eq:overlay-state', listener);
    return () => ipcRenderer.removeListener('eq:overlay-state', listener);
  },
  pickSoundFile: () => ipcRenderer.invoke('eq:pick-sound-file'),
  readSoundFile: (filePath) => ipcRenderer.invoke('eq:read-sound-file', filePath),
  onOverlayConfig: (cb) => {
    const listener = (_event, config) => {
      try { cb(config); } catch (_) { /* ignore */ }
    };
    ipcRenderer.on('eq:overlay-config', listener);
    return () => ipcRenderer.removeListener('eq:overlay-config', listener);
  },
  syncTouch: () => ipcRenderer.invoke('eq:sync-touch'),
  syncNow: () => ipcRenderer.invoke('eq:sync-now'),
  pickSyncFolder: () => ipcRenderer.invoke('eq:pick-sync-folder'),
  signInOneDrive: () => ipcRenderer.invoke('eq:onedrive-sign-in'),
  signOutOneDrive: () => ipcRenderer.invoke('eq:onedrive-sign-out'),
  signInGoogleDrive: () => ipcRenderer.invoke('eq:google-drive-sign-in'),
  signOutGoogleDrive: () => ipcRenderer.invoke('eq:google-drive-sign-out'),
  windowMinimize: () => ipcRenderer.invoke('eq:window-minimize'),
  windowToggleMaximize: () => ipcRenderer.invoke('eq:window-toggle-maximize'),
  windowClose: () => ipcRenderer.invoke('eq:window-close'),
  windowState: () => ipcRenderer.invoke('eq:window-state'),
  onWindowState: (cb) => {
    const listener = (_event, state) => {
      try { cb(state); } catch (_) { /* ignore */ }
    };
    ipcRenderer.on('eq:window-state', listener);
    return () => ipcRenderer.removeListener('eq:window-state', listener);
  },
  askGrok: (args) => ipcRenderer.invoke('eq:ask-grok', { prompt: args && args.prompt ? String(args.prompt) : '' }),
  grokStatus: () => ipcRenderer.invoke('eq:grok-status'),
  grokInstall: (confirmed) => ipcRenderer.invoke('eq:grok-install', { confirmed: confirmed === true }),
  grokLogin: () => ipcRenderer.invoke('eq:grok-login'),
  grokAsk: (args) => ipcRenderer.invoke('eq:grok-ask', args),
  cancelGrok: (id) => ipcRenderer.invoke('eq:grok-cancel', id),
  onGrokResult: (cb) => {
    const listener = (_event, result) => {
      try { cb(result); } catch (_) { /* ignore */ }
    };
    ipcRenderer.on('eq:grok-result', listener);
    return () => ipcRenderer.removeListener('eq:grok-result', listener);
  },
  splashFinished: () => ipcRenderer.send('eq:splash-finished'),
  onSplashStop: (cb) => {
    ipcRenderer.on('eq:splash-stop', () => {
      try { cb(); } catch (_) { /* ignore */ }
    });
  },
});
