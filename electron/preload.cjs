const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('marionBrowser', Object.freeze({
  setBounds(bounds) {
    if (!bounds || !['x', 'y', 'width', 'height'].every((key) => Number.isFinite(bounds[key]))) return;
    ipcRenderer.send('marion-browser:set-bounds', {
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    });
  },
}));

contextBridge.exposeInMainWorld('marionDiagnostics', Object.freeze({
  write(entry) {
    if (!entry || typeof entry.event !== 'string') return;
    ipcRenderer.send('marion-diagnostics:append', {
      diagnosticId: typeof entry.diagnosticId === 'string' ? entry.diagnosticId : null,
      elapsedMs: Number.isFinite(entry.elapsedMs) ? entry.elapsedMs : null,
      event: entry.event.slice(0, 120),
      details: entry.details && typeof entry.details === 'object' ? entry.details : {},
    });
  },
}));
