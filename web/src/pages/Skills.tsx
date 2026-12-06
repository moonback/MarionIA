import { useCallback, useEffect, useState, type FormEvent } from 'react';
import * as api from '../api.ts';
import type { SkillInfo } from '../../../server/src/skills.ts';

export function SkillsPage() {
  const [items, setItems] = useState<SkillInfo[]>([]);
  const [selected, setSelected] = useState<(SkillInfo & { instructions: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [githubUrl, setGithubUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newInstructions, setNewInstructions] = useState('');
  const load = useCallback(() => api.listSkills().then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const open = (name: string) => api.getSkill(name).then(setSelected).catch((e: Error) => setError(e.message));
  const importFromGitHub = async (event: FormEvent) => {
    event.preventDefault(); setImporting(true); setError(null);
    try { const result = await api.importSkill(githubUrl.trim()); setGithubUrl(''); await load(); await open(result.skill.name); }
    catch (e) { setError((e as Error).message); } finally { setImporting(false); }
  };
  const createManually = async (event: FormEvent) => {
    event.preventDefault(); setCreating(true); setError(null);
    try {
      const result = await api.createSkill({ name: newName.trim(), description: newDescription.trim(), instructions: newInstructions.trim() });
      setNewName(''); setNewDescription(''); setNewInstructions(''); setShowCreate(false);
      await load(); await open(result.skill.name);
    } catch (e) { setError((e as Error).message); } finally { setCreating(false); }
  };
  const remove = async (skill: SkillInfo) => {
    if (!window.confirm(`Supprimer définitivement le Skill « ${skill.name} » ?`)) return;
    setBusy(skill.name); setError(null);
    try { await api.removeSkill(skill.name); if (selected?.name === skill.name) setSelected(null); await load(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  const toggle = async (skill: SkillInfo) => {
    setBusy(skill.name); setError(null);
    try { await api.setSkillEnabled(skill.name, !skill.enabled); await load(); if (selected?.name === skill.name) await open(skill.name); }
    catch (e) { setError((e as Error).message); } finally { setBusy(null); }
  };
  return <div className="memory-page">
    <p className="hint">Skills compatibles avec le format Agent Skills et Claude Code. Crée un Skill depuis l’interface ou importe un dossier GitHub. Les instructions sont chargées à la demande. Appelle un Skill dans le chat avec /nom-du-skill. Les scripts ne sont jamais exécutés.</p>
    {error && <div className="banner" role="alert">{error}</div>}
    <div className="prompt-toolbar">
      <button type="button" className="secondary" onClick={() => setShowCreate((value) => !value)}>{showCreate ? 'Fermer la création' : 'Créer un Skill manuellement'}</button>
    </div>
    {showCreate && <form className="skill-create-form" onSubmit={createManually}>
      <label>Nom technique<input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="exemple-revue-code" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={64} required /></label>
      <label>Description<input value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder="Décrit brièvement ce que fait ce Skill" maxLength={1024} required /></label>
      <label>Instructions (contenu de SKILL.md)<textarea value={newInstructions} onChange={(e) => setNewInstructions(e.target.value)} placeholder={'# Objectif\n\nDécris ici les étapes que Marion doit suivre…'} rows={12} required /></label>
      <button type="submit" disabled={creating || !newName.trim() || !newDescription.trim() || !newInstructions.trim()}>{creating ? 'Création…' : 'Créer le Skill'}</button>
    </form>}
    <form className="prompt-toolbar" onSubmit={importFromGitHub}>
      <input aria-label="URL GitHub du dossier Skill" placeholder="https://github.com/owner/repo/tree/main/skills/mon-skill" value={githubUrl} onChange={(e) => setGithubUrl(e.target.value)} required />
      <button type="submit" disabled={importing || !githubUrl.trim()}>{importing ? 'Import…' : 'Importer depuis GitHub'}</button>
    </form>
    <div className="prompt-toolbar"><span>{items.length} skill{items.length > 1 ? 's' : ''} détecté{items.length > 1 ? 's' : ''}</span><button type="button" className="secondary" onClick={() => { void load(); setSelected(null); }}>Actualiser</button></div>
    {!items.length && <p className="empty">Aucun Skill valide détecté. Crée-en un manuellement ou importe un dossier GitHub.</p>}
    <ul className="memory-list">
      {items.map((s) => <li key={s.name}>
        <div><strong>{s.name}</strong><small>{s.description}</small>{s.warnings.map((w) => <small key={w}>{w}</small>)}</div>
        <span className="backup-actions"><button type="button" className="copy-btn" onClick={() => void open(s.name)}>Détails</button><button type="button" className="secondary" disabled={busy === s.name} onClick={() => void toggle(s)}>{s.enabled ? 'Désactiver' : 'Activer'}</button><button type="button" className="secondary" disabled={busy === s.name} onClick={() => void remove(s)}>Supprimer</button></span>
      </li>)}
    </ul>
    {selected && <section className="skill-detail">
      <div className="prompt-toolbar"><h2>{selected.name}</h2><button className="icon-btn" onClick={() => setSelected(null)} aria-label="Fermer">×</button></div>
      <p>{selected.description}</p>
      <dl className="skill-metadata">
        {Object.entries(selected.metadata).filter(([key, value]) => key !== 'name' && key !== 'description' && value !== undefined).map(([key, value]) => (
          <div key={key}><dt>{key}</dt><dd>{Array.isArray(value) ? value.join(', ') : typeof value === 'object' ? JSON.stringify(value) : String(value)}</dd></div>
        ))}
      </dl>
      <pre className="skill-instructions">{selected.instructions}</pre>
      {selected.warnings.map((w) => <p className="hint" key={w}>{w}</p>)}
    </section>}
  </div>;
}
