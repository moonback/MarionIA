import { useEffect, useRef, useState } from 'react';
import type { Conversation } from '../../../server/src/types.ts';
import type { SearchHit } from '../../../server/src/conversations.ts';
import * as api from '../api.ts';
import { snippetParts } from '../search.ts';
import { useTheme, type Theme } from '../hooks/useTheme.ts';
import { Dialog } from './Dialog.tsx';

const THEME_LABEL: Record<Theme, string> = { auto: 'Auto', light: 'Clair', dark: 'Sombre' };
const NEXT_THEME: Record<Theme, Theme> = { auto: 'light', light: 'dark', dark: 'auto' };

export type Page = 'chat' | 'memory' | 'prompts' | 'personas' | 'files' | 'tools' | 'tasks' | 'jobs' | 'usage' | 'settings';

const LINKS: [Page, string][] = [['memory', 'Mémoire'], ['prompts', 'Prompts'], ['personas', 'Personas'], ['files', 'Fichiers'], ['tools', 'Outils'], ['tasks', 'Tâches'], ['jobs', 'Planifiées'], ['usage', 'Consommation'], ['settings', 'Réglages']];

type Props = {
  convs: Conversation[]; jobConvs: Conversation[]; activeId: string | null; page: Page; navOpen: boolean;
  onNew(): void; onGoal(prompt: string): void; onSelect(id: string): void; onPage(p: Page): void;
  /** Resolves once the main list is refreshed (errors are reported by the caller). */
  onUpdate(id: string, patch: api.ConversationPatch): Promise<void>; onDelete(id: string): void;
};

