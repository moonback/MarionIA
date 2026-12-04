import type { ToolRun } from '../chatState.ts';

const STATUS = { running: 'en cours…', done: 'terminé', error: 'erreur' } as const;

export function ToolCard({ run }: { run: ToolRun }) {
  return (
    <details className={'tool ' + run.status}>
      <summary><span className="tool-dot" aria-hidden /> <code>{run.name}</code> <span className="tool-status">{run.status === 'error' && run.result === 'interrompu' ? 'interrompu' : STATUS[run.status]}</span></summary>
      <div className="tool-body">
        <div className="tool-label">Arguments</div>
        <pre>{JSON.stringify(run.args, null, 2)}</pre>
        {run.result !== undefined && (<><div className="tool-label">Résultat</div><pre>{run.result}</pre></>)}
      </div>
    </details>
  );
}
