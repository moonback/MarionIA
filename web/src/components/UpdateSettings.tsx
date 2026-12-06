import { useEffect, useState } from 'react';
import type { UpdateInfo } from '../../../server/src/update.ts';
import * as api from '../api.ts';

/** Version status and one-click update, read from the GitHub release (see server/src/update.ts). */
export function UpdateSettings() {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (force = false) => {
    setBusy(true);
    setError(null);
    return api.getUpdate(force).then(setInfo).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  useEffect(() => { void load(false); }, []);

  // While the installed app downloads the update, poll its progress.
  const phase = info?.install.phase;
  useEffect(() => {
    if (phase !== 'downloading') return;
    const timer = setInterval(() => { api.getUpdate().then(setInfo).catch(() => {}); }, 1500);
    return () => clearInterval(timer);
  }, [phase]);

  const download = () => {
    setError(null);
    api.downloadUpdate().then(() => api.getUpdate()).then(setInfo).catch((e: Error) => setError(e.message));
  };
  // The app quits to install: the request may drop before its response, which is expected.
  const restart = () => { api.restartForUpdate().catch(() => {}); };

  if (!info) return <p className="empty">{error ?? 'Vérification…'}</p>;

  const { install } = info;
  const failed = info.error;
  return (
    <div className="update-panel">
      <div className="update-versions">
        <div><span className="setting-title">Version installée</span><code>{info.currentVersion}</code></div>
        <div><span className="setting-title">Dernière version</span><code>{info.latestVersion ?? '—'}</code></div>
      </div>

      {failed && <div className="banner" role="alert">Impossible de vérifier les mises à jour : {failed}</div>}
      {error && <div className="field-error" role="alert">{error}</div>}
      {!failed && !info.updateAvailable && info.latestVersion && <p className="update-status">Marion est à jour.</p>}
      {info.updateAvailable && install.phase === 'idle' && <p className="update-status">Version {info.latestVersion} disponible.</p>}
      {install.phase === 'downloading' && <p className="update-status" role="status">Téléchargement… {install.percent ?? 0} %</p>}
      {install.phase === 'ready' && <p className="update-status" role="status">Mise à jour téléchargée. Redémarre Marion pour l'installer.</p>}
      {install.phase === 'error' && <div className="field-error" role="alert">{install.error ?? 'Échec du téléchargement.'}</div>}

      <div className="update-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void load(true)}>Vérifier maintenant</button>
        {info.updateAvailable && info.canInstall && install.phase !== 'ready' && install.phase !== 'downloading' && (
          <button type="button" className="primary" onClick={download}>Télécharger la mise à jour</button>
        )}
        {install.phase === 'ready' && <button type="button" className="primary" onClick={restart}>Redémarrer et installer</button>}
        {info.updateAvailable && !info.canInstall && info.releaseUrl && (
          <button type="button" className="primary" onClick={() => window.open(info.releaseUrl!, '_blank', 'noopener')}>Voir la release sur GitHub</button>
        )}
      </div>

      {info.updateAvailable && info.notes && (
        <details className="update-notes-wrap">
          <summary>Nouveautés</summary>
          <pre className="update-notes">{info.notes}</pre>
        </details>
      )}
      {info.checkedAt && <small className="update-checked">Vérifié à {new Date(info.checkedAt).toLocaleString('fr-FR')}</small>}
    </div>
  );
}
