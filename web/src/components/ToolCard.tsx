import { useState } from 'react';
import type { ToolRun } from '../chatState.ts';

const STATUS = { running: 'en cours…', done: 'terminé', error: 'erreur' } as const;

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
  return (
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
  );
}
