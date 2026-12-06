import { useEffect, useState } from 'react';
import * as api from '../api.ts';
import type { ActivityRow } from '../../../server/src/activity.ts';

const PAGE = 200;
const POLL_MS = 2000;

const SOURCES: [string, string][] = [['', 'Toutes les sources'], ['web', 'Chat'], ['voix', 'Voix'], ['telegram', 'Telegram'], ['tâche planifiée', 'Tâches planifiées'], ['système', 'Système']];
const KINDS: [string, string][] = [['', 'Tout'], ['tool', 'Outils'], ['model', 'Appels de modèle']];
const STATUS: Record<string, string> = { ok: 'OK', error: 'Erreur', refused: 'Refusé' };
const KIND: Record<string, string> = { tool: 'Outil', model: 'Modèle' };

const clock = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** Journal complet de Marion : chaque appel de modèle et chaque outil, avec ses arguments et son résultat. */
export function ActivityLog({ onOpenConversation }: { onOpenConversation?(id: string): void }) {
  const [rows, setRows] = useState<ActivityRow[]>([]);
  const [source, setSource] = useState('');
  const [kind, setKind] = useState('');
  const [live, setLive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const [exhausted, setExhausted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  // Changer de filtre repart de zéro.
  useEffect(() => { setRows([]); setExhausted(false); }, [source, kind]);

  // Entrées récentes : fusionnées sans doublon, pour garder les pages plus anciennes déjà chargées.
  useEffect(() => {
    let alive = true;
    const load = () => api.listActivity({ limit: PAGE, source: source || undefined, kind: kind || undefined })
      .then((fresh) => {
        if (!alive) return;
        setError(null);
        setRows((cur) => {
          const known = new Set(cur.map((r) => r.id));
          return [...fresh.filter((r) => !known.has(r.id)), ...cur];
        });
      })
      .catch((e: Error) => { if (alive) setError(e.message); });
    void load();
    if (!live) return () => { alive = false; };
    const timer = window.setInterval(load, POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [source, kind, live]);

  const loadMore = () => {
    const oldest = rows.at(-1)?.id;
    if (oldest === undefined) return;
    setLoadingMore(true);
    api.listActivity({ limit: PAGE, before: oldest, source: source || undefined, kind: kind || undefined })
      .then((older) => {
        setError(null);
        setExhausted(older.length < PAGE);
        setRows((cur) => {
          const known = new Set(cur.map((r) => r.id));
          return [...cur, ...older.filter((r) => !known.has(r.id))];
        });
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoadingMore(false));
  };

  const toggle = (id: number) => setOpen((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <section className="activity-log" aria-labelledby="activity-title">
      <header className="activity-head workspace-activity-head">
        <div>
          <span className="workspace-eyebrow">ESPACE DE TRAVAIL · OBSERVABILITÉ</span>
          <h2 id="activity-title">Activité</h2>
          <p className="muted">Suivez en direct les appels de modèles et les exécutions d’outils, avec leurs entrées, sorties et statuts.</p>
        </div>
        <div className="activity-tools">
          <label className="activity-filter"><span className="sr-only">Source</span>
            <select value={source} onChange={(e) => setSource(e.target.value)}>
              {SOURCES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
          <label className="activity-filter"><span className="sr-only">Type</span>
            <select value={kind} onChange={(e) => setKind(e.target.value)}>
              {KINDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
          </label>
          <button type="button" className="secondary" aria-pressed={live} onClick={() => setLive((v) => !v)}>{live ? 'En direct · Pause' : 'En pause · Reprendre'}</button>
        </div>
      </header>

      {error && <p className="notice" role="alert">{error}</p>}
      {rows.length === 0 && !error && <p className="empty">Aucune action pour l’instant.</p>}

      <ol className="activity-list">
        {rows.map((r) => {
          const expanded = open.has(r.id);
          return (
            <li key={r.id} className={`activity-row ${r.status}`}>
              <button type="button" className="activity-summary" aria-expanded={expanded} onClick={() => toggle(r.id)}>
                <time dateTime={r.createdAt}>{clock(r.createdAt)}</time>
                <span className="activity-src">{r.source}</span>
                <span className="activity-kind">{KIND[r.kind] ?? r.kind}</span>
                <strong className="activity-name">{r.name ?? '—'}</strong>
                <span className={`activity-status ${r.status}`}>{STATUS[r.status] ?? r.status}</span>
                {r.durationMs !== null && <span className="activity-dur">{r.durationMs} ms</span>}
              </button>
              {expanded && (
                <div className="activity-detail">
                  {r.conversationId && (
                    <p className="muted">Conversation : {onOpenConversation
                      ? <button type="button" className="link" onClick={() => onOpenConversation(r.conversationId!)}>{r.conversationTitle ?? 'Sans titre'}</button>
                      : (r.conversationTitle ?? 'Sans titre')}</p>
                  )}
                  {r.input !== null && <><h4>Entrée</h4><pre>{r.input}</pre></>}
                  {r.output !== null && <><h4>Sortie</h4><pre>{r.output}</pre></>}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      {rows.length > 0 && !exhausted && (
        <button type="button" className="secondary activity-more" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Chargement…' : 'Charger les actions plus anciennes'}
        </button>
      )}
    </section>
  );
}