export function Sidebar({ convs, jobConvs, activeId, page, navOpen, onNew, onGoal, onSelect, onPage, onUpdate, onDelete }: Props) {
  const asideRef = useRef<HTMLElement>(null);
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [renameText, setRenameText] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useTheme();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [archives, setArchives] = useState<Conversation[] | null>(null); // null: archive view closed
  const [archivesLoading, setArchivesLoading] = useState(false);
  const [archivesError, setArchivesError] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [goalText, setGoalText] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  const loadArchives = async () => {
    setArchivesLoading(true);
    setArchivesError(false);
    try { setArchives(await api.listConversations('chat', true)); }
    catch { setArchives([]); setArchivesError(true); }
    finally { setArchivesLoading(false); }
  };
  const update = (id: string, patch: api.ConversationPatch) => onUpdate(id, patch).then(() => { if (archives) void loadArchives(); });
  useEffect(() => {
    if (!navOpen) return;
    const aside = asideRef.current;
    if (!aside) return;
    const focusable = () => Array.from(aside.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((el) => el.getAttribute('aria-hidden') !== 'true');
    focusable()[0]?.focus();
    const trapFocus = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (!items.length) { event.preventDefault(); return; }
      const first = items[0], last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !aside.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !aside.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    };
    document.addEventListener('keydown', trapFocus);
    return () => document.removeEventListener('keydown', trapFocus);
  }, [navOpen]);

  useEffect(() => {
    if (!q.trim()) { setHits(null); return; }
    const ac = new AbortController();
    const t = setTimeout(() => api.search(q, ac.signal).then(setHits).catch(() => {}), 200); // debounce typing
    return () => { clearTimeout(t); ac.abort(); };
  }, [q]);

  return (
    <aside ref={asideRef} id="app-sidebar" className={"sidebar" + (collapsed ? " collapsed" : "")}>
      <div className="brand"><span className="brand-mark" aria-hidden="true">m</span>{!collapsed && <span className="brand-name">MarionIA</span>}<button type="button" className="sidebar-collapse icon-btn" aria-label="Réduire ou développer la barre latérale" onClick={() => setCollapsed(!collapsed)}>{collapsed ? "›" : "‹"}</button></div>
      <button className="new-btn" onClick={onNew}>+ Nouvelle conversation</button>
      {!collapsed && <input className="search" type="search" value={q} placeholder="Rechercher…" aria-label="Rechercher dans les conversations"
        onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); }} />}
      {q.trim() ? (
        <nav className="conv-list" aria-label="Résultats de recherche" aria-busy={hits === null}>
          {hits === null && <p className="search-empty" role="status">Recherche en cours…</p>}
          {hits?.length === 0 && <p className="search-empty">Aucun résultat</p>}
          {hits?.map(({ conversation: c, snippet }) => (
            <button key={c.id} className={'hit' + (c.id === activeId && page === 'chat' ? ' active' : '')} onClick={() => onSelect(c.id)}>
              <strong>{c.title ?? 'Nouvelle conversation'}</strong>
              {snippet && <span>{snippetParts(snippet).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}</span>}
            </button>
          ))}
        </nav>
      ) : <nav className="conv-list" id="conversation-list" aria-label={archives ? 'Conversations archivées' : 'Conversations'} aria-busy={archivesLoading}>
        {archivesLoading && <p className="search-empty" role="status">Chargement des archives…</p>}
        {archivesError && <p className="search-empty" role="alert">Impossible de charger les archives. Réessayez.</p>}
        {archives && !archivesLoading && !archivesError && <p className="search-empty">{archives.length ? 'Conversations archivées' : 'Aucune conversation archivée'}</p>}
        {(archives ?? convs).map((c) => (
          <div key={c.id} className={'conv' + (c.id === activeId && page === 'chat' ? ' active' : '') + (c.pinned && !archives ? ' pinned' : '')}>
            <button className="conv-title" onClick={() => onSelect(c.id)} title={c.title ?? 'Nouvelle conversation'}>
              {c.title ?? 'Nouvelle conversation'}
            </button>
            <button type="button" className="icon-btn conv-rename" aria-label="Renommer la conversation" title="Renommer"
              onClick={() => { setRenameTarget(c); setRenameText(c.title ?? ''); }}>✎</button>
            {!archives && (
              <button className="icon-btn conv-pin" aria-pressed={c.pinned} aria-label={c.pinned ? 'Désépingler' : 'Épingler'} title={c.pinned ? 'Désépingler' : 'Épingler'}
                onClick={() => void update(c.id, { pinned: !c.pinned })}>📌</button>
            )}
            <button className="icon-btn conv-archive" aria-label={archives ? 'Désarchiver' : 'Archiver'} title={archives ? 'Désarchiver' : 'Archiver'}
              onClick={() => void update(c.id, { archived: !archives })}>{archives ? '↩' : '📦'}</button>
            <button className="icon-btn conv-del" aria-label="Supprimer la conversation"
              onClick={() => setDeleteTarget(c)}>×</button>
          </div>
        ))}
      </nav>}
      {!q.trim() && !collapsed && (
        <button className="archives-toggle" aria-pressed={!!archives} aria-expanded={!!archives} aria-controls="conversation-list" onClick={() => (archives ? setArchives(null) : void loadArchives())}>
          {archives ? '← Conversations' : '📦 Archives'}
        </button>
      )}
      {!collapsed && <button className="new-btn goal-btn" onClick={() => { setGoalText(''); setGoalOpen(true); }}>Objectif autonome</button>}
      {jobConvs.length > 0 && !collapsed && (
        <nav className="conv-list" aria-label="Exécutions autonomes">
          <small className="muted">Exécutions autonomes</small>
          {jobConvs.map((c) => (
            <div key={c.id} className={'conv' + (c.id === activeId && page === 'chat' ? ' active' : '')}>
              <button className="conv-title" onClick={() => onSelect(c.id)}>{c.title ?? 'Exécution'}</button>
            </div>
          ))}
        </nav>
      )}
      <nav className="page-links" aria-label="Pages">
        {LINKS.map(([p, label], i) => (
          <button key={p} className={p === page ? 'active' : ''} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)} title={collapsed ? label : undefined}><span className="nav-glyph" aria-hidden="true">{['◈','✧','◎','▤','⌘','✓','◷','◫','⚙'][i]}</span>{!collapsed && <span>{label}</span>}</button>
        ))}
        <button onClick={() => setTheme(NEXT_THEME[theme])} aria-label={`Thème : ${THEME_LABEL[theme]}. Cliquer pour changer`}>
          {theme === 'light' ? '☀' : theme === 'dark' ? '☾' : '◐'} Thème : {THEME_LABEL[theme]}
        </button>
      </nav>
      <Dialog open={goalOpen} title="Lancer un objectif autonome" description="Décris le résultat attendu. Marion exécutera cette tâche et te notifiera à la fin." onClose={() => setGoalOpen(false)} actions={<><button type="button" className="secondary" onClick={() => setGoalOpen(false)}>Annuler</button><button type="button" className="primary" disabled={!goalText.trim()} onClick={() => { const value = goalText.trim(); setGoalOpen(false); onGoal(value); }}>Lancer l’objectif</button></>}>
        <textarea rows={4} value={goalText} onChange={(e) => setGoalText(e.target.value)} placeholder="Décris ton objectif…" />
      </Dialog>
      <Dialog open={!!renameTarget} title="Renommer la conversation" description="Donne un titre clair pour retrouver cette conversation plus facilement." onClose={() => setRenameTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setRenameTarget(null)}>Annuler</button><button type="button" className="primary" disabled={!renameText.trim()} onClick={() => { if (renameTarget && renameText.trim() !== renameTarget.title) void update(renameTarget.id, { title: renameText.trim() }); setRenameTarget(null); }}>Enregistrer</button></>}>
        <label className="dialog-field">Titre de la conversation<input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (renameTarget && renameText.trim()) void update(renameTarget.id, { title: renameText.trim() }); setRenameTarget(null); } }} /></label>
      </Dialog>
      <Dialog open={!!deleteTarget} title="Supprimer cette conversation" description="Cette action est définitive." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) { onDelete(deleteTarget.id); if (archives) setArchives(archives.filter((x) => x.id !== deleteTarget.id)); } setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer « {deleteTarget?.title ?? 'Nouvelle conversation'} » ?</p>
      </Dialog>
    </aside>
  );
}
