import { useCallback, useEffect, useState } from 'react';
import type { Dashboard } from '../../../server/src/routes/dashboard.ts';
import type { Job } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import type { Page } from '../components/Sidebar.tsx';
import { RunningObjectives } from '../components/RunningObjectives.tsx';

const usd = (n: number) => `$${n.toFixed(n >= 1 ? 2 : 4)}`;
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const STATUS: Record<string, string> = { ok: 'Réussi', error: 'Erreur', skipped: 'Ignoré', cancelled: 'Annulé' };

type Props = { refreshKey: number; onOpenPage(p: Page): void; onOpenRun(id: string): void };

/** Start page: what is due today, the objectives running now, the next scheduled runs, today's spending and a few hints. */
export function HomePage({ refreshKey, onOpenPage, onOpenRun }: Props) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.getDashboard().then((d) => { setData(d); setError(null); }).catch((e: Error) => setError(e.message)), []);
  const [jobs, setJobs] = useState<Job[]>([]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => { api.listJobs().then(setJobs).catch(() => {}); }, [refreshKey]);

  if (error) return <div className="banner" role="alert">{error}</div>;
  if (!data) return <p className="empty" role="status">Chargement du tableau de bord…</p>;

  const { spend } = data;
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const over = spend.cap > 0 ? spend.today >= spend.cap : spend.today > 0;
  const pct = spend.cap > 0 ? Math.min(100, (spend.today / spend.cap) * 100) : 100;
  const running = jobs.filter((j) => j.running).length;
  // Finished objectives only (scheduled jobs included), most recent first.
  const recent = jobs.filter((j) => !j.running && j.lastRunAt).sort((a, b) => Date.parse(b.lastRunAt!) - Date.parse(a.lastRunAt!)).slice(0, 5);
  const next = data.upcoming[0];

  return (
    <div className="home-page">
      {data.suggestions.length > 0 && (
        <section className="home-suggestions" aria-label="Suggestions">
          <ul>{data.suggestions.map((s) => <li key={s}>{s}</li>)}</ul>
        </section>
      )}
      <div className="home-kpis" role="list" aria-label="Résumé">
        <div className="home-kpi" role="listitem"><span>Objectifs en cours</span><strong>{running}</strong></div>
        <div className="home-kpi" role="listitem"><span>Tâches du jour</span><strong>{data.tasks.items.length}</strong>{data.tasks.overdue > 0 && <small className="overdue">{data.tasks.overdue} en retard</small>}</div>
        <div className="home-kpi" role="listitem"><span>Prochaine exécution</span><strong className="home-kpi-text">{next ? next.name : 'Aucune'}</strong>{next && <small>{when(next.nextRunAt)}</small>}</div>
        <div className="home-kpi" role="listitem"><span>Dépense du jour</span><strong>{usd(spend.today)}</strong><small>{spend.cap > 0 ? `plafond ${usd(spend.cap)}` : 'sans plafond'}</small></div>
      </div>
      <div className="home-grid">
        <div className="home-card">
          <RunningObjectives refreshKey={refreshKey} onOpenRun={onOpenRun} />
        </div>

        <section className="home-card" aria-labelledby="home-recent">
          <header><h2 id="home-recent">Derniers objectifs</h2><button type="button" className="secondary" onClick={() => onOpenPage('jobs')}>Tout voir</button></header>
          {recent.length === 0
            ? <p className="empty">Aucun objectif terminé pour l’instant.</p>
            : <ul className="home-list">
                {recent.map((j) => (
                  <li key={j.id}>
                    <span>{j.name}</span>
                    <small>{STATUS[j.lastStatus ?? ''] ?? j.lastStatus ?? '—'} · <time dateTime={j.lastRunAt!}>{when(j.lastRunAt!)}</time></small>
                    {j.lastConversationId && <button type="button" className="secondary" onClick={() => onOpenRun(j.lastConversationId!)}>Ouvrir</button>}
                  </li>
                ))}
              </ul>}
        </section>

        <section className="home-card" aria-labelledby="home-tasks">
          <header><h2 id="home-tasks">Tâches du jour</h2><button type="button" className="secondary" onClick={() => onOpenPage('tasks')}>Toutes les tâches</button></header>
          {data.tasks.items.length === 0
            ? <p className="empty">Rien à faire aujourd’hui.</p>
            : <ul className="home-list">
                {data.tasks.items.map((t) => {
                  const late = Date.parse(t.dueAt!) < startOfToday.getTime();
                  return (
                    <li key={t.id}>
                      <label><input type="checkbox" checked={false} aria-label={`Marquer « ${t.title} » comme faite`}
                        onChange={() => api.setTaskDone(t.id, true).then(load).catch((e: Error) => setError(e.message))} />
                        <span>{t.title}</span></label>
                      <small className={late ? 'overdue' : undefined}>{late ? 'en retard · ' : ''}{when(t.dueAt!)}</small>
                    </li>
                  );
                })}
              </ul>}
        </section>

        <section className="home-card" aria-labelledby="home-runs">
          <header><h2 id="home-runs">Prochaines exécutions</h2><button type="button" className="secondary" onClick={() => onOpenPage('jobs')}>Planifiées</button></header>
          {data.upcoming.length === 0
            ? <p className="empty">Aucune exécution planifiée.</p>
            : <ul className="home-list">
                {data.upcoming.map((j) => <li key={j.id}><span>{j.name}</span><small><time dateTime={j.nextRunAt}>{when(j.nextRunAt)}</time></small></li>)}
              </ul>}
        </section>

        <section className="home-card" aria-labelledby="home-spend">
          <header><h2 id="home-spend">Dépense du jour</h2><button type="button" className="secondary" onClick={() => onOpenPage('usage')}>Consommation</button></header>
          <strong className="home-figure">{usd(spend.today)}</strong>
          <div className={'gauge' + (over ? ' over' : '')} role="meter" aria-valuemin={0} aria-valuemax={Math.max(spend.cap, spend.today, 0.01)} aria-valuenow={spend.today}
            aria-label={`Dépense du jour : ${usd(spend.today)}${spend.cap > 0 ? ` sur un plafond de ${usd(spend.cap)}` : ''}`}>
            <div className="gauge-fill" style={{ width: `${pct}%` }} />
          </div>
          <small>{spend.cap > 0 ? `sur un plafond de ${usd(spend.cap)} par jour` : 'Aucun plafond journalier'}</small>
        </section>
      </div>
    </div>
  );
}
