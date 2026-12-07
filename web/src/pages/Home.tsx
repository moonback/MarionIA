import { useCallback, useEffect, useState } from 'react';
import type { Dashboard } from '../../../server/src/routes/dashboard.ts';
import * as api from '../api.ts';
import type { Page } from '../components/Sidebar.tsx';
import { RunningObjectives } from '../components/RunningObjectives.tsx';

const usd = (n: number) => `$${n.toFixed(n >= 1 ? 2 : 4)}`;
const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

type Props = { refreshKey: number; onOpenPage(p: Page): void; onOpenRun(id: string): void };

/** Start page: what is due today, the objectives running now, the next scheduled runs, today's spending and a few hints. */
export function HomePage({ refreshKey, onOpenPage, onOpenRun }: Props) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => api.getDashboard().then((d) => { setData(d); setError(null); }).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  if (error) return <div className="banner" role="alert">{error}</div>;
  if (!data) return <p className="empty" role="status">Chargement du tableau de bord…</p>;

  const { spend } = data;
  const startOfToday = new Date(); startOfToday.setHours(0, 0, 0, 0);
  const over = spend.cap > 0 ? spend.today >= spend.cap : spend.today > 0;
  const pct = spend.cap > 0 ? Math.min(100, (spend.today / spend.cap) * 100) : 100;

  return (
    <div className="home-page">
      {data.suggestions.length > 0 && (
        <section className="home-suggestions" aria-label="Suggestions">
          <ul>{data.suggestions.map((s) => <li key={s}>{s}</li>)}</ul>
        </section>
      )}
      <div className="home-grid">
        <div className="home-card">
          <RunningObjectives refreshKey={refreshKey} onOpenRun={onOpenRun} />
        </div>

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
