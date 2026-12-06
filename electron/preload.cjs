const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('marionBrowser', Object.freeze({
  setBounds(bounds) {
    if (!bounds || !['x', 'y', 'width', 'height'].every((key) => Number.isFinite(bounds[key]))) return;
    ipcRenderer.send('marion-browser:set-bounds', {
      x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
    });
  },
}));
