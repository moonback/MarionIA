import { useEffect, useState } from 'react';
import type { Conversation, Job, StoredMessage } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import { messageText } from '../exportChat.ts';
import { scheduleLabel } from '../scheduleLabel.ts';
import { Dialog } from './Dialog.tsx';

type Active = { job: Job; run: Conversation | null };

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');

// Détail d'un objectif en cours : consigne complète et échanges de l'exécution, rafraîchis toutes les 3 s.
function ObjectiveDetail({ active, onClose, onOpenRun, onCancel }: { active: Active; onClose(): void; onOpenRun(id: string): void; onCancel(job: Job): void }) {
  const { job, run } = active;
  const [messages, setMessages] = useState<StoredMessage[] | null>(null);

  useEffect(() => {
    if (!run) return;
    let alive = true;
    const load = () => api.getConversation(run.id).then((c) => { if (alive) setMessages(c.messages); }).catch(() => {});
    void load();
    const timer = window.setInterval(load, 3000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [run?.id]);

  const shown = (messages ?? []).filter((m) => m.role !== 'tool' && messageText(m).trim() !== '');

  return (
    <Dialog open title={job.name} description="Consigne et déroulé de l’exécution en cours." onClose={onClose} size="lg"
      actions={<>
        <button type="button" className="danger-btn" onClick={() => onCancel(job)}>Annuler l’objectif</button>
        {run && <button type="button" className="primary" onClick={() => onOpenRun(run.id)}>Ouvrir la conversation</button>}
      </>}>
      <p><small>Planning : {job.schedule ? scheduleLabel(job.schedule) : '—'} · Démarré : {when(job.lastRunAt)}</small></p>
      <h3>Objectif</h3>
      <p style={{ whiteSpace: 'pre-wrap' }}>{job.prompt}</p>
      <h3>Déroulé</h3>
      {!run ? <p className="empty">Aucune exécution trouvée.</p>
        : messages === null ? <p className="empty">Chargement…</p>
        : shown.length === 0 ? <p className="empty">En attente de la première réponse…</p>
        : <ul className="memory-list">{shown.map((m) => <li key={m.id}><div><small>{m.role === 'user' ? 'Consigne' : 'Marion'}</small><p style={{ whiteSpace: 'pre-wrap' }}>{messageText(m)}</p></div></li>)}</ul>}
    </Dialog>
  );
}

// Objectifs autonomes en cours d'exécution. Rafraîchi toutes les 5 s tant que le composant est affiché.
export function RunningObjectives({ refreshKey, onOpenRun }: { refreshKey: number; onOpenRun(id: string): void }) {
  const [active, setActive] = useState<Active[] | null>(null);
  const [detail, setDetail] = useState<Active | null>(null);
  // The list refreshes on its own every 5 s, so the cancelled objective leaves it shortly after.
  const cancel = (job: Job) => void api.cancelJob(job.id).catch(() => {});

  useEffect(() => {
    let alive = true;
    const load = () => api.listJobs().then(async (jobs) => {
      const running = jobs.filter((j) => j.running);
      // Runs are newest first: the first one is the execution in progress.
      const runs = await Promise.all(running.map((j) => api.listJobRuns(j.id).then((items) => items[0] ?? null).catch(() => null)));
      if (alive) setActive(running.map((job, i) => ({ job, run: runs[i] })));
    }).catch(() => {});
    void load();
    const timer = window.setInterval(load, 5000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [refreshKey]);

  return (
    <section className="running-objectives" aria-label="Objectifs autonomes en cours">
      <h2>Objectifs en cours</h2>
      {active === null ? null : active.length === 0 ? <p className="empty">Aucun objectif autonome en cours.</p> : (
        <ul className="memory-list">
          {active.map((a) => (
            <li key={a.job.id}>
              <div>
                <strong>{a.job.name}</strong> <small><span className="spinner" role="img" aria-label="En cours" /> En cours…</small>
              </div>
              <button type="button" onClick={() => setDetail(a)}>Détails</button>
              <button type="button" className="danger-btn" onClick={() => cancel(a.job)}>Annuler</button>
            </li>
          ))}
        </ul>
      )}
      {detail && <ObjectiveDetail active={detail} onClose={() => setDetail(null)} onOpenRun={onOpenRun} onCancel={(job) => { cancel(job); setDetail(null); }} />}
    </section>
  );
}
