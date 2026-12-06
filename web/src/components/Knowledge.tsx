import { useEffect, useState } from 'react';
import type { KnowledgeStatus } from '../../../server/src/knowledge.ts';
import * as api from '../api.ts';

const date = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

export type KnowledgeViewProps = { status: KnowledgeStatus | null; busy: boolean; dirty: boolean; error: string | null; notes: string[]; onReindex(): void };

export function KnowledgeView({ status, busy, dirty, error, notes, onReindex }: KnowledgeViewProps) {
  return (
    <div className="setting-row knowledge" aria-busy={busy}>
      <span className="setting-text">
        <span className="setting-title">Index</span>
        <small role="status">
          {!status ? 'Chargement…'
            : !status.dir ? 'Aucun dossier choisi : la base de connaissances est désactivée.'
            : status.indexedAt ? `${plural(status.files, 'fichier')} · ${plural(status.chunks, 'passage')} (${status.embedded} avec embeddings) · indexé le ${date(status.indexedAt)}`
            : 'Pas encore indexé.'}
          {dirty && ' Enregistre d’abord tes modifications.'}
        </small>
      </span>
      <span className="setting-control">
        <button type="button" className="secondary" disabled={busy || dirty || !status?.dir} onClick={onReindex}>
          {busy ? 'Indexation…' : 'Indexer maintenant'}
        </button>
        {error && <span className="field-error" role="alert">{error}</span>}
        {notes.length > 0 && <ul className="field-error">{notes.slice(0, 10).map((n) => <li key={n}>{n}</li>)}</ul>}
      </span>
    </div>
  );
}

/** Index state and the button that (re)indexes now. version changes after each save, to reload the state. */
export function Knowledge({ dirty, version }: { dirty: boolean; version: number }) {
  const [status, setStatus] = useState<KnowledgeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  useEffect(() => { api.getKnowledge().then(setStatus).catch((e: Error) => setError(e.message)); }, [version]);

  const reindex = () => {
    setBusy(true); setError(null); setNotes([]);
    api.reindexKnowledge().then((r) => { setStatus(r.status); setNotes(r.errors); })
      .catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return <KnowledgeView status={status} busy={busy} dirty={dirty} error={error} notes={notes} onReindex={reindex} />;
}
