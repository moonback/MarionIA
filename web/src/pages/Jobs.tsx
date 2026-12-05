import { useCallback, useEffect, useState } from 'react';
import type { Conversation, Job, Schedule } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import { scheduleLabel } from '../scheduleLabel.ts';

function relative(iso: string | null): string {
  if (!iso) return '—';
  const diff = new Date(iso).getTime() - Date.now();
  const m = Math.round(Math.abs(diff) / 60_000);
  const span = m < 1 ? "à l'instant" : m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} j`;
  if (m < 1) return span;
  return diff > 0 ? `dans ${span}` : `il y a ${span}`;
}

const STATUS: Record<string, string> = { ok: 'Réussi', error: 'Erreur', skipped: 'Ignoré' };

export function JobsPage({ refreshKey, onOpenRun }: { refreshKey: number; onOpenRun(id: string): void }) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [runs, setRuns] = useState<{ job: Job; items: Conversation[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [type, setType] = useState<Schedule['type']>('daily');
  const [at, setAt] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [time, setTime] = useState('09:00');

  const load = useCallback(() => api.listJobs().then(setJobs).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { load(); }, [load, refreshKey]);
  const act = (p: Promise<unknown>) => p.then(load).catch((e: Error) => setError(e.message));

  const schedule: Schedule = type === 'once' ? { type, at } : type === 'interval' ? { type, minutes } : { type, time };
  const add = () => act(api.createJob({ name: name.trim(), prompt: prompt.trim(), schedule }).then(() => { setName(''); setPrompt(''); }));
  const showRuns = (job: Job) => api.listJobRuns(job.id).then((items) => setRuns({ job, items })).catch((e: Error) => setError(e.message));

  return (
    <div className="tasks-page">
      {error && <div className="banner" role="alert">{error}<button className="icon-btn" aria-label="Fermer" onClick={() => setError(null)}>×</button></div>}
      <form className="memory-add" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom" aria-label="Nom du job" />
        <input value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ce que Marion doit faire…" aria-label="Instruction" />
        <select value={type} onChange={(e) => setType(e.target.value as Schedule['type'])} aria-label="Type de planning">
          <option value="once">Une fois</option><option value="interval">Intervalle</option><option value="daily">Chaque jour</option>
        </select>
        {type === 'once' && <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} aria-label="Date et heure" />}
        {type === 'interval' && <input type="number" min={5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="Minutes" />}
        {type === 'daily' && <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Heure" />}
        <button type="submit" disabled={!name.trim() || !prompt.trim() || (type === 'once' && !at) || (type === 'daily' && !time)}>Créer</button>
      </form>
      {jobs.length === 0 && <p className="empty">Aucune tâche planifiée.</p>}
      <ul className="memory-list">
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
            <button className="icon-btn" aria-label="Supprimer le job" onClick={() => { if (confirm(`Supprimer « ${j.name} » ?`)) act(api.deleteJob(j.id)); }}>×</button>
          </li>
        ))}
      </ul>
      {runs && (
        <section>
          <h3>Historique : {runs.job.name} <button className="icon-btn" aria-label="Fermer l'historique" onClick={() => setRuns(null)}>×</button></h3>
          {runs.items.length === 0 && <p className="empty">Aucune exécution.</p>}
          <ul className="memory-list">
            {runs.items.map((c) => <li key={c.id}><button onClick={() => onOpenRun(c.id)}>{c.title ?? 'Exécution'} <small>{new Date(c.updatedAt).toLocaleString('fr-FR')}</small></button></li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
