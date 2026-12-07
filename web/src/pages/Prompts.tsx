import { useCallback, useEffect, useState } from 'react';
import type { SavedPrompt } from '../../../server/src/routes/prompts.ts';
import * as api from '../api.ts';
import { Dialog } from '../components/Dialog.tsx';

export function PromptsPage() {
  const [items, setItems] = useState<SavedPrompt[]>([]);
  const [name, setName] = useState('');
  const [content, setContent] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<SavedPrompt | null>(null);
  const [generationRequest, setGenerationRequest] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generationError, setGenerationError] = useState<string | null>(null);

  const load = useCallback(() => api.listPrompts().then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { load(); }, [load]);

  const reset = () => {
    setName(''); setContent(''); setEditing(null); setGenerationRequest('');
    setGenerating(false); setGenerationError(null); setModalOpen(false);
  };
  const save = () => {
    if (!name.trim() || !content.trim()) return;
    setError(null);
    (editing === null ? api.createPrompt(name, content) : api.updatePrompt(editing, name, content))
      .then(() => { reset(); return load(); }).catch((e: Error) => setError(e.message));
  };
  const edit = (p: SavedPrompt) => { setEditing(p.id); setName(p.name); setContent(p.content); setError(null); setGenerationError(null); setModalOpen(true); };
  const generate = async () => {
    if (generationRequest.trim().length < 10 || generating) return;
    setGenerating(true);
    setGenerationError(null);
    try {
      const proposal = await api.generatePrompt(generationRequest.trim());
      setName(proposal.name);
      setContent(proposal.content);
    } catch (e) {
      setGenerationError(e instanceof Error ? e.message : 'La génération du prompt a échoué.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="memory-page prompts-page saved-prompts-page">
      <header className="workspace-hero workspace-hero-prompts"><div><span className="workspace-eyebrow">ESPACE DE TRAVAIL · BIBLIOTHÈQUE</span><h2>Prompts réutilisables</h2><p>Centralisez vos instructions favorites et insérez-les directement dans une conversation avec <kbd>/</kbd>.</p></div><span className="workspace-hero-symbol" aria-hidden="true">✳</span></header>
      {error && <div className="banner" role="alert">{error}</div>}
      <div className="prompt-toolbar"><span>{items.length} prompt{items.length > 1 ? 's' : ''} enregistré{items.length > 1 ? 's' : ''}</span><button type="button" className="primary" onClick={() => { reset(); setModalOpen(true); }}>Nouveau prompt</button></div>
      {items.length === 0 && <p className="empty">Aucun prompt pour l'instant.</p>}
      <ul className="memory-list prompts-list">
        {items.map((p) => (
          <li key={p.id} className={editing === p.id ? 'editing' : undefined}>
            <div><strong>{p.name}</strong><small className="prompt-preview">{p.content}</small></div>
            <span className="backup-actions">
              <button className="copy-btn" onClick={() => edit(p)} aria-label={`Modifier ${p.name}`}>Modifier</button>
              <button className="icon-btn" onClick={() => setDeleteTarget(p)} aria-label={`Supprimer ${p.name}`}>×</button>
            </span>
          </li>
        ))}
      </ul>
      <Dialog open={modalOpen} title={editing === null ? 'Créer un prompt' : 'Modifier le prompt'} description="Les prompts peuvent être insérés depuis le chat avec la commande /." onClose={reset} actions={<><button type="button" className="secondary" onClick={reset}>Annuler</button><button type="button" className="primary" disabled={!name.trim() || !content.trim() || generating} onClick={save}>{editing === null ? 'Créer le prompt' : 'Enregistrer'}</button></>}>
        <form className="prompt-modal-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
          {editing === null && <section className="prompt-ai-creator" aria-label="Créer un prompt avec l'intelligence artificielle">
            <label>Créer avec l’IA
              <textarea rows={3} value={generationRequest} onChange={(e) => setGenerationRequest(e.target.value)} placeholder="Décris le prompt dont tu as besoin. Ex. : un prompt pour analyser un fichier CSV et produire une synthèse avec les anomalies…" maxLength={5000} />
            </label>
            <div className="prompt-ai-actions">
              <button type="button" className="secondary" onClick={generate} disabled={generating || generationRequest.trim().length < 10}>{generating ? 'Génération…' : 'Générer le prompt'}</button>
              <small>Décris ton besoin en 10 à 5 000 caractères. Tu pourras modifier la proposition avant de l’enregistrer.</small>
            </div>
            {generationError && <div className="banner" role="alert">{generationError}</div>}
          </section>}
          <label>Nom du prompt<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex. Résumé de réunion" maxLength={60} /></label>
          <label>Instructions<textarea rows={7} value={content} onChange={(e) => setContent(e.target.value)} placeholder="Écris les instructions à réutiliser…" /></label>
        </form>
      </Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer le prompt" description="Cette action est définitive." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) api.deletePrompt(deleteTarget.id).then(() => load()).catch((e: Error) => setError(e.message)); setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer « {deleteTarget?.name} » ?</p>
      </Dialog>
    </div>
  );
}
