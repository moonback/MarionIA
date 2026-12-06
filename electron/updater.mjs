// electron-updater est du CommonJS : on prend l'export par défaut, sinon l'import nommé échoue au démarrage.
import pkg from 'electron-updater';

const { autoUpdater } = pkg;

/**
 * Mises à jour de l'application installée : electron-updater lit latest.yml dans la dernière release GitHub
 * (publiée par electron-builder, voir "publish" dans package.json). Appelé seulement quand l'app est packagée.
 */
export function createUpdater() {
  autoUpdater.autoDownload = false; // le téléchargement démarre sur demande, depuis les réglages
  let phase = 'idle';
  let percent = 0;
  let error = null;

  autoUpdater.on('download-progress', (p) => { phase = 'downloading'; percent = Math.round(p.percent); });
  autoUpdater.on('update-downloaded', () => { phase = 'ready'; percent = 100; });
  autoUpdater.on('error', (e) => { phase = 'error'; error = e?.message ?? String(e); });

  return {
    supported: true,
    status: () => ({ phase, percent, error }),
    async download() {
      if (phase === 'downloading' || phase === 'ready') return;
      phase = 'downloading'; percent = 0; error = null;
      try {
        const result = await autoUpdater.checkForUpdates();
        if (!result?.isUpdateAvailable) { phase = 'idle'; return; }
        await autoUpdater.downloadUpdate();
      } catch (e) {
        phase = 'error';
        error = e instanceof Error ? e.message : String(e);
      }
    },
    restart() { autoUpdater.quitAndInstall(); },
  };
}
