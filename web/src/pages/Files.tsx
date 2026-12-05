import { useCallback, useEffect, useState } from 'react';
import type { WorkspaceEntry } from '../../../server/src/routes/files.ts';
import * as api from '../api.ts';

const PREVIEW_LIMIT = 100_000; // characters shown for text files
const IMAGE = /\.(png|jpe?g|gif|webp)$/i;
const TEXT = /\.(txt|md|csv|tsv|json|xml|html?|svg|log|ya?ml|ini|toml|jsx?|tsx?|py|css|sh|ps1|sql|java|c|cpp|h|rs|go|rb|php)$/i;
const size = (n: number) => (n < 1024 ? `${n} o` : n < 1024 * 1024 ? `${Math.round(n / 1024)} Ko` : `${(n / 1024 / 1024).toFixed(1)} Mo`);
const parent = (p: string) => p.split('/').slice(0, -1).join('/');

export function FilesPage() {
  const [dir, setDir] = useState('');
  const [items, setItems] = useState<WorkspaceEntry[] | null>(null);
  const [selected, setSelected] = useState<WorkspaceEntry | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.listFiles(dir).then(setItems).catch((e: Error) => setError(e.message)), [dir]);
  useEffect(() => { setItems(null); load(); }, [load]);

  useEffect(() => {
    setText(null);
    if (!selected || !TEXT.test(selected.name)) return;
    const ac = new AbortController();
    fetch(api.fileUrl(selected.path), { signal: ac.signal }).then((r) => r.text()).then((t) => setText(t.length > PREVIEW_LIMIT ? t.slice(0, PREVIEW_LIMIT) + '\n…' : t)).catch(() => {});
    return () => ac.abort();
  }, [selected]);

  const open = (e: WorkspaceEntry) => { setError(null); if (e.isDir) { setDir(e.path); setSelected(null); } else setSelected(e); };
  const rename = (e: WorkspaceEntry) => {
    const name = prompt(`Nouveau nom pour « ${e.name} » :`, e.name)?.trim();
    if (!name || name === e.name) return;
    if (/[\\/]/.test(name)) { setError('Le nom ne doit pas contenir / ni \\'); return; }
    api.renameFile(e.path, [parent(e.path), name].filter(Boolean).join('/'))
      .then(({ path }) => { if (selected?.path === e.path) setSelected({ ...e, name, path }); return load(); }).catch((x: Error) => setError(x.message));
  };
  const remove = (e: WorkspaceEntry) => {
    if (!confirm(e.isDir ? `Supprimer le dossier « ${e.name} » et tout son contenu ? Cette action est définitive.` : `Supprimer « ${e.name} » ? Cette action est définitive.`)) return;
    api.deleteFile(e.path).then(() => { if (selected && (selected.path === e.path || selected.path.startsWith(e.path + '/'))) setSelected(null); return load(); })
      .catch((x: Error) => setError(x.message));
  };

  const crumbs = dir ? dir.split('/') : [];
  return (
    <div className="files-page">
      <section className="files-list" aria-label="Fichiers" aria-busy={items === null}>
        <nav className="crumbs" aria-label="Dossier courant">
          <button type="button" onClick={() => { setDir(''); setSelected(null); }} aria-current={dir === '' ? 'page' : undefined}>workspace</button>
          {crumbs.map((c, i) => (
            <span key={i}> / <button type="button" aria-current={i === crumbs.length - 1 ? 'page' : undefined}
              onClick={() => { setDir(crumbs.slice(0, i + 1).join('/')); setSelected(null); }}>{c}</button></span>
          ))}
          <button type="button" className="copy-btn refresh" onClick={() => load()} aria-label="Actualiser">↻</button>
        </nav>
        {error && <div className="banner" role="alert">{error}</div>}
        {items === null && <p className="empty" role="status">Chargement des fichiers…</p>}
        {items?.length === 0 && <p className="empty">{dir ? 'Dossier vide.' : "L'espace de travail est vide : les fichiers que Marion écrit apparaîtront ici."}</p>}
        <ul className="memory-list">
          {dir && <li><button type="button" className="file-open" onClick={() => { setDir(parent(dir)); setSelected(null); }}>↩ ..</button></li>}
          {items?.map((e) => (
            <li key={e.path} className={selected?.path === e.path ? 'editing' : undefined}>
              <button type="button" className="file-open" onClick={() => open(e)}>
                <span aria-hidden>{e.isDir ? '📁' : IMAGE.test(e.name) ? '🖼' : '📄'}</span> {e.name}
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
      {selected && (
        <section className="file-preview" aria-label={`Aperçu de ${selected.name}`}>
          <header>
            <strong>{selected.name}</strong>
            <a className="copy-btn" href={api.fileUrl(selected.path)} target="_blank" rel="noreferrer">Ouvrir</a>
            <a className="copy-btn" href={api.fileUrl(selected.path, true)}>Télécharger</a>
            <button type="button" className="icon-btn" aria-label="Fermer l'aperçu" onClick={() => setSelected(null)}>×</button>
          </header>
          {IMAGE.test(selected.name) ? <img src={api.fileUrl(selected.path)} alt={selected.name} />
            : TEXT.test(selected.name) ? <pre>{text ?? 'Chargement…'}</pre>
            : <p className="empty">Pas d'aperçu pour ce type de fichier : utilisez « Ouvrir » ou « Télécharger ».</p>}
        </section>
      )}
    </div>
  );
}
