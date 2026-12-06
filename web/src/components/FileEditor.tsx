import { useEffect, useMemo, useState } from 'react';
import type { FileProposal } from '../../../server/src/routes/files.ts';
import * as api from '../api.ts';
import { diffLines, normalizeEol } from '../diff.ts';

type Props = {
  /** Workspace path of the text file. */
  path: string;
  /** Called after the file or its proposals changed on disk. */
  onChanged(): void;
  /** Tells the parent whether there are unsaved edits, so it can ask before closing. */
  onDirtyChange(dirty: boolean): void;
};

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

/** Edits one workspace file. Shows the line diff against the saved version and Marion's pending proposals. */
export function FileEditor({ path, onChanged, onDirtyChange }: Props) {
  const [saved, setSaved] = useState<string | null>(null);
  const [buffer, setBuffer] = useState('');
  const [proposals, setProposals] = useState<FileProposal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reload = () => Promise.all([api.getFileText(path), api.listProposals(path)])
    .then(([text, pending]) => { setSaved(normalizeEol(text)); setBuffer(normalizeEol(text)); setProposals(pending); setError(null); })
    .catch((e: Error) => setError(e.message));
  useEffect(() => { setSaved(null); reload(); }, [path]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = saved !== null && buffer !== saved;
  useEffect(() => { onDirtyChange(dirty); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const diff = useMemo(() => (saved === null ? null : diffLines(saved, buffer)), [saved, buffer]);

  const run = (task: Promise<unknown>) => {
    setBusy(true); setError(null);
    task.catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  const save = () => run(api.saveFile(path, buffer).then(() => { setSaved(buffer); onChanged(); }));
  const apply = (p: FileProposal) => run(api.applyProposal(p.id).then(() => { onChanged(); return reload(); }));
  const reject = (p: FileProposal) => run(api.rejectProposal(p.id).then(() => { onChanged(); return reload(); }));

  return (
    <div className="file-editor">
      {error && <div className="banner" role="alert">{error}</div>}
      {saved === null && !error && <p className="empty" role="status">Chargement du fichier…</p>}

      {proposals.length > 0 && (
        <section className="file-proposals" aria-label="Propositions de Marion">
          <h3>Propositions de Marion ({proposals.length})</h3>
          <ul>
            {proposals.map((p) => (
              <li key={p.id}>
                <div>
                  <strong>{p.reason || 'Modification proposée'}</strong>
                  <small>{when(p.createdAt)}</small>
                </div>
                <span className="backup-actions">
                  <button type="button" className="secondary" disabled={busy || dirty} onClick={() => setBuffer(normalizeEol(p.content))}>Voir la proposition</button>
                  <button type="button" className="primary" disabled={busy || dirty} onClick={() => apply(p)}>Appliquer</button>
                  <button type="button" className="secondary" disabled={busy} onClick={() => reject(p)}>Refuser</button>
                </span>
              </li>
            ))}
          </ul>
          {dirty && <small>Enregistre ou annule tes modifications pour voir ou appliquer une proposition.</small>}
        </section>
      )}

      <label className="dialog-field">Contenu du fichier
        <textarea className="file-editor-text" value={buffer} disabled={saved === null} spellCheck={false}
          onChange={(e) => setBuffer(e.target.value)} />
      </label>

      <section className="file-diff-section" aria-label="Modifications">
        <h3>Modifications par rapport au fichier enregistré</h3>
        {diff === null
          ? <p className="empty">Fichier trop long pour afficher le comparatif ligne à ligne.</p>
          : !dirty
            ? <p className="empty">Aucune modification pour l'instant.</p>
            : <pre className="file-diff">{diff.map((l, i) => (
                <span key={i} className={l.type === 'same' ? undefined : 'diff-' + l.type}>
                  {(l.type === 'add' ? '+ ' : l.type === 'del' ? '- ' : '  ') + l.text}
                </span>
              ))}</pre>}
      </section>

      <div className="file-editor-actions">
        <button type="button" className="secondary" disabled={!dirty || busy} onClick={() => setBuffer(saved ?? '')}>Annuler les modifications</button>
        <button type="button" className="primary" disabled={!dirty || busy} onClick={save}>Enregistrer</button>
      </div>
    </div>
  );
}
