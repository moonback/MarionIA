import { useCallback, useEffect, useState } from 'react';
import type { SavedPrompt } from '../../../server/src/routes/prompts.ts';
import * as api from '../api.ts';

export function PromptsPage() {
  const [items, setItems] = useState<SavedPrompt[]>([]);
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.listPrompts().then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const reset = () => { setName(''); setContent(''); setEditing(null); };
  const save = () => {
    if (!name.trim() || !content.trim()) return;
    setError(null);
    (editing === null ? api.createPrompt(name, content) : api.updatePrompt(editing, name, content))
      .then(() => { reset(); return load(); }).catch((e: Error) => setError(e.message));
  };
  const edit = (p: SavedPrompt) => { setEditing(p.id); setName(p.name); setContent(p.content); setError(null); };
  const remove = (p: SavedPrompt) => {
    if (!confirm(`Supprimer le prompt « ${p.name} » ?`)) return;
    api.deletePrompt(p.id).then(() => { if (editing === p.id) reset(); return load(); }).catch((e: Error) => setError(e.message));
  };

  return (
    <div className="memory-page prompts-page saved-prompts-page">
      <p className="hint">Tapez <kbd>/</kbd> au début d'un message pour insérer un de ces prompts, puis complétez-le avant d'envoyer.</p>
      {error && <div className="banner" role="alert">{error}</div>}
      <form className="memory-add prompt-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom (ex. Résumé)" aria-label="Nom du prompt" maxLength={60} />
        <textarea rows={4} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Texte du prompt…" aria-label="Texte du prompt" />
        <div className="prompt-form-actions">
          {editing !== null && <button type="button" className="secondary" onClick={reset}>Annuler</button>}
          <button type="submit" disabled={!name.trim() || !content.trim()}>{editing === null ? 'Ajouter' : 'Enregistrer'}</button>
        </div>
      </form>
      {items.length === 0 && <p className="empty">Aucun prompt pour l'instant.</p>}
      <ul className="memory-list prompts-list">
        {items.map((p) => (
          <li key={p.id} className={editing === p.id ? 'editing' : undefined}>
            <div><strong>{p.name}</strong><small className="prompt-preview">{p.content}</small></div>
            <span className="backup-actions">
              <button className="copy-btn" onClick={() => edit(p)} aria-label={`Modifier ${p.name}`}>Modifier</button>
              <button className="icon-btn" onClick={() => remove(p)} aria-label={`Supprimer ${p.name}`}>×</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
