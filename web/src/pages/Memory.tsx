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
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => api.listMemories(q).then(setItems).catch((e: Error) => setError(e.message)), [q]);
  useEffect(() => { load(); }, [load]);

  const add = () => {
    if (!content.trim() || saving) return;
    setSaving(true); setError(null);
    api.addMemory(content.trim(), tags.trim()).then(() => { setContent(''); setTags(''); setCreateOpen(false); return load(); })
      .catch((e: Error) => setError(e.message)).finally(() => setSaving(false));
  };

  return (
    <div className="memory-page memories-page">
      {error && <div className="banner" role="alert">{error}</div>}
      <div className="memory-toolbar"><span>{items.length} souvenir{items.length === 1 ? '' : 's'}</span><button type="button" className="primary" onClick={() => { setContent(''); setTags(''); setError(null); setCreateOpen(true); }}>＋ Ajouter un souvenir</button></div>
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
      <Dialog open={createOpen} title="Ajouter un souvenir" description="Ajoute une information que Marion pourra retrouver dans ses prochaines conversations." onClose={() => { if (!saving) setCreateOpen(false); }} actions={<><button type="button" className="secondary" disabled={saving} onClick={() => setCreateOpen(false)}>Annuler</button><button type="button" className="primary" disabled={!content.trim() || saving} onClick={add}>{saving ? 'Enregistrement…' : 'Enregistrer'}</button></>}>
        <form className="memory-modal-form" onSubmit={(e) => { e.preventDefault(); add(); }}>
          <label>Souvenir<textarea autoFocus rows={4} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Une préférence, un projet, une information utile…" /></label>
          <label>Mots-clés<input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Ex. projet, préférence, travail" /></label>
        </form>
      </Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer ce souvenir" description="Ce souvenir sera retiré de la mémoire de Marion." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) api.deleteMemory(deleteTarget.id).then(load).catch((e: Error) => setError(e.message)); setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer ce souvenir ?</p><blockquote>{deleteTarget?.content}</blockquote>
      </Dialog>
    </div>
  );
}
