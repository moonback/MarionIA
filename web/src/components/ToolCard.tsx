import { useState } from 'react';
import type { ToolRun } from '../chatState.ts';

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

export function ToolCard({ run, onDecide }: { run: ToolRun; onDecide?(approved: boolean): Promise<unknown> }) {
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
  const doc = createdDocument(run);
  const prompt = String((run.args as { prompt?: unknown } | null)?.prompt ?? 'Image générée');
  return (
    <>
      <details className={'tool ' + (refused ? 'error' : run.status) + (waiting ? ' awaiting' : '')} open={waiting || undefined}>
        <summary><span className="tool-dot" aria-hidden /> <code>{run.name}</code> <span className="tool-status">{status}</span></summary>
        <div className="tool-body">
          <div className="tool-label">Arguments</div>
          <pre>{JSON.stringify(run.args, null, 2)}</pre>
          {run.result !== undefined && (<><div className="tool-label">Résultat</div><pre>{run.result}</pre></>)}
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
