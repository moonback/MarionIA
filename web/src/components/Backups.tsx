import { useEffect, useState } from 'react';
import type { Backup } from '../../../server/src/backup.ts';
import * as api from '../api.ts';
import { Dialog } from './Dialog.tsx';

const KIND = { auto: 'automatique', manuel: 'manuelle', 'avant-restauration': 'avant restauration' } as const;
const size = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);
const date = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });

export function Backups() {
  const [list, setList] = useState<Backup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoreTarget, setRestoreTarget] = useState<Backup | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Backup | null>(null);
  const load = () => api.listBackups().then(setList).catch((e: Error) => setError(e.message));
  useEffect(() => { load(); }, []);

  const run = (p: Promise<unknown>, after: () => unknown = load) => {
    setBusy(true); setError(null);
    p.then(after).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const restore = (b: Backup) => setRestoreTarget(b);
  const remove = (b: Backup) => setDeleteTarget(b);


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
      <Dialog open={!!restoreTarget} title="Restaurer une sauvegarde" description="Les données actuelles seront remplacées. Une sauvegarde de l’état actuel sera créée avant la restauration." onClose={() => setRestoreTarget(null)} actions={<><button type="button" className="secondary" disabled={busy} onClick={() => setRestoreTarget(null)}>Annuler</button><button type="button" className="danger-btn" disabled={busy} onClick={() => { if (restoreTarget) run(api.restoreBackup(restoreTarget.name), () => window.location.reload()); setRestoreTarget(null); }}>Restaurer</button></>}><p>Restaurer la sauvegarde du {restoreTarget ? date(restoreTarget.createdAt) : ""} ?</p><p>Conversations, souvenirs, tâches, réglages et fichiers de l’espace de travail seront remplacés.</p></Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer la sauvegarde" description="Cette sauvegarde sera définitivement supprimée." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" disabled={busy} onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" disabled={busy} onClick={() => { if (deleteTarget) run(api.deleteBackup(deleteTarget.name)); setDeleteTarget(null); }}>Supprimer</button></>}><p>Supprimer la sauvegarde du {deleteTarget ? date(deleteTarget.createdAt) : ""} ?</p></Dialog>
    </section>
  );
}
