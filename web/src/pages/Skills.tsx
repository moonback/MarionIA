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
  const load = useCallback(() => api.listSkills().then(setItems).catch((e: Error) => setError(e.message)), []);
  useEffect(() => { void load(); }, [load]);
  const open = (name: string) => api.getSkill(name).then(setSelected).catch((e: Error) => setError(e.message));
  const importFromGitHub = async (event: FormEvent) => {
    event.preventDefault(); setImporting(true); setError(null);
    try { const result = await api.importSkill(githubUrl.trim()); setGithubUrl(''); await load(); await open(result.skill.name); }
    catch (e) { setError((e as Error).message); } finally { setImporting(false); }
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
    <p className="hint">Skills compatibles avec le format Agent Skills et Claude Code. Place chaque dossier contenant un <code>SKILL.md</code> dans <code>workspace/skills/</code>. Les instructions sont chargées à la demande. Importe un dossier GitHub ou appelle un Skill dans le chat avec /nom-du-skill. Les scripts ne sont jamais exécutés.</p>
    {error && <div className="banner" role="alert">{error}</div>}
    <form className="prompt-toolbar" onSubmit={importFromGitHub}>
      <input aria-label="URL GitHub du dossier Skill" placeholder="https://github.com/owner/repo/tree/main/skills/mon-skill" value={githubUrl} onChange={(e) => setGithubUrl(e.target.value)} required />
      <button type="submit" disabled={importing || !githubUrl.trim()}>{importing ? 'Import…' : 'Importer depuis GitHub'}</button>
    </form>
    <div className="prompt-toolbar"><span>{items.length} skill{items.length > 1 ? 's' : ''} détecté{items.length > 1 ? 's' : ''}</span><button type="button" className="secondary" onClick={() => { void load(); setSelected(null); }}>Actualiser</button></div>
    {!items.length && <p className="empty">Aucun skill valide détecté. Ajoute un dossier <code>workspace/skills/nom-du-skill/SKILL.md</code>.</p>}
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
