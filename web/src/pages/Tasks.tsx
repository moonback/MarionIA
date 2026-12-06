import { useCallback, useEffect, useState } from 'react';
import type { Task } from '../../../server/src/tools/tasks.ts';
import * as api from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';

export function TasksPage() {
  const [items, setItems] = useState<Task[]>([]);
  const [showDone, setShowDone] = useState(false);
  const [title, setTitle] = useState('');
  const [dueAt, setDueAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(() => api.listTasks(showDone).then(setItems).catch((e: Error) => setError(e.message)), [showDone]);
  useEffect(() => { load(); }, [load]);
  const run = (p: Promise<unknown>) => p.then(load).catch((e: Error) => setError(e.message));

  const add = () => {
    if (!title.trim()) return;
    run(api.addTask(title.trim(), dueAt || null).then(() => { setTitle(''); setDueAt(''); setCreateOpen(false); }));
  };
  // Date-only values ("YYYY-MM-DD") are overdue once the day is over; compare as local end of day.
  const overdue = (t: Task) => !t.done && !!t.dueAt && new Date(t.dueAt.length === 10 ? t.dueAt + 'T23:59:59' : t.dueAt).getTime() < Date.now();

  return (
    <div className="tasks-page task-manager-page workspace-tasks-page">
      <header className="workspace-hero workspace-hero-tasks"><div><span className="workspace-eyebrow">ESPACE DE TRAVAIL · ORGANISATION</span><h2>Tâches</h2><p>Gardez le fil de vos actions, suivez les échéances et marquez vos tâches terminées.</p></div><span className="workspace-hero-symbol" aria-hidden="true">✓</span></header>
      {error && <div className="banner" role="alert">{error}</div>}
      <div className="task-toolbar"><div><strong>{items.length}</strong><span> tâche{items.length === 1 ? '' : 's'} {showDone ? 'affichée(s)' : 'à traiter'}</span></div><button type="button" className="primary" onClick={() => setCreateOpen(true)}>＋ Nouvelle tâche</button></div>
      <label className="task-show-done"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Afficher les tâches faites</label>
      {items.length === 0 && <p className="empty">Aucune tâche.</p>}
      <ul className="memory-list task-list">
        {items.map((t) => (
          <li key={t.id}>
            <label>
              <input type="checkbox" checked={t.done} onChange={(e) => run(api.setTaskDone(t.id, e.target.checked))} />{' '}
              <span style={t.done ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>{t.title}</span>
              {t.dueAt && <small style={overdue(t) ? { color: 'var(--danger)', marginLeft: 8 } : { marginLeft: 8 }}>{overdue(t) ? 'En retard : ' : 'Échéance : '}{t.dueAt.slice(0, 10)}</small>}
            </label>
            <button type="button" className="icon-btn" aria-label={"Supprimer " + t.title} onClick={() => setDeleteTarget(t)}>×</button>
          </li>
        ))}
      </ul>
      <Dialog open={createOpen} title="Nouvelle tâche" description="Ajoute une tâche à ta liste et définis une échéance si nécessaire." onClose={() => setCreateOpen(false)} actions={<><button type="button" className="secondary" onClick={() => setCreateOpen(false)}>Annuler</button><button type="button" className="primary" disabled={!title.trim()} onClick={add}>Créer la tâche</button></>}>
        <div className="task-create-fields"><label className="dialog-field">Intitulé<input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && title.trim()) add(); }} placeholder="Ex. Préparer le compte rendu" /></label><label className="dialog-field">Échéance <input type="date" value={dueAt} onChange={(e) => setDueAt(e.target.value)} /></label></div>
      </Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer la tâche" description="Cette tâche sera définitivement supprimée." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) run(api.deleteTask(deleteTarget.id)); setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer « {deleteTarget?.title} » ?</p>
      </Dialog>
    </div>
  );
}
