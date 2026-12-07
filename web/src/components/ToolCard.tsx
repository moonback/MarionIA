import { useState } from 'react';
import type { ToolRun } from '../chatState.ts';
import type { TaskChange } from '../../../server/src/tools/tasks.ts';
import type { JobChange } from '../../../server/src/tools/jobs.ts';
import { scheduleLabel } from '../scheduleLabel.ts';

const STATUS = { running: 'en cours…', done: 'terminé', error: 'erreur' } as const;

/** URL of the image a finished generate_image run saved in the workspace; null for any other run. */
export function generatedImageUrl(run: ToolRun): string | null {
  if (run.name !== 'generate_image' || run.status !== 'done' || !run.result) return null;
  try {
    const p: unknown = JSON.parse(run.result).path;
    return typeof p === 'string' && /^images\/[\w-]+\.(png|jpg|webp|gif)$/.test(p) ? `/api/files/raw?path=${encodeURIComponent(p)}` : null;
  } catch { return null; }
}

/** Workspace path of the document a finished document_create run saved, and its file name; null for any other run. */
export function createdDocument(run: ToolRun): { path: string; name: string } | null {
  if (run.name !== 'document_create' || run.status !== 'done' || !run.result) return null;
  try {
    const p: unknown = JSON.parse(run.result).path;
    return typeof p === 'string' && /^(?!.*\.\.)[^\0]+\.(md|docx|pdf)$/i.test(p) ? { path: p, name: p.split('/').pop()! } : null;
  } catch { return null; }
}

/** The change a finished task_add / task_update / task_complete run made; null for any other run (and older text results). */
export function taskChange(run: ToolRun): TaskChange | null {
  if (!['task_add', 'task_update', 'task_complete'].includes(run.name) || run.status !== 'done' || !run.result) return null;
  try {
    const c = JSON.parse(run.result);
    return ['added', 'updated', 'completed'].includes(c?.action) && typeof c?.task?.title === 'string' ? c : null;
  } catch { return null; }
}

/** A date-only due date ("2026-12-11") is read as that calendar day; a date with a time is shown in local time. */
export function formatDue(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso)
    ? d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
    : d.toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

const TASK_VERB = { added: 'Tâche ajoutée', updated: 'Tâche modifiée', completed: 'Tâche terminée' } as const;

/** One readable line in the conversation for a task Marion added, changed or completed. */
export function TaskLine({ change }: { change: TaskChange }) {
  const { action, task } = change;
  return (
    <div className={'plan-line task-line ' + action}>
      <span><strong>{TASK_VERB[action]}</strong> : <span className="task-line-title">{task.title}</span>{task.dueAt && ` · échéance ${formatDue(task.dueAt)}`}</span>
    </div>
  );
}

