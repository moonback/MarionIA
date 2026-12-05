import { useCallback, useEffect, useState } from 'react';
import type { Memory } from '../../../server/src/tools/memory.ts';
import * as api from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';

export function MemoryPage() {
  const [items, setItems] = useState<Memory[]>([]);
  const [q, setQ] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Memory | null>(null);

  const load = useCallback(() => api.listMemories(q).then(setItems).catch((e: Error) => setError(e.message)), [q]);
  useEffect(() => { load(); }, [load]);

  const add = () => {
    if (!content.trim()) return;
    api.addMemory(content.trim(), tags.trim()).then(() => { setContent(''); setTags(''); return load(); }).catch((e: Error) => setError(e.message));
  };

  return (
    <div className="memory-page memories-page">
      {error && <div className="banner" role="alert">{error}</div>}
      <form className="memory-add memory-create" aria-label="Ajouter un souvenir" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input value={content} onChange={(e) => setContent(e.target.value)} placeholder="Ajouter un souvenir…" aria-label="Nouveau souvenir" />
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Mots-clés" aria-label="Mots-clés" />
        <button type="submit" disabled={!content.trim()}>Ajouter</button>
      </form>
      <input className="memory-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher dans la mémoire…" aria-label="Rechercher" />
      {items.length === 0 && <p className="empty">Aucun souvenir.</p>}
      <ul className="memory-list memories-list">
        {items.map((m) => (
          <li key={m.id}>
            <div><div>{m.content}</div>{m.tags && <small>{m.tags}</small>}</div>
            <button type="button" className="icon-btn" aria-label="Oublier ce souvenir" onClick={() => setDeleteTarget(m)}>×</button>
          </li>
        ))}
      </ul>
      <Dialog open={!!deleteTarget} title="Supprimer ce souvenir" description="Ce souvenir sera retiré de la mémoire de Marion." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) api.deleteMemory(deleteTarget.id).then(load).catch((e: Error) => setError(e.message)); setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer ce souvenir ?</p><blockquote>{deleteTarget?.content}</blockquote>
      </Dialog>
    </div>
  );
}
