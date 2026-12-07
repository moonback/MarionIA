import { useCallback, useEffect, useState } from 'react';
import type { Conversation, Job, Schedule } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import { DAYS, scheduleLabel } from '../scheduleLabel.ts';
import { Dialog } from '../components/Dialog.tsx';
import { RunningObjectives } from '../components/RunningObjectives.tsx';

function relative(iso: string | null): string {
  if (!iso) return '—';
  const diff = new Date(iso).getTime() - Date.now();
  const m = Math.round(Math.abs(diff) / 60_000);
  const span = m < 1 ? "à l'instant" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
  if (m < 1) return span;
  return diff > 0 ? `dans ${span}` : `il y a ${span}`;
}

const STATUS: Record<string, string> = { ok: 'Réussi', error: 'Erreur', skipped: 'Ignoré', cancelled: 'Annulé' };

// Ready-made routines: they only fill the form, to adjust before creating. Scheduled runs can read but not write.
export const ROUTINES: { name: string; prompt: string; schedule: Schedule }[] = [
  { name: 'Briefing du matin', schedule: { type: 'daily', time: '08:00' },
    prompt: "Prépare mon briefing du matin en quelques lignes : mes tâches non faites (task_list), en commençant par celles en retard ou dues aujourd'hui, "
      + "puis mes tâches planifiées (list_jobs) qui tournent aujourd'hui. Termine par la priorité n°1 de la journée." },
  { name: 'Revue de la semaine', schedule: { type: 'weekly', day: 0, time: '18:00' },
    prompt: "Fais ma revue de la semaine : les tâches faites et celles qui restent (task_list avec includeDone), celles en retard, "
      + "puis propose 3 priorités pour la semaine prochaine. Reste bref et encourageant." },
  { name: 'Rappel de tâches', schedule: { type: 'daily', time: '18:00' },
    prompt: "Regarde mes tâches non faites (task_list). Rappelle-moi en une liste courte celles en retard ou dues d'ici demain soir. "
      + "S'il n'y en a aucune, réponds seulement « Rien d'urgent »." },
];

