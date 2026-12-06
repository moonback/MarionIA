import { useEffect, useRef, useState } from 'react';
import type { KnowledgeStatus } from '../../../server/src/knowledge.ts';
import * as api from '../api.ts';
import { kindOf } from '../files.ts';
import { Dialog } from './Dialog.tsx';
import { IconFile, IconFolder } from './Icons.tsx';

const MAX_BYTES = 10 * 1024 * 1024; // same limit as the server
const ACCEPT = '.pdf,.docx,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.html,.log,.yaml,.yml,text/*';

type Picked = { name: string; type: string; size: number; webkitRelativePath?: string };

/** Which picked files are sent (with their path in the knowledge folder) and which are skipped, and why. */
export function planUpload<F extends Picked>(files: F[]): { send: { file: F; path: string }[]; skipped: string[] } {
  const send: { file: F; path: string }[] = [];
  const skipped: string[] = [];
  for (const file of files) {
    const path = file.webkitRelativePath || file.name; // a picked folder keeps its own name and inner layout
    if (path.split('/').some((p) => p.startsWith('.') || p === 'node_modules')) continue; // hidden files: left out, as the indexer does
    if (!kindOf(file)) skipped.push(`${path} : format non pris en charge`);
    else if (file.size > MAX_BYTES) skipped.push(`${path} : fichier trop volumineux (plus de 10 Mo)`);
    else send.push({ file, path });
  }
  return { send, skipped };
}

const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.onerror = () => reject(r.error ?? new Error('Lecture impossible'));
  r.readAsDataURL(file);
});

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

export function KnowledgeDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const [status, setStatus] = useState<KnowledgeStatus | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; indexing: boolean } | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement | null>(null);
  const busy = progress !== null;
  useEffect(() => { if (open) api.getKnowledge().then(setStatus).catch((e: Error) => setError(e.message)); }, [open]);

  async function add(list: File[]) {
    if (busy || !list.length) return;
    const { send, skipped } = planUpload(list);
    setError(null); setResult(null); setNotes(skipped);
    if (!send.length) { setError('Aucun document pris en charge dans cette sélection.'); return; }
    const failed: string[] = [];
    let ok = 0;
    for (const [i, s] of send.entries()) {
      setProgress({ done: i, total: send.length, indexing: false });
      try { await api.addKnowledgeFile(s.path, await toBase64(s.file)); ok++; }
      catch (e) { failed.push(e instanceof Error ? e.message : String(e)); }
    }
    setProgress({ done: send.length, total: send.length, indexing: true });
    try {
      const r = await api.reindexKnowledge();
      setStatus(r.status);
      failed.push(...r.errors);
    } catch (e) {
      setError(`Documents enregistrés, mais pas encore indexés : ${e instanceof Error ? e.message : e}`);
      api.getKnowledge().then(setStatus).catch(() => {});
    }
    setResult(ok ? `${plural(ok, 'document')} ajouté${ok > 1 ? 's' : ''} à la base.` : null);
    setNotes((n) => [...n, ...failed]);
    setProgress(null);
  }

  return (
    <Dialog open={open} size="md" title="Base de connaissances" onClose={onClose}
      description="Ajoute des documents : Marion y cherchera les réponses et citera ses sources."
      actions={<button type="button" className="primary" onClick={onClose}>Terminé</button>}>
      <div className="kb-dialog" aria-busy={busy}>
        <p className="hint" role="status">
          {!status ? 'Chargement…'
            : !status.dir ? 'La base est vide : les documents ajoutés iront dans le dossier « connaissances » de l’espace de travail.'
            : <>{plural(status.files, 'document')} · {plural(status.chunks, 'passage')} indexé{status.chunks > 1 ? 's' : ''}<br /><small>Dossier : <code>{status.dir}</code></small></>}
        </p>
        <div className={'kb-drop' + (over ? ' over' : '')}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); void add([...e.dataTransfer.files]); }}>
          <p>Glisse des documents ici, ou :</p>
          <div className="kb-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => files.current?.click()}><IconFile size={16} /> Ajouter des fichiers</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => folder.current?.click()}><IconFolder size={16} /> Ajouter un dossier</button>
          </div>
          <small className="hint">PDF, Word, textes, Markdown, CSV, code… 10 Mo max par fichier. Les fichiers sont copiés dans le dossier de la base.</small>
          <input ref={files} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
          {/* webkitdirectory is not in React's input types: set as a plain attribute. */}
          <input ref={(el) => { folder.current = el; el?.setAttribute('webkitdirectory', ''); }} type="file" multiple hidden
            onChange={(e) => { void add([...(e.target.files ?? [])]); e.target.value = ''; }} />
        </div>
        {progress && <div className="kb-progress">
          <progress value={progress.indexing ? undefined : progress.done} max={progress.total} />
          <span>{progress.indexing ? 'Indexation…' : `Envoi ${progress.done + 1}/${progress.total}…`}</span>
        </div>}
        {result && <p className="kb-result" role="status">{result}</p>}
        {error && <div className="field-error" role="alert">{error}</div>}
        {notes.length > 0 && <ul className="field-error kb-notes">{notes.slice(0, 20).map((n) => <li key={n}>{n}</li>)}
          {notes.length > 20 && <li>… et {notes.length - 20} autres</li>}</ul>}
      </div>
    </Dialog>
  );
}
