import { useCallback, useEffect, useState } from 'react';
import type { Persona } from '../../../server/src/personas.ts';
import * as api from '../api.ts';
import { generatePersona } from '../personaGeneration.ts';
import { ModelPicker } from '../components/ModelPicker.tsx';
import { Dialog } from '../components/Dialog.tsx';

const EMPTY: api.PersonaInput = { name: '', instructions: '', model: null, tools: null };
const MCP_ALL = 'mcp';

export function PersonasPage() {
  const [items, setItems] = useState<Persona[]>([]);
  const [tools, setTools] = useState<{ name: string; description: string }[]>([]);
  const [defaultModel, setDefaultModel] = useState('');
  const [form, setForm] = useState<api.PersonaInput>(EMPTY);
  const [editing, setEditing] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Persona | null>(null);
  const [generationPrompt, setGenerationPrompt] = useState('');
  const [generating, setGenerating] = useState(false);
  const [generated, setGenerated] = useState(false);

  const load = useCallback(() => api.listPersonas().then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => {
    load();
    api.listTools().then(setTools).catch(() => {});
    api.getSettings().then((s) => setDefaultModel(s.defaultModel)).catch(() => {});
  }, [load]);

  const set = (patch: Partial<api.PersonaInput>) => setForm((f) => ({ ...f, ...patch }));
  const reset = () => {
    setForm(EMPTY); setEditing(null); setModalOpen(false);
    setGenerationPrompt(''); setGenerated(false); setGenerating(false);
  };
  const save = () => {
    setError(null);
    (editing === null ? api.createPersona(form) : api.updatePersona(editing, form))
      .then(() => { reset(); return load(); }).catch((e: Error) => setError(e.message));
  };
  const edit = (p: Persona) => { setEditing(p.id); setForm({ name: p.name, instructions: p.instructions, model: p.model, tools: p.tools }); setError(null); setGenerated(false); setModalOpen(true); };
  const remove = (p: Persona) => setDeleteTarget(p);

  const createWithAI = async () => {
    setGenerating(true); setError(null); setGenerated(false);
    try {
      const proposal = await generatePersona(generationPrompt);
      setForm(proposal);
      setGenerated(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setGenerating(false);
    }
  };

  const toggleTool = (name: string, on: boolean) => set({ tools: on ? [...(form.tools ?? []), name] : (form.tools ?? []).filter((t) => t !== name) });
  const toolLabel = (p: Persona) => p.tools === null ? 'tous les outils' : p.tools.length ? `${p.tools.length} outil${p.tools.length > 1 ? 's' : ''}` : 'aucun outil';

  return (
    <div className="memory-page settings-page personas-page">
      <header className="workspace-hero workspace-hero-personas"><div><span className="workspace-eyebrow">ESPACE DE TRAVAIL · PERSONNALISATION</span><h2>Personas</h2><p>Créez des assistants spécialisés avec leurs consignes, leur modèle et leurs outils autorisés. Choisissez-les ensuite dans une conversation.</p></div><span className="workspace-hero-symbol" aria-hidden="true">◉</span></header>
      {error && <div className="banner" role="alert">{error}</div>}
      <div className="prompt-toolbar"><span>{items.length} persona{items.length > 1 ? "s" : ""}</span><button type="button" className="primary" onClick={() => { reset(); setModalOpen(true); }}>Nouveau persona</button></div>
      <Dialog open={modalOpen} title={editing === null ? "Créer un persona" : "Modifier le persona"} description="Définis le rôle, les consignes, le modèle et les outils autorisés." onClose={reset} actions={<><button type="button" className="secondary" onClick={reset}>Annuler</button><button type="button" className="primary" disabled={!form.name.trim() || !form.instructions.trim()} onClick={save}>{editing === null ? "Créer le persona" : "Enregistrer"}</button></>}>
      <form className="persona-form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {editing === null && <section className="rewrite-result persona-ai-builder">
          <div className="rewrite-result-head"><strong>Créer avec l’IA</strong><span>À partir d’une description</span></div>
          <label>Décris le persona que tu souhaites
            <textarea rows={3} value={generationPrompt} onChange={(e) => setGenerationPrompt(e.target.value)} maxLength={5000} placeholder="Ex. : Crée un développeur Python senior spécialisé en FastAPI, qui analyse le code, corrige les bugs et propose des architectures maintenables." />
          </label>
          <div className="rewrite-actions">
            <button type="button" className="primary" disabled={generating || generationPrompt.trim().length < 10} onClick={() => void createWithAI()}>{generating ? 'Génération en cours…' : 'Générer le persona'}</button>
            <small>La proposition sera préremplie et restera modifiable avant enregistrement.</small>
          </div>
          {generated && <p role="status">Proposition générée. Vérifie le rôle, le modèle et les outils avant de créer le persona.</p>}
        </section>}
        <label>Nom<input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Juriste, Coach sportif…" maxLength={60} /></label>
        <label>Consignes (ton, rôle, règles)
          <textarea rows={5} value={form.instructions} onChange={(e) => set({ instructions: e.target.value })} placeholder="Tu es une juriste rigoureuse. Tu cites tes sources…" />
        </label>
        <div className="persona-model">
          <label className="inline"><input type="checkbox" checked={form.model !== null} onChange={(e) => set({ model: e.target.checked ? defaultModel || 'openrouter/auto' : null })} /> Imposer un modèle</label>
          {form.model !== null && <ModelPicker value={form.model} onChange={(m) => set({ model: m })} />}
        </div>
        <fieldset className="confirm-tools">
          <legend>Outils autorisés</legend>
          <label><input type="radio" name="tools" checked={form.tools === null} onChange={() => set({ tools: null })} /><span>Tous les outils</span></label>
          <label><input type="radio" name="tools" checked={form.tools !== null} onChange={() => set({ tools: [] })} /><span>Seulement ceux-ci :</span></label>
          {form.tools !== null && (
            <div className="persona-tools">
              {tools.map((t) => (
                <label key={t.name}><input type="checkbox" checked={form.tools!.includes(t.name)} onChange={(e) => toggleTool(t.name, e.target.checked)} /><span><code>{t.name}</code><small>{t.description}</small></span></label>
              ))}
              <label><input type="checkbox" checked={form.tools.includes(MCP_ALL)} onChange={(e) => toggleTool(MCP_ALL, e.target.checked)} /><span><code>MCP</code><small>Tous les outils des serveurs MCP branchés dans Réglages</small></span></label>
            </div>
          )}
        </fieldset>
        <div className="prompt-form-actions">
          {editing !== null && <button type="button" onClick={reset}>Annuler</button>}
          <button type="submit" className="primary" disabled={!form.name.trim() || !form.instructions.trim()}>{editing === null ? 'Créer le persona' : 'Enregistrer'}</button>
        </div>
      </form>
      </Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer le persona" description="Les conversations qui l’utilisent reviendront à Marion par défaut." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) api.deletePersona(deleteTarget.id).then(() => { if (editing === deleteTarget.id) reset(); return load(); }).catch((e: Error) => setError(e.message)); setDeleteTarget(null); }}>Supprimer</button></>}><p>Supprimer « {deleteTarget?.name} » ?</p></Dialog>
      {items.length === 0 && <p className="empty">Aucun persona pour l'instant.</p>}
      <ul className="memory-list personas-list">
        {items.map((p) => (
          <li key={p.id} className={editing === p.id ? 'editing' : undefined}>
            <div><strong>{p.name}</strong><small className="prompt-preview">{p.model ?? 'modèle de la conversation'} · {toolLabel(p)} · {p.instructions}</small></div>
            <span className="backup-actions">
              <button type="button" onClick={() => edit(p)} aria-label={`Modifier ${p.name}`}>Modifier</button>
              <button type="button" onClick={() => remove(p)} aria-label={`Supprimer ${p.name}`}>Supprimer</button>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
