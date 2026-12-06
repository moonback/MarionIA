import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkspaceEntry } from '../../../server/src/routes/files.ts';
import * as api from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';
import { FileEditor } from '../components/FileEditor.tsx';
import { KnowledgeDialog } from '../components/KnowledgeDialog.tsx';

const PREVIEW_LIMIT = 100_000; // characters shown for text files
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const TEXT = /\.(txt|md|csv|tsv|json|xml|html?|svg|log|ya?ml|ini|toml|jsx?|tsx?|py|css|sh|ps1|sql|java|c|cpp|h|rs|go|rb|php)$/i;
const size = (n: number) => (n < 1024 ? `${n} o` : n < 1024 * 1024 ? `${Math.round(n / 1024)} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);
const parent = (p: string) => p.split('/').slice(0, -1).join('/');

export function FilesPage() {
  const [root, setRoot] = useState<api.FilesRoot>('workspace');
  const [kbOpen, setKbOpen] = useState(false);
  const [dir, setDir] = useState('');
  const [items, setItems] = useState<WorkspaceEntry[] | null>(null);
  const [selected, setSelected] = useState<WorkspaceEntry | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<WorkspaceEntry | null>(null);
  const [renameName, setRenameName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceEntry | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [proposed, setProposed] = useState<Set<string>>(new Set());
  const editorDirty = useRef(false);

  const load = useCallback(() => api.listFiles(dir, root).then(setItems).catch((e: Error) => { setItems([]); setError(e.message); }), [dir, root]);
  // Files with a pending proposal from Marion get a badge; the list is global, so it is read on each folder change.
  const loadProposals = useCallback(() => { api.listProposals().then((ps) => setProposed(new Set(ps.map((p) => p.path)))).catch(() => {}); }, []);
  useEffect(() => { if (root === 'workspace') loadProposals(); }, [root, dir, loadProposals]);
  const closeEditor = () => {
    if (editorDirty.current && !window.confirm('Des modifications ne sont pas enregistrées. Fermer quand même ?')) return;
    editorDirty.current = false;
    setEditing(null);
  };
  // The index follows files renamed or deleted here; failures (no embeddings model…) are shown in Réglages, not here.
  const reindex = () => { if (root === 'knowledge') api.reindexKnowledge().catch(() => {}); };
  const switchRoot = (r: api.FilesRoot) => { if (r === root) return; setRoot(r); setDir(''); setSelected(null); setError(null); };
  useEffect(() => { setItems(null); setError(null); load(); }, [load]);

  useEffect(() => {
    setText(null);
    if (!selected || !TEXT.test(selected.name)) return;
    const ac = new AbortController();
    fetch(api.fileUrl(selected.path, false, root), { signal: ac.signal }).then((r) => r.text()).then((t) => setText(t.length > PREVIEW_LIMIT ? t.slice(0, PREVIEW_LIMIT) + '\n…' : t)).catch(() => {});
    return () => ac.abort();
  }, [selected, root]);

  const open = (e: WorkspaceEntry) => { setError(null); if (e.isDir) { setDir(e.path); setSelected(null); } else setSelected(e); };
  const rename = (e: WorkspaceEntry) => { setRenameTarget(e); setRenameName(e.name); setError(null); };
  const submitRename = () => {
    const e = renameTarget, name = renameName.trim();
    if (!e || !name || name === e.name) { setRenameTarget(null); return; }
    if (name.includes('/') || name.includes('\\')) { setError('Le nom ne doit pas contenir de slash ni de barre oblique inverse.'); return; }
    api.renameFile(e.path, [parent(e.path), name].filter(Boolean).join('/'), root)
      .then(({ path }) => { if (selected?.path === e.path) setSelected({ ...e, name, path }); setRenameTarget(null); reindex(); return load(); })
      .catch((x: Error) => setError(x.message));
  };
  const remove = (e: WorkspaceEntry) => setDeleteTarget(e);
  const submitDelete = () => {
    const e = deleteTarget; if (!e) return;
    api.deleteFile(e.path, root).then(() => { if (selected && (selected.path === e.path || selected.path.startsWith(e.path + '/'))) setSelected(null); setDeleteTarget(null); reindex(); return load(); })
      .catch((x: Error) => setError(x.message));
  };

  const crumbs = dir ? dir.split('/') : [];
  return (
    <div className="files-page workspace-files-page">
      <header className="workspace-hero workspace-hero-files"><div><span className="workspace-eyebrow">ESPACE DE TRAVAIL · DOCUMENTS</span><h2>Fichiers</h2><p>Parcourez vos fichiers de travail et votre base de connaissances depuis un espace unique.</p></div><span className="workspace-hero-symbol" aria-hidden="true">▤</span></header>
      <div className="files-head">
        <div className="workspace-tabs" role="tablist" aria-label="Dossier affiché">
          <button type="button" role="tab" aria-selected={root === 'workspace'} onClick={() => switchRoot('workspace')}>Workspace</button>
          <button type="button" role="tab" aria-selected={root === 'knowledge'} onClick={() => switchRoot('knowledge')}>Base de connaissances</button>
        </div>
        {root === 'knowledge' && <button type="button" className="secondary" onClick={() => setKbOpen(true)}>Ajouter des documents</button>}
      </div>
      <KnowledgeDialog open={kbOpen} onClose={() => { setKbOpen(false); load(); }} />
      <section className="files-list" aria-label="Fichiers" aria-busy={items === null}>
        <nav className="crumbs" aria-label="Dossier courant">
          <button type="button" onClick={() => { setDir(''); setSelected(null); }} aria-current={dir === '' ? 'page' : undefined}>{root === 'knowledge' ? 'connaissances' : 'workspace'}</button>
          {crumbs.map((c, i) => (
            <span key={i}> / <button type="button" aria-current={i === crumbs.length - 1 ? 'page' : undefined}
              onClick={() => { setDir(crumbs.slice(0, i + 1).join('/')); setSelected(null); }}>{c}</button></span>
          ))}
          <button type="button" className="copy-btn refresh" onClick={() => load()} aria-label="Actualiser">↻</button>
        </nav>
        {error && <div className="banner" role="alert">{error}</div>}
        {items === null && <p className="empty" role="status">Chargement des fichiers…</p>}
        {items?.length === 0 && !error && <p className="empty">{dir ? 'Dossier vide.' : root === 'knowledge' ? 'La base de connaissances est vide : ajoute des documents pour que Marion puisse y chercher.' : "L'espace de travail est vide : les fichiers que Marion écrit apparaîtront ici."}</p>}
        <ul className="memory-list">
          {dir && <li><button type="button" className="file-open" onClick={() => { setDir(parent(dir)); setSelected(null); }}>↩ ..</button></li>}
          {items?.map((e) => (
            <li key={e.path} className={selected?.path === e.path ? 'editing' : undefined}>
              <button type="button" className="file-open" onClick={() => open(e)}>
                <span aria-hidden>{e.isDir ? '📁' : IMAGE.test(e.name) ? '🖼' : '📄'}</span> {e.name}
                {root === 'workspace' && proposed.has(e.path) && <span className="proposal-badge">proposition de Marion</span>}
                {!e.isDir && <small>{size(e.size)} · {new Date(e.modifiedAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</small>}
              </button>
              <span className="backup-actions">
                <button type="button" className="copy-btn" onClick={() => rename(e)} aria-label={`Renommer ${e.name}`}>Renommer</button>
                <button type="button" className="copy-btn" onClick={() => remove(e)} aria-label={`Supprimer ${e.name}`}>Supprimer</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <Dialog open={!!renameTarget} title="Renommer" description={renameTarget?.isDir ? "Choisis un nouveau nom pour ce dossier." : "Choisis un nouveau nom pour ce fichier."} onClose={() => setRenameTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setRenameTarget(null)}>Annuler</button><button type="button" className="primary" disabled={!renameName.trim()} onClick={submitRename}>Renommer</button></>}>
        <label className="dialog-field">Nouveau nom<input autoFocus value={renameName} onChange={(e) => setRenameName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") submitRename(); }} /></label>
      </Dialog>
      <Dialog open={!!deleteTarget} title={deleteTarget?.isDir ? "Supprimer le dossier" : "Supprimer le fichier"} description="Cette action est définitive." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={submitDelete}>Supprimer</button></>}>
        <p>{deleteTarget?.isDir ? "Supprimer « " + deleteTarget.name + " » et tout son contenu ?" : "Supprimer « " + (deleteTarget?.name ?? "") + " » ?"}</p>
      </Dialog>
      <Dialog open={!!selected} title={selected?.name ?? "Aperçu du fichier"} description={selected ? `${size(selected.size)} · ${selected.path}` : undefined} onClose={() => setSelected(null)}
        actions={selected && <>{root === 'workspace' && TEXT.test(selected.name) && <button type="button" className="secondary" onClick={() => { setEditing(selected.path); setSelected(null); }}>Modifier</button>}<a className="secondary" href={api.fileUrl(selected.path, false, root)} target="_blank" rel="noreferrer">Ouvrir dans un nouvel onglet</a><a className="primary" href={api.fileUrl(selected.path, true, root)}>Télécharger</a></>}>
        {selected && (IMAGE.test(selected.name) ? <div className="file-preview-image"><img src={api.fileUrl(selected.path, false, root)} alt={selected.name} /></div>
          : TEXT.test(selected.name) ? <div className="file-preview-text"><pre>{text ?? 'Chargement de l’aperçu…'}</pre>{text?.endsWith('\n…') && <small>Aperçu limité aux {PREVIEW_LIMIT.toLocaleString('fr-FR')} premiers caractères.</small>}</div>
          : <p className="empty">Aucun aperçu disponible pour ce type de fichier. Tu peux ouvrir ou télécharger le fichier.</p>)}
      </Dialog>
      <Dialog open={!!editing} size="lg" title={editing?.split('/').pop() ?? 'Éditeur'} description={editing ?? undefined} onClose={closeEditor}>
        {editing && <FileEditor key={editing} path={editing} onDirtyChange={(d) => { editorDirty.current = d; }}
          onChanged={() => { load(); loadProposals(); }} />}
      </Dialog>
    </div>
  );
}
