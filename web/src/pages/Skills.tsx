import { useCallback, useEffect, useState, type FormEvent } from 'react';
import * as api from '../api.ts';
import type { SkillInfo } from '../../../server/src/skills.ts';

export function SkillsPage() {
  const [items, setItems] = useState<SkillInfo[]>([]);
  const [selected, setSelected] = useState<(SkillInfo & { instructions: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [githubUrl, setGithubUrl] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newInstructions, setNewInstructions] = useState('');
  const [editing, setEditing] = useState(false);
  const [editDescription, setEditDescription] = useState('');
  const [editInstructions, setEditInstructions] = useState('');
  const [editLicense, setEditLicense] = useState('');
  const [editCompatibility, setEditCompatibility] = useState('');
  const [editAllowedTools, setEditAllowedTools] = useState('');
  const [editArgumentHint, setEditArgumentHint] = useState('');
  const [editUserInvocable, setEditUserInvocable] = useState(true);
  const [editDisableModelInvocation, setEditDisableModelInvocation] = useState(false);
  const [editPaths, setEditPaths] = useState('');
  const [resourceFiles, setResourceFiles] = useState<import('../../../server/src/skills.ts').SkillFileEntry[]>([]);
  const [resourceDirectory, setResourceDirectory] = useState('');
  const [resourcePath, setResourcePath] = useState('');
  const [resourceContent, setResourceContent] = useState('');
  const [newFilePath, setNewFilePath] = useState('');
  const [resourceBusy, setResourceBusy] = useState(false);
  const [validation, setValidation] = useState<{ valid: boolean; errors: string[] } | null>(null);
  const load = useCallback(() => api.listSkills().then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const open = (name: string) => api.getSkill(name).then(async (skill) => { setSelected(skill); setValidation(null); setEditDescription(skill.description); setEditInstructions(skill.instructions); setEditLicense(String(skill.metadata.license ?? '')); setEditCompatibility(String(skill.metadata.compatibility ?? '')); setEditAllowedTools(Array.isArray(skill.metadata['allowed-tools']) ? skill.metadata['allowed-tools'].join('\n') : String(skill.metadata['allowed-tools'] ?? '')); setEditArgumentHint(String(skill.metadata['argument-hint'] ?? '')); setEditUserInvocable(skill.metadata['user-invocable'] !== false); setEditDisableModelInvocation(skill.metadata['disable-model-invocation'] === true); setEditPaths(Array.isArray(skill.metadata.paths) ? skill.metadata.paths.join('\n') : ''); setEditing(false); setResourcePath(''); setResourceContent(''); setResourceDirectory(''); setResourceFiles(await api.listSkillFiles(name)); }).catch((e: Error) => setError(e.message));
  const saveSkill = async (event: FormEvent) => { event.preventDefault(); if (!selected) return; setResourceBusy(true); setError(null); try { await api.updateSkill(selected.name, { description: editDescription, instructions: editInstructions, metadata: { license: editLicense.trim() || null, compatibility: editCompatibility.trim() || null, allowedTools: editAllowedTools.includes('\n') ? editAllowedTools.split('\n').map((value) => value.trim()).filter(Boolean) : editAllowedTools.trim() || null, argumentHint: editArgumentHint.trim() || null, userInvocable: editUserInvocable, disableModelInvocation: editDisableModelInvocation, paths: editPaths.trim() ? editPaths.split('\n').map((value) => value.trim()).filter(Boolean) : null } }); await open(selected.name); } catch (e) { setError((e as Error).message); } finally { setResourceBusy(false); } };
  const openResource = async (file: string) => { if (!selected) return; setResourceBusy(true); setError(null); try { const result = await api.getSkillFile(selected.name, file); setResourcePath(result.path); setResourceContent(result.content); } catch (e) { setError((e as Error).message); } finally { setResourceBusy(false); } };
  const saveResource = async (event: FormEvent) => { event.preventDefault(); if (!selected || !resourcePath) return; setResourceBusy(true); setError(null); try { await api.saveSkillFile(selected.name, resourcePath, resourceContent); setResourceFiles(await api.listSkillFiles(selected.name, resourceDirectory)); } catch (e) { setError((e as Error).message); } finally { setResourceBusy(false); } };
  const createResource = async (event: FormEvent) => { event.preventDefault(); if (!selected || !newFilePath.trim()) return; setResourceBusy(true); setError(null); try { await api.saveSkillFile(selected.name, newFilePath.trim(), ''); setNewFilePath(''); setResourceFiles(await api.listSkillFiles(selected.name, resourceDirectory)); await openResource(newFilePath.trim()); } catch (e) { setError((e as Error).message); } finally { setResourceBusy(false); } };
  const removeResource = async (file: string) => { if (!selected || !window.confirm('Supprimer ce fichier du Skill ?')) return; setResourceBusy(true); setError(null); try { await api.deleteSkillFile(selected.name, file); if (resourcePath === file) { setResourcePath(''); setResourceContent(''); } setResourceFiles(await api.listSkillFiles(selected.name, resourceDirectory)); } catch (e) { setError((e as Error).message); } finally { setResourceBusy(false); } };
  const importFromGitHub = async (event: FormEvent) => {
    event.preventDefault(); setImporting(true); setError(null);
    try { const result = await api.importSkill(githubUrl.trim()); setGithubUrl(''); await load(); await open(result.skill.name); }
    catch (e) { setError((e as Error).message); } finally { setImporting(false); }
  };
  const importFromZip = async (event: FormEvent) => {
    event.preventDefault(); if (!zipFile) return; setImporting(true); setError(null);
    try { const result = await api.importSkillZip(zipFile); setZipFile(null); const input = document.getElementById('skill-zip-file') as HTMLInputElement | null; if (input) input.value = ''; await load(); await open(result.skill.name); }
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
  const validate = async (name: string) => { setError(null); try { const result = await api.validateSkill(name); setValidation({ valid: result.valid, errors: result.errors }); if (!result.valid) setError(result.errors.join(' ')); return result.valid; } catch (e) { setError((e as Error).message); return false; } };
  const toggle = async (skill: SkillInfo) => {
    setBusy(skill.name); setError(null);
    try { if (!skill.enabled && !(await validate(skill.name))) return; await api.setSkillEnabled(skill.name, !skill.enabled); await load(); if (selected?.name === skill.name) await open(skill.name); }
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
    <form className="prompt-toolbar" onSubmit={importFromZip}>
      <input id="skill-zip-file" aria-label="Archive ZIP du Skill" type="file" accept=".zip,application/zip" onChange={(e) => setZipFile(e.target.files?.[0] ?? null)} />
      <button type="submit" disabled={importing || !zipFile}>{importing ? 'Import…' : 'Importer un ZIP local'}</button>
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
      {!editing ? <div className="skill-editor-actions"><button type="button" className="secondary" onClick={() => setEditing(true)}>Modifier le Skill</button><button type="button" className="secondary" onClick={() => void validate(selected.name)}>Valider le Skill</button></div> : <form className="skill-create-form" onSubmit={saveSkill}>
        <label>Description<input value={editDescription} onChange={(e) => setEditDescription(e.target.value)} maxLength={1024} required /></label>
        <label>Instructions (SKILL.md)<textarea value={editInstructions} onChange={(e) => setEditInstructions(e.target.value)} rows={14} required /></label>
        <details className="skill-advanced-metadata"><summary>Métadonnées avancées du frontmatter</summary>
          <label>Licence<input value={editLicense} onChange={(e) => setEditLicense(e.target.value)} maxLength={500} placeholder="MIT" /></label>
          <label>Compatibilité<input value={editCompatibility} onChange={(e) => setEditCompatibility(e.target.value)} maxLength={500} placeholder="Claude Code, MarionIA…" /></label>
          <label>Outils autorisés (un par ligne)<textarea value={editAllowedTools} onChange={(e) => setEditAllowedTools(e.target.value)} rows={3} placeholder="Read\nGlob\nGrep" /></label>
          <label>Indication d’arguments<input value={editArgumentHint} onChange={(e) => setEditArgumentHint(e.target.value)} maxLength={500} placeholder="[fichier] [objectif]" /></label>
          <label>Chemins concernés (un par ligne)<textarea value={editPaths} onChange={(e) => setEditPaths(e.target.value)} rows={3} placeholder="src/**/*.ts" /></label>
          <label className="skill-toggle"><input type="checkbox" checked={editUserInvocable} onChange={(e) => setEditUserInvocable(e.target.checked)} /> Invocation manuelle autorisée</label>
          <label className="skill-toggle"><input type="checkbox" checked={!editDisableModelInvocation} onChange={(e) => setEditDisableModelInvocation(!e.target.checked)} /> Activation automatique par le modèle autorisée</label>
        </details>
        <div className="skill-editor-actions"><button type="submit" disabled={resourceBusy}>{resourceBusy ? 'Enregistrement…' : 'Enregistrer les modifications'}</button><button type="button" className="secondary" onClick={() => void open(selected.name)}>Annuler</button></div>
      </form>}
      {validation && <p className={validation.valid ? 'skill-validation-ok' : 'skill-validation-error'} role="status">{validation.valid ? 'Validation réussie : le frontmatter et le SKILL.md sont valides.' : validation.errors.join(' ')}</p>}
      <section className="skill-resources"><div className="prompt-toolbar"><h3>Fichiers du Skill</h3><button type="button" className="secondary" onClick={() => void api.listSkillFiles(selected.name, resourceDirectory).then(setResourceFiles).catch((e: Error) => setError(e.message))}>Actualiser</button></div>
        <div className="prompt-toolbar"><small>{resourceDirectory || 'Racine du Skill'}</small>{resourceDirectory && <button type="button" className="secondary" onClick={() => { const parent = resourceDirectory.split('/').slice(0, -1).join('/'); setResourceDirectory(parent); void api.listSkillFiles(selected.name, parent).then(setResourceFiles).catch((e: Error) => setError(e.message)); }}>Dossier parent</button>}</div>
        <ul className="skill-file-list">{resourceFiles.map((file) => <li key={file.path}><button type="button" className="copy-btn" disabled={resourceBusy} onClick={() => file.directory ? (setResourceDirectory(file.path), void api.listSkillFiles(selected.name, file.path).then(setResourceFiles).catch((e: Error) => setError(e.message))) : void openResource(file.path)}>{file.directory ? 'Dossier' : 'Fichier'} · {file.name}</button>{!file.directory && <><small>{file.size} octets</small>{file.path !== 'SKILL.md' && <button type="button" className="secondary" disabled={resourceBusy} onClick={() => void removeResource(file.path)}>Supprimer</button>}</>}</li>)}</ul>
        <form className="prompt-toolbar" onSubmit={createResource}><input aria-label="Chemin du nouveau fichier" placeholder="references/guide.md" value={newFilePath} onChange={(e) => setNewFilePath(e.target.value)} required /><button type="submit" disabled={resourceBusy || !newFilePath.trim()}>Ajouter un fichier texte</button></form>
        {resourcePath && <form className="skill-create-form" onSubmit={saveResource}><label>Fichier : {resourcePath}<textarea value={resourceContent} onChange={(e) => setResourceContent(e.target.value)} rows={12} /></label><div className="skill-editor-actions"><button type="submit" disabled={resourceBusy}>Enregistrer le fichier</button><button type="button" className="secondary" onClick={() => { setResourcePath(''); setResourceContent(''); }}>Fermer</button></div></form>}
      </section>
      {selected.warnings.map((w) => <p className="hint" key={w}>{w}</p>)}
    </section>}
  </div>;
}
