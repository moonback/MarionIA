import { useCallback, useEffect, useState } from 'react';
import type { Dashboard } from '../../../server/src/routes/dashboard.ts';
import type { Job } from '../../../server/src/types.ts';
import * as api from '../api.ts';
import type { Page } from '../components/Sidebar.tsx';
import { IconCheckSquare, IconClock, IconNewChat, IconTarget } from '../components/Icons.tsx';
import { RunningObjectives } from '../components/RunningObjectives.tsx';
import { DotField } from '../components/DotField.tsx';

const usd = (n: number) => `$${n.toFixed(n >= 1 ? 2 : 4)}`;
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const STATUS: Record<string, string> = { ok: 'Réussi', error: 'Erreur', skipped: 'Ignoré', cancelled: 'Annulé' };
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type Props = { refreshKey: number; onOpenPage(p: Page): void; onOpenMission(id: string): void; onOpenRun(id: string): void; onNew(): void };

/** Start page: a short summary of the day, the objectives running now, what is due, the next runs and today's spending. */
export function HomePage({ refreshKey, onOpenPage, onOpenMission, onOpenRun, onNew }: Props) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.getDashboard().then((d) => { setData(d); setError(null); }).catch((e: Error) => setError(e.message)), []);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [missions, setMissions] = useState<api.AutonomousObjective[]>([]);
  const loadMissions = useCallback(() => api.listAutonomousObjectives().then(setMissions).catch(() => {}), []);
  useEffect(() => { void load(); }, [load, refreshKey]);
  useEffect(() => { api.listJobs().then(setJobs).catch(() => {}); }, [refreshKey]);
  useEffect(() => { void loadMissions(); }, [loadMissions, refreshKey]);
  const hasActiveMissions = missions.some((m) => ['queued', 'running'].includes(m.status));
  useEffect(() => {
    if (!hasActiveMissions) return;
    const timer = window.setInterval(() => { void loadMissions(); }, 3000);
    return () => window.clearInterval(timer);
  }, [hasActiveMissions, loadMissions]);

  if (error) return <div className="banner" role="alert">{error}</div>;
  if (!data) return <p className="empty" role="status">Chargement du tableau de bord…</p>;

  const { spend } = data;
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const over = spend.cap > 0 ? spend.today >= spend.cap : spend.today > 0;
  const pct = spend.cap > 0 ? Math.min(100, (spend.today / spend.cap) * 100) : 100;
  const running = jobs.filter((j) => j.running).length;
  const activeMissions = missions.filter((m) => ['draft', 'planned', 'queued', 'running', 'paused', 'failed'].includes(m.status));
  const visibleMissions = [...activeMissions, ...missions.filter((m) => ['completed', 'cancelled'].includes(m.status))].slice(0, 5);
  const autonomousRunning = missions.filter((m) => m.status === 'running').length;
  const taskCount = data.tasks.items.length;
  // Finished objectives only (scheduled jobs included), most recent first.
  const recent = jobs.filter((j) => !j.running && j.lastRunAt).sort((a, b) => Date.parse(b.lastRunAt!) - Date.parse(a.lastRunAt!)).slice(0, 5);
  const next = data.upcoming[0];
  const greeting = new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir';
  const todayLabel = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const summary = [
    running ? count(running, 'objectif en cours', 'objectifs en cours') : 'aucun objectif en cours',
    taskCount ? count(taskCount, 'tâche aujourd’hui', 'tâches aujourd’hui') : 'rien à faire aujourd’hui',
    data.tasks.overdue > 0 ? `${data.tasks.overdue} en retard` : null,
  ].filter(Boolean).join(' · ');

  return (
    <div className="home-page">
      <header className="home-hero">
        <DotField />
        <p className="home-date">{todayLabel}</p>
        <h1>{greeting}</h1>
        <p className="home-summary">{summary}.</p>
        <button type="button" className="primary home-cta" onClick={onNew}><IconNewChat size={16} /> Nouvelle conversation</button>
      </header>

      {data.suggestions.length > 0 && (
        <section className="home-suggestions" aria-label="Suggestions">
          <ul>{data.suggestions.map((s) => <li key={s}>{s}</li>)}</ul>
        </section>
      )}

      <div className="home-kpis" role="list" aria-label="Résumé">
        <div className="home-kpi" role="listitem">
          <span className="home-kpi-icon" aria-hidden><IconTarget /></span>
          <div><span>Objectifs en cours</span><strong>{running}</strong></div>
        </div>
        <div className="home-kpi" role="listitem">
          <span className="home-kpi-icon" aria-hidden><IconCheckSquare /></span>
          <div><span>Tâches du jour</span><strong>{taskCount}</strong>{data.tasks.overdue > 0 && <small className="overdue">{data.tasks.overdue} en retard</small>}</div>
        </div>
        <div className="home-kpi" role="listitem">
          <span className="home-kpi-icon" aria-hidden><IconClock /></span>
          <div><span>Prochaine exécution</span><strong className="home-kpi-text">{next ? next.name : 'Aucune'}</strong>{next && <small>{when(next.nextRunAt)}</small>}</div>
        </div>
      </div>

      <div className="home-grid">
        <div className="home-col">
          <section className="home-card" aria-labelledby="home-autonomous">
            <header><h2 id="home-autonomous">Missions autonomes</h2><button type="button" className="secondary" onClick={() => onOpenPage('autonomy')}>Toutes les missions</button></header>
            {visibleMissions.length === 0
              ? <div className="home-missions-empty"><p className="home-empty">Aucune mission autonome pour le moment.</p><button type="button" className="secondary" onClick={() => onOpenPage('autonomy')}>Créer une mission</button></div>
              : <ul className="home-mission-list">
                  {visibleMissions.map((mission) => {
                    const steps = mission.steps ?? [];
                    const done = steps.filter((step) => step.status === 'completed').length;
                    const label: Record<string, string> = { draft: 'Brouillon', planned: 'À approuver', queued: 'En attente', running: 'En cours', paused: 'Suspendue', failed: 'Échec', completed: 'Terminée', cancelled: 'Annulée' };
                    return (
                      <li key={mission.id}>
                        <button type="button" className="home-mission-open" onClick={() => onOpenMission(mission.id)} aria-label={`Ouvrir la mission ${mission.title}`}>
                          <span className="home-mission-main"><strong>{mission.title}</strong><small>{done}/{steps.length} étape{steps.length === 1 ? '' : 's'} validée{steps.length === 1 ? '' : 's'}</small></span>
                          <span className={`home-mission-status status-${mission.status}`}>{label[mission.status] ?? mission.status}</span>
                        </button>
                        {steps.length > 0 && <div className="home-mission-progress" role="progressbar" aria-label={`Progression de ${mission.title}`} aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}><span style={{ width: `${(done / steps.length) * 100}%` }} /></div>}
                      </li>
                    );
                  })}
                </ul>}
            {autonomousRunning > 0 && <p className="home-missions-live">{count(autonomousRunning, 'mission autonome en cours', 'missions autonomes en cours')}</p>}
          </section>
          <div className="home-card">
            <RunningObjectives refreshKey={refreshKey} onOpenRun={onOpenRun} />
          </div>

          <section className="home-card" aria-labelledby="home-recent">
            <header><h2 id="home-recent">Derniers objectifs</h2><button type="button" className="secondary" onClick={() => onOpenPage('jobs')}>Tout voir</button></header>
            {recent.length === 0
              ? <p className="home-empty">Aucun objectif terminé pour l’instant.</p>
              : <ul className="home-list">
                  {recent.map((j) => (
                    <li key={j.id}>
                      <div className="home-row-main">
                        <span>{j.name}</span>
                        <small>{STATUS[j.lastStatus ?? ''] ?? j.lastStatus ?? '—'} · <time dateTime={j.lastRunAt!}>{when(j.lastRunAt!)}</time></small>
                      </div>
                      {j.lastConversationId && <button type="button" className="secondary" onClick={() => onOpenRun(j.lastConversationId!)}>Ouvrir</button>}
                    </li>
                  ))}
                </ul>}
          </section>
        </div>

        <div className="home-col">
          <section className="home-card" aria-labelledby="home-tasks">
            <header><h2 id="home-tasks">Tâches du jour</h2><button type="button" className="secondary" onClick={() => onOpenPage('tasks')}>Toutes les tâches</button></header>
            {taskCount === 0
              ? <p className="home-empty">Rien à faire aujourd’hui.</p>
              : <ul className="home-list">
                  {data.tasks.items.map((t) => {
                    const late = Date.parse(t.dueAt!) < startOfToday.getTime();
                    return (
                      <li key={t.id}>
                        <label className="home-row-main home-task">
                          <input type="checkbox" checked={false} aria-label={`Marquer « ${t.title} » comme faite`}
                            onChange={() => api.setTaskDone(t.id, true).then(load).catch((e: Error) => setError(e.message))} />
                          <span>{t.title}</span>
                        </label>
                        <small className={late ? 'overdue' : undefined}>{late ? 'en retard · ' : ''}{when(t.dueAt!)}</small>
                      </li>
                    );
                  })}
                </ul>}
          </section>

          <section className="home-card" aria-labelledby="home-runs">
            <header><h2 id="home-runs">Prochaines exécutions</h2><button type="button" className="secondary" onClick={() => onOpenPage('jobs')}>Planifiées</button></header>
            {data.upcoming.length === 0
              ? <p className="home-empty">Aucune exécution planifiée.</p>
              : <ul className="home-list">
                  {data.upcoming.map((j) => (
                    <li key={j.id}>
                      <div className="home-row-main"><span>{j.name}</span><small><time dateTime={j.nextRunAt}>{when(j.nextRunAt)}</time></small></div>
                    </li>
                  ))}
                </ul>}
          </section>

          <section className="home-card" aria-labelledby="home-spend">
            <header><h2 id="home-spend">Dépense du jour</h2><button type="button" className="secondary" onClick={() => onOpenPage('usage')}>Consommation</button></header>
            <strong className="home-figure">{usd(spend.today)}</strong>
            <div className={'gauge' + (over ? ' over' : '')} role="meter" aria-valuemin={0} aria-valuemax={Math.max(spend.cap, spend.today, 0.01)} aria-valuenow={spend.today}
              aria-label={`Dépense du jour : ${usd(spend.today)}${spend.cap > 0 ? ` sur un plafond de ${usd(spend.cap)}` : ''}`}>
              <div className="gauge-fill" style={{ width: `${pct}%` }} />
            </div>
            <small className="home-muted">{spend.cap > 0 ? `sur un plafond de ${usd(spend.cap)} par jour` : 'Aucun plafond journalier'}</small>
          </section>
        </div>
      </div>
    </div>
  );
}
