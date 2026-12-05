import { useEffect, useState } from 'react';
import type { Backup } from '../../../server/src/backup.ts';
import * as api from '../api.ts';

const KIND = { auto: 'automatique', manuel: 'manuelle', 'avant-restauration': 'avant restauration' } as const;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);
const date = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

export function Backups() {
  const [list, setList] = useState<Backup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () => api.listBackups().then(setList).catch((e: Error) => setError(e.message));
  useEffect(() => { load(); }, []);

  const run = (p: Promise<unknown>, after: () => unknown = load) => {
    setBusy(true); setError(null);
    p.then(after).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const restore = (b: Backup) => {
    if (!confirm(`Restaurer la sauvegarde du ${date(b.createdAt)} ?\n\nConversations, souvenirs, tâches, réglages et fichiers de l'espace de travail seront remplacés. L'état actuel est d'abord sauvegardé, vous pourrez donc revenir en arrière.`)) return;
    run(api.restoreBackup(b.name), () => window.location.reload());
  };
  const remove = (b: Backup) => {
    if (confirm(`Supprimer définitivement la sauvegarde du ${date(b.createdAt)} ?`)) run(api.deleteBackup(b.name));
  };

  return (
    <section className="backups" aria-labelledby="backups-title" aria-busy={list === null || busy}>
      <h3 id="backups-title">Sauvegardes</h3>
      <p>Une sauvegarde automatique est faite chaque jour (les 7 dernières sont gardées) dans <code>data/backups/</code>. Elle contient la base et l'espace de travail.</p>
      <div className="backup-create"><button type="button" className="primary" disabled={busy} onClick={() => run(api.createBackup())}>Sauvegarder maintenant</button></div>
      {error && <div className="field-error" role="alert">{error}</div>}
      {list === null && !error && <p className="hint" role="status">Chargement des sauvegardes…</p>}
      {list && list.length === 0 && <p className="hint">Aucune sauvegarde pour l'instant.</p>}
      {list && list.length > 0 && (
        <ul className="memory-list backups-list">
          {list.map((b) => (
            <li key={b.name}>
              <span>{date(b.createdAt)} <small>· {KIND[b.kind]} · {size(b.size)}</small></span>
              <span className="backup-actions">
                <button type="button" disabled={busy} onClick={() => restore(b)}>Restaurer</button>
                <button type="button" disabled={busy} onClick={() => remove(b)} aria-label={`Supprimer la sauvegarde du ${date(b.createdAt)}`}>Supprimer</button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