/** The change a finished schedule_job / cancel_job run made; null for any other run (and older text results). */
export function jobChange(run: ToolRun): JobChange | null {
  if (!['schedule_job', 'update_job', 'cancel_job'].includes(run.name) || run.status !== 'done' || !run.result) return null;
  try {
    const c = JSON.parse(run.result);
    return ['scheduled', 'updated', 'cancelled'].includes(c?.action) && typeof c?.job?.name === 'string' ? c : null;
  } catch { return null; }
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** One readable line in the conversation for a scheduled run Marion created or cancelled. */
export function JobLine({ change }: { change: JobChange }) {
  const { action, job } = change;
  const when = job.schedule ? lowerFirst(scheduleLabel(job.schedule)) : null;
  const live = action !== 'cancelled';
  return (
    <div className={'plan-line task-line ' + (action === 'cancelled' ? 'cancelled' : 'added')}>
      <span>
        <strong>{{ scheduled: 'Tâche planifiée', updated: 'Tâche planifiée modifiée', cancelled: 'Tâche planifiée annulée' }[action]}</strong> : <span className="task-line-title">{job.name}</span>
        {live && when && ` · ${when}`}
        {live && !job.enabled && ' · en pause'}
        {live && job.enabled && job.nextRunAt && ` · prochaine exécution ${formatDue(job.nextRunAt)}`}
      </span>
    </div>
  );
}

export function openedBrowserTab(run: ToolRun): { id: string; url: string; title: string } | null {
  if (run.name !== 'browser_open' || run.status !== 'done' || !run.result) return null;
  try {
    const tab = JSON.parse(run.result)?.tab;
    return typeof tab?.id === 'string' ? { id: tab.id, url: String(tab.url ?? ''), title: String(tab.title ?? '') } : null;
  } catch { return null; }
}

export type WebDetail = {
  queries: { query: string; summary?: string; error?: string }[];
  answer?: string;
  sources: { title: string; url: string; fetched?: boolean; error?: string }[];
};

function sourcesOf(v: unknown): WebDetail['sources'] {
  if (!Array.isArray(v)) return [];
  return v.filter((s) => s && typeof s.url === 'string').map((s) => ({
    title: typeof s.title === 'string' && s.title ? s.title : s.url,
    url: s.url,
    fetched: typeof s.fetched === 'boolean' ? s.fetched : undefined,
    error: typeof s.error === 'string' ? s.error : undefined,
  }));
}

/** What a web_search / web_research run looked for and found; null for any other run. Works on the live args too. */
export function webDetail(run: ToolRun): WebDetail | null {
  if (run.name !== 'web_search' && run.name !== 'web_research') return null;
  const args = (run.args ?? {}) as { query?: unknown; queries?: unknown };
  const asked = Array.isArray(args.queries) ? args.queries.map(String) : typeof args.query === 'string' ? [args.query] : [];
  let result: any = null;
  if (run.status === 'done' && run.result) { try { result = JSON.parse(run.result); } catch { result = null; } }
  if (run.name === 'web_search') {
    return { queries: asked.map((query) => ({ query })), answer: typeof result?.answer === 'string' ? result.answer : undefined, sources: sourcesOf(result?.sources) };
  }
  const done = Array.isArray(result?.queries)
    ? result.queries.map((q: any) => ({ query: String(q?.query ?? ''), summary: typeof q?.searchSummary === 'string' ? q.searchSummary : undefined, error: typeof q?.error === 'string' ? q.error : undefined }))
    : null;
  return { queries: done ?? asked.map((query) => ({ query })), sources: sourcesOf(result?.sources) };
}

function WebDetailView({ web, done }: { web: WebDetail; done: boolean }) {
  return (
    <div className="web-detail">
      <div className="tool-label">Recherches</div>
      <ul className="web-queries">
        {web.queries.map((q, i) => (
          <li key={i}><strong>{q.query}</strong>{q.summary && <p>{q.summary}</p>}{q.error && <p className="field-error">{q.error}</p>}</li>
        ))}
      </ul>
      {web.answer && (<><div className="tool-label">Réponse</div><p className="web-answer">{web.answer}</p></>)}
      {web.sources.length > 0 && (
        <>
          <div className="tool-label">Sources ({web.sources.length})</div>
          <ul className="web-sources">
            {web.sources.map((s) => (
              <li key={s.url}>
                {/^https?:\/\//i.test(s.url) ? <a href={s.url} target="_blank" rel="noreferrer">{s.title}</a> : <span>{s.title}</span>}
                {s.fetched === true && <small>lue</small>}
                {s.error && <small>non lue : {s.error}</small>}
              </li>
            ))}
          </ul>
        </>
      )}
      {!done && web.sources.length === 0 && <p className="empty">Recherche en cours…</p>}
    </div>
  );
}

export function ToolCard({ run, onDecide, onOpenBrowser }:{ run: ToolRun; onDecide?(approved: boolean): Promise<unknown>; onOpenBrowser?(tab: { id: string; url: string; title: string }): void }) {
  const [sent, setSent] = useState(false);
  const [failed, setFailed] = useState('');
  const waiting = run.awaiting && run.status === 'running';
  const decide = (ok: boolean) => {
    setSent(true); setFailed('');
    onDecide?.(ok).catch((e: Error) => { setSent(false); setFailed(e.message); }); // let the user retry
  };
  const refused = !!run.result?.startsWith('Refusé par l'); // also for reloaded runs, which only keep the result text
  const status = waiting ? 'à valider' : refused ? 'refusé' : run.status === 'error' && run.result === 'interrompu' ? 'interrompu' : STATUS[run.status];
  const image = generatedImageUrl(run);
  const openedTab = openedBrowserTab(run);
  const doc = createdDocument(run);
  const web = webDetail(run);
  const prompt = String((run.args as { prompt?: unknown } | null)?.prompt ?? 'Image générée');
  return (
    <>
      <details className={'tool ' + (refused ? 'error' : run.status) + (waiting ? ' awaiting' : '')} open={waiting || !!web || undefined}>
        <summary><span className="tool-dot" aria-hidden /> <code>{run.name}</code>{web && <span className="tool-query">{web.queries.map((q) => q.query).join(' · ')}</span>} <span className="tool-status">{status}</span></summary>
        <div className="tool-body">
          {web ? (
            <>
              <WebDetailView web={web} done={run.status !== 'running'} />
              <details className="tool-raw"><summary>Données brutes</summary>
                <div className="tool-label">Arguments</div>
                <pre>{JSON.stringify(run.args, null, 2)}</pre>
                {run.result !== undefined && (<><div className="tool-label">Résultat</div><pre>{run.result}</pre></>)}
              </details>
            </>
          ) : (
            <>
              <div className="tool-label">Arguments</div>
              <pre>{JSON.stringify(run.args, null, 2)}</pre>
              {run.result !== undefined && (<><div className="tool-label">Résultat</div><pre>{run.result}</pre></>)}
            </>
          )}
          {waiting && onDecide && (
            <div className="approval" role="group" aria-label="Validation de l'action">
              <span>Marion veut exécuter cette action. L'autorisez-vous ?</span>
              <div>
                <button type="button" className="refuse" disabled={sent} onClick={() => decide(false)}>Refuser</button>
                <button type="button" className="approve" disabled={sent} onClick={() => decide(true)}>Approuver</button>
              </div>
              {failed && <span className="field-error" role="alert">{failed}</span>}
            </div>
          )}
        </div>
      </details>
      {openedTab && onOpenBrowser && (
        <div className="browser-open-card">
          <span>{openedTab.title || openedTab.url || 'Page ouverte par Marion'}</span>
          <button type="button" className="secondary" onClick={() => onOpenBrowser(openedTab)}>Ouvrir dans le navigateur</button>
        </div>
      )}
      {image && <img className="generated-image" src={image} alt={prompt} />}
      {doc && (
        <div className="doc-card">
          <span className="doc-icon" aria-hidden>{doc.name.split('.').pop()!.toUpperCase()}</span>
          <span className="doc-name">{doc.name}</span>
          {!/\.docx$/i.test(doc.name) && <a className="secondary" href={`/api/files/raw?path=${encodeURIComponent(doc.path)}`} target="_blank" rel="noreferrer">Ouvrir</a>}
          <a className="primary" href={`/api/files/raw?path=${encodeURIComponent(doc.path)}&download=1`}>Télécharger</a>
        </div>
      )}
    </>
  );
}
