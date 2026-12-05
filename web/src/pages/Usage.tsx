import { useEffect, useState } from 'react';
import * as api from '../api.ts';

const usd = (n: number) => `$${n.toFixed(n >= 1 ? 2 : 4)}`;
const W = 600, H = 150, PAD = 4;

export function UsagePage() {
  const [u, setU] = useState<api.UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.getUsage(30).then(setU).catch((e: Error) => setError(e.message)); }, []);
  if (error) return <div className="banner" role="alert">{error}</div>;
  if (!u) return <p className="empty" role="status">Chargement de la consommation…</p>;

  const over = u.cap > 0 ? u.today >= u.cap : u.today > 0;
  const pct = u.cap > 0 ? Math.min(100, (u.today / u.cap) * 100) : 100;
  const max = Math.max(...u.byDay.map((d) => d.cost), 1e-9);
  const slot = (W - 2 * PAD) / u.byDay.length;

  return (
    <div className="memory-page usage-page">
      <section>
        <h3>Aujourd'hui</h3>
        <div className={'gauge' + (over ? ' over' : '')} role="meter" aria-valuemin={0} aria-valuemax={u.cap} aria-valuenow={u.today}
          aria-label={`Dépense du jour : ${usd(u.today)} sur un plafond de ${usd(u.cap)}`}>
          <div className="gauge-fill" style={{ width: `${pct}%` }} />
        </div>
        <p className="gauge-text">{over ? '⚠ Plafond atteint : ' : ''}{usd(u.today)} / {usd(u.cap)} <small>· total sur 30 jours : {usd(u.total)}</small></p>
      </section>
      <section>
        <h3>Coût par jour (30 jours)</h3>
        <svg className="bars" viewBox={`0 0 ${W} ${H + 18}`} role="img" aria-label={`Coût par jour sur 30 jours, maximum ${usd(max)}. Détail dans le tableau ci-dessous.`}>
          {u.byDay.map((d, i) => {
            const h = (d.cost / max) * (H - 8);
            const x = PAD + i * slot;
            return (
              <g key={d.day}>
                <title>{`${d.day} : ${usd(d.cost)}`}</title>
                <rect x={x} y={0} width={slot} height={H} fill="transparent" />
                {d.cost > 0 && <rect x={x + 1} y={H - h} width={Math.max(slot - 2, 1)} height={h} rx={2} className="bar" />}
              </g>
            );
          })}
          <line x1={0} x2={W} y1={H} y2={H} className="axis" />
          <text x={PAD} y={H + 14} className="axis-label">{u.byDay[0].day}</text>
          <text x={W - PAD} y={H + 14} textAnchor="end" className="axis-label">{u.byDay[u.byDay.length - 1].day}</text>
        </svg>
        <details>
          <summary>Voir le tableau par jour</summary>
          <table className="usage-table"><caption className="sr-only">Coût par jour sur les 30 derniers jours</caption><thead><tr><th scope="col">Jour</th><th scope="col">Coût</th></tr></thead>
            <tbody>{u.byDay.map((d) => <tr key={d.day}><td>{d.day}</td><td>{usd(d.cost)}</td></tr>)}</tbody></table>
        </details>
      </section>
      <section>
        <h3>Par modèle</h3>
        {u.byModel.length === 0 ? <p className="empty">Aucune consommation.</p> : (
          <table className="usage-table"><caption className="sr-only">Consommation par modèle</caption><thead><tr><th scope="col">Modèle</th><th scope="col">Appels</th><th scope="col">Coût</th></tr></thead>
            <tbody>{u.byModel.map((m) => <tr key={m.model}><td>{m.model}</td><td>{m.calls}</td><td>{usd(m.cost)}</td></tr>)}</tbody></table>
        )}
      </section>
    </div>
  );
}