export function JobsPage({ refreshKey, onOpenRun, onHistoryCleared }: { refreshKey: number; onOpenRun(id: string): void; onHistoryCleared(): void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [runs, setRuns] = useState<{ job: Job; items: Conversation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [type, setType] = useState<Schedule['type']>('daily');
  const [at, setAt] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [time, setTime] = useState('09:00');
  const [day, setDay] = useState(1);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Job | null>(null);
  const [clearHistoryOpen, setClearHistoryOpen] = useState(false);

  const load = useCallback(() => api.listJobs().then(setJobs).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { load(); }, [load, refreshKey]);
  const act = (p: Promise<unknown>) => p.then(load).catch((e: Error) => setError(e.message));

  const schedule: Schedule = type === 'once' ? { type, at } : type === 'interval' ? { type, minutes } : type === 'weekly' ? { type, day, time } : { type, time };
  const pickRoutine = (r: (typeof ROUTINES)[number]) => {
    setName(r.name); setPrompt(r.prompt); setType(r.schedule.type);
    if (r.schedule.type === 'daily' || r.schedule.type === 'weekly') setTime(r.schedule.time);
    if (r.schedule.type === 'weekly') setDay(r.schedule.day);
    setModalOpen(true);
  };
  const reset = () => { setName(''); setPrompt(''); setType('daily'); setAt(''); setMinutes(60); setTime('09:00'); setDay(1); setModalOpen(false); };
  const add = () => act(api.createJob({ name: name.trim(), prompt: prompt.trim(), schedule }).then(() => reset()));
  const showRuns = (job: Job) => api.listJobRuns(job.id).then((items) => setRuns({ job, items })).catch((e: Error) => setError(e.message));

  return (
    <div className="tasks-page jobs-page">
      {error && <div className="banner" role="alert">{error}<button className="icon-btn" aria-label="Fermer" onClick={() => setError(null)}>×</button></div>}
      <RunningObjectives refreshKey={refreshKey} onOpenRun={onOpenRun} />
      <div className="routines" role="group" aria-label="Routines prêtes à l'emploi">
        <span className="hint">Routines :</span>
        {ROUTINES.map((r) => <button key={r.name} type="button" className="copy-btn" onClick={() => pickRoutine(r)} title={`${r.name} : ${scheduleLabel(r.schedule).toLowerCase()}`}>{r.name}</button>)}
      </div>
      <div className="prompt-toolbar"><span>{jobs.length} tâche{jobs.length > 1 ? "s" : ""} planifiée{jobs.length > 1 ? "s" : ""}</span><div className="toolbar-actions"><button type="button" className="danger-btn" onClick={() => setClearHistoryOpen(true)}>Effacer l’historique</button><button type="button" className="primary" onClick={() => { reset(); setModalOpen(true); }}>Nouvelle tâche planifiée</button></div></div>
      <Dialog open={modalOpen} title="Créer une tâche planifiée" description="Choisis une routine ou décris ce que Marion doit exécuter automatiquement." onClose={reset} actions={<><button type="button" className="secondary" onClick={reset}>Annuler</button><button type="button" className="primary" disabled={!name.trim() || !prompt.trim() || (type === "once" && !at) || ((type === "daily" || type === "weekly") && !time)} onClick={add}>Créer la tâche</button></>}>
      <form className="jobs-create-modal" aria-label="Créer une tâche planifiée" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom" aria-label="Nom du job" />
        <textarea rows={4} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ce que Marion doit faire…" aria-label="Instruction" />
        <select value={type} onChange={(e) => setType(e.target.value as Schedule['type'])} aria-label="Type de planning">
          <option value="once">Une fois</option><option value="interval">Intervalle</option><option value="daily">Chaque jour</option><option value="weekly">Chaque semaine</option>
        </select>
        {type === 'once' && <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date et heure" />}
        {type === 'interval' && <input type="number" min={5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Minutes" />}
        {type === 'weekly' && <select value={day} onChange={(e) => setDay(Number(e.target.value))} aria-label="Jour">{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>}
        {(type === 'daily' || type === 'weekly') && <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Heure" />}
        <button type="submit" disabled={!name.trim() || !prompt.trim() || (type === 'once' && !at) || ((type === 'daily' || type === 'weekly') && !time)}>Créer</button>
      </form>
      </Dialog>
      <Dialog open={clearHistoryOpen} title="Effacer l’historique des exécutions" description="Toutes les anciennes exécutions seront supprimées. Les tâches planifiées seront conservées et les exécutions en cours ne seront pas touchées." onClose={() => setClearHistoryOpen(false)} actions={<><button type="button" className="secondary" onClick={() => setClearHistoryOpen(false)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { void api.clearJobRuns().then(() => { setRuns(null); setClearHistoryOpen(false); onHistoryCleared(); }).catch((e: Error) => setError(e.message)); }}>Effacer l’historique</button></>}><p>Confirmer la suppression définitive de l’historique de toutes les tâches ?</p></Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer la tâche planifiée" description="Les prochaines exécutions ne seront plus lancées." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) act(api.deleteJob(deleteTarget.id)); setDeleteTarget(null); }}>Supprimer</button></>}><p>Supprimer « {deleteTarget?.name} » ?</p></Dialog>
      {jobs.length === 0 && <p className="empty">Aucune tâche planifiée.</p>}
      <ul className="memory-list jobs-list">
        {jobs.map((j) => (
          <li key={j.id}>
            <div>
              <strong>{j.name}</strong>{' '}
              <small>{j.schedule ? scheduleLabel(j.schedule) : 'Planning invalide'}</small><br />
              <small>Prochaine : {relative(j.nextRunAt)} · Dernier : {j.running ? 'En cours…' : j.lastStatus ? `${STATUS[j.lastStatus] ?? j.lastStatus} (${relative(j.lastRunAt)})` : '—'}</small>
            </div>
            <label><input type="checkbox" checked={j.enabled} disabled={!j.schedule} onChange={(e) => act(api.setJobEnabled(j.id, e.target.checked))} /> Actif</label>
            <button disabled={j.running} onClick={() => act(api.runJob(j.id))}>Lancer maintenant</button>
            <button onClick={() => showRuns(j)}>Historique</button>
            <button type="button" className="icon-btn" aria-label={"Supprimer " + j.name} onClick={() => setDeleteTarget(j)}>×</button>
          </li>
        ))}
      </ul>
      <Dialog open={!!runs} title={runs ? `Historique : ${runs.job.name}` : "Historique des exécutions"} description="Consulte les exécutions précédentes et ouvre une conversation pour voir son résultat." onClose={() => setRuns(null)}>
        {!runs ? <p className="empty">Chargement…</p> : runs.items.length === 0 ? <p className="empty">Aucune exécution pour cette tâche.</p> : (
          <ul className="memory-list jobs-history-list">
            {runs.items.map((c) => <li key={c.id}><button type="button" onClick={() => { setRuns(null); onOpenRun(c.id); }}><span>{c.title ?? 'Exécution'}</span><small>{new Date(c.updatedAt).toLocaleString('fr-FR')}</small><span aria-hidden>→</span></button></li>)}
          </ul>
        )}
      </Dialog>
    </div>
  );
}
