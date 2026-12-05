import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Conversation } from '../../../server/src/types.ts';
import type { SearchHit } from '../../../server/src/conversations.ts';
import * as api from '../api.ts';
import { snippetParts } from '../search.ts';
import { useTheme, type Theme } from '../hooks/useTheme.ts';
import { Dialog } from './Dialog.tsx';
import { Menu } from './Menu.tsx';
import {
  IconArchive, IconBrain, IconChart, IconCheck, IconCheckSquare, IconChevronDown, IconClock, IconEdit, IconFolder, IconList,
  IconMonitor, IconMoon, IconMore, IconNewChat, IconPin, IconSearch, IconSettings, IconSidebar, IconSpark, IconSun, IconTarget,
  IconSend, IconTool, IconTrash, IconUnarchive, IconUsers, Logo,
} from './Icons.tsx';

const THEME_LABEL: Record<Theme, string> = { auto: 'Auto', light: 'Clair', dark: 'Sombre' };

export type Page = 'chat' | 'memory' | 'prompts' | 'personas' | 'files' | 'tools' | 'tasks' | 'jobs' | 'usage' | 'settings';

const LINKS: [Page, string, ReactNode][] = [
  ['memory', 'Mémoire', <IconBrain />], ['prompts', 'Prompts', <IconSpark />], ['personas', 'Personas', <IconUsers />],
  ['files', 'Fichiers', <IconFolder />], ['tools', 'Outils', <IconTool />], ['tasks', 'Tâches', <IconCheckSquare />],
  ['jobs', 'Planifiées', <IconClock />], ['usage', 'Consommation', <IconChart />], ['settings', 'Réglages', <IconSettings />],
];

type Props = {
  convs: Conversation[]; jobConvs: Conversation[]; activeId: string | null; page: Page; navOpen: boolean;
  onNew(): void; onGoal(prompt: string): void; onSelect(id: string): void; onPage(p: Page): void;
  /** Resolves once the main list is refreshed (errors are reported by the caller). */
  onUpdate(id: string, patch: api.ConversationPatch): Promise<void>; onDelete(id: string): void;
};

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function Sidebar({ convs, jobConvs, activeId, page, navOpen, onNew, onGoal, onSelect, onPage, onUpdate, onDelete }: Props) {
  const asideRef = useRef<HTMLElement>(null);
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [renameText, setRenameText] = useState('');
  const [collapsed, setCollapsed] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(true);
  const [theme, setTheme] = useTheme();
  const [searchOpen, setSearchOpen] = useState(false);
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
      if (event.key !== 'Tab' || document.querySelector('.modal-backdrop')) return;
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

  // Ctrl/⌘ + K opens the search palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const openSearch = () => { setQ(''); setSearchOpen(true); };
  const pickResult = (id: string) => { setSearchOpen(false); setQ(''); onSelect(id); };

  const list = archives ?? convs;
  const pinned = archives ? [] : list.filter((c) => c.pinned);
  const recent = archives ? list : list.filter((c) => !c.pinned);

  const convRow = (c: Conversation, i: number) => {
    const active = c.id === activeId && page === 'chat';
    return (
      <div key={c.id} className={'conv' + (active ? ' active' : '') + (c.pinned && !archives ? ' pinned' : '')} style={{ '--i': Math.min(i, 14) } as CSSProperties}>
        <button className="conv-title" onClick={() => onSelect(c.id)} title={c.title ?? 'Nouvelle conversation'} aria-current={active ? 'page' : undefined}>
          {c.channel === 'telegram' && <IconSend size={13} className="conv-channel" role="img" aria-hidden={false} aria-label="Telegram" />}{c.title ?? 'Nouvelle conversation'}
        </button>
        <Menu label={`Actions pour « ${c.title ?? 'Nouvelle conversation'} »`} trigger={<IconMore size={16} />} triggerClassName="icon-btn conv-more"
          items={[
            { label: 'Renommer', icon: <IconEdit size={16} />, onSelect: () => { setRenameTarget(c); setRenameText(c.title ?? ''); } },
            ...(!archives ? [{ label: c.pinned ? 'Désépingler' : 'Épingler', icon: <IconPin size={16} />, onSelect: () => void update(c.id, { pinned: !c.pinned }) }] : []),
            { label: archives ? 'Désarchiver' : 'Archiver', icon: archives ? <IconUnarchive size={16} /> : <IconArchive size={16} />, onSelect: () => void update(c.id, { archived: !archives }) },
            'separator',
            { label: 'Supprimer', icon: <IconTrash size={16} />, danger: true, onSelect: () => setDeleteTarget(c) },
          ]} />
      </div>
    );
  };

  return (
    <aside ref={asideRef} id="app-sidebar" className={'sidebar' + (collapsed ? ' collapsed' : '')}>
      <div className="brand">
        <button type="button" className="brand-home" onClick={onNew} aria-label="MarionIA — nouvelle conversation" tabIndex={collapsed ? -1 : 0}>
          <Logo size={26} />{!collapsed && <span className="brand-name">MarionIA</span>}
        </button>
        <button type="button" className="sidebar-collapse icon-btn" aria-label={collapsed ? 'Développer la barre latérale' : 'Réduire la barre latérale'}
          title={collapsed ? 'Développer' : 'Réduire'} onClick={() => setCollapsed(!collapsed)}><IconSidebar /></button>
      </div>

      <div className="sb-actions">
        <button className="new-btn sb-item" onClick={onNew} title={collapsed ? 'Nouvelle conversation' : undefined}>
          <span className="sb-icon"><IconNewChat /></span>{!collapsed && <span>Nouvelle conversation</span>}
        </button>
        <button className="sb-item" onClick={openSearch} aria-haspopup="dialog" title={collapsed ? 'Rechercher' : undefined}>
          <span className="sb-icon"><IconSearch /></span>{!collapsed && <><span>Rechercher</span><kbd className="sb-kbd">{isMac ? '⌘' : 'Ctrl'} K</kbd></>}
        </button>
        <button className="sb-item goal-btn" onClick={() => { setGoalText(''); setGoalOpen(true); }} aria-haspopup="dialog" title={collapsed ? 'Objectif autonome' : undefined}>
          <span className="sb-icon"><IconTarget /></span>{!collapsed && <span>Objectif autonome</span>}
        </button>
      </div>

      <nav className={'page-links' + (workspaceOpen || collapsed ? '' : ' folded')} aria-label="Pages">
        {!collapsed && (
          <button type="button" className="sb-label sb-fold" aria-expanded={workspaceOpen} onClick={() => setWorkspaceOpen(!workspaceOpen)}>
            Espace de travail <IconChevronDown size={14} />
          </button>
        )}
        <div className="page-links-list">
          <div>
            {LINKS.map(([p, label, icon]) => (
              <button key={p} className={'sb-item' + (p === page ? ' active' : '')} aria-current={p === page ? 'page' : undefined} onClick={() => onPage(p)}
                title={collapsed ? label : undefined} tabIndex={!workspaceOpen && !collapsed ? -1 : undefined}>
                <span className="sb-icon nav-glyph" aria-hidden="true">{icon}</span>{!collapsed && <span>{label}</span>}
              </button>
            ))}
          </div>
        </div>
      </nav>

      {!collapsed && (
        <div className="sb-scroll">
          <nav className="conv-list" id="conversation-list" aria-label={archives ? 'Conversations archivées' : 'Conversations'} aria-busy={archivesLoading}>
            {archivesLoading && <p className="search-empty" role="status"><span className="spinner" aria-hidden /> Chargement des archives…</p>}
            {archivesError && <p className="search-empty" role="alert">Impossible de charger les archives. Réessayez.</p>}
            {archives && !archivesLoading && !archivesError && <p className="sb-label">{archives.length ? 'Conversations archivées' : 'Aucune conversation archivée'}</p>}
            {pinned.length > 0 && <><p className="sb-label"><IconPin size={12} /> Épinglées</p>{pinned.map(convRow)}</>}
            {!archives && recent.length > 0 && <p className="sb-label">Récentes</p>}
            {recent.map((c, i) => convRow(c, i + pinned.length))}
          </nav>
          {jobConvs.length > 0 && (
            <nav className="conv-list" aria-label="Exécutions autonomes">
              <p className="sb-label">Exécutions autonomes</p>
              {jobConvs.map((c) => (
                <div key={c.id} className={'conv job' + (c.id === activeId && page === 'chat' ? ' active' : '')}>
                  <button className="conv-title" onClick={() => onSelect(c.id)}><IconTarget size={14} /> {c.title ?? 'Exécution'}</button>
                </div>
              ))}
            </nav>
          )}
        </div>
      )}
      {collapsed && <div className="sb-spacer" />}

      <div className="sb-foot">
        {!collapsed && (
          <button className="sb-item archives-toggle" aria-pressed={!!archives} aria-expanded={!!archives} aria-controls="conversation-list" onClick={() => (archives ? setArchives(null) : void loadArchives())}>
            <span className="sb-icon">{archives ? <IconList /> : <IconArchive />}</span><span>{archives ? 'Conversations' : 'Archives'}</span>
          </button>
        )}
        <Menu label={`Thème : ${THEME_LABEL[theme]}. Changer le thème`} placement="top-start" className="theme-menu"
          triggerClassName={'sb-item theme-btn'}
          trigger={<><span className="sb-icon">{theme === 'light' ? <IconSun /> : theme === 'dark' ? <IconMoon /> : <IconMonitor />}</span>{!collapsed && <span>Thème : {THEME_LABEL[theme]}</span>}</>}
          items={(['auto', 'light', 'dark'] as Theme[]).map((t) => ({
            label: THEME_LABEL[t] + (t === 'auto' ? ' (système)' : ''),
            icon: theme === t ? <IconCheck size={16} /> : t === 'light' ? <IconSun size={16} /> : t === 'dark' ? <IconMoon size={16} /> : <IconMonitor size={16} />,
            onSelect: () => setTheme(t),
          }))} />
      </div>

      <Dialog open={searchOpen} size="lg" title="Rechercher" description="Retrouve un message ou une conversation." onClose={() => { setSearchOpen(false); setQ(''); }}>
        <div className="palette">
          <label className="palette-input">
            <IconSearch />
            <input autoFocus type="search" value={q} placeholder="Rechercher dans les conversations…" aria-label="Rechercher dans les conversations"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { const first = (q.trim() ? hits?.[0]?.conversation.id : convs[0]?.id); if (first) { e.preventDefault(); pickResult(first); } } }} />
          </label>
          <div className="palette-results" aria-live="polite" aria-busy={!!q.trim() && hits === null}>
            {q.trim() ? (
              <>
                {hits === null && <p className="search-empty" role="status"><span className="spinner" aria-hidden /> Recherche en cours…</p>}
                {hits?.length === 0 && <p className="search-empty">Aucun résultat pour « {q.trim()} »</p>}
                {hits?.map(({ conversation: c, snippet }, i) => (
                  <button key={c.id} className={'hit' + (c.id === activeId && page === 'chat' ? ' active' : '')} style={{ '--i': i } as CSSProperties} onClick={() => pickResult(c.id)}>
                    <strong>{c.title ?? 'Nouvelle conversation'}</strong>
                    {snippet && <span>{snippetParts(snippet).map((p, j) => (p.hit ? <mark key={j}>{p.text}</mark> : p.text))}</span>}
                  </button>
                ))}
              </>
            ) : (
              <>
                <p className="sb-label">Conversations récentes</p>
                {convs.slice(0, 8).map((c, i) => (
                  <button key={c.id} className={'hit' + (c.id === activeId && page === 'chat' ? ' active' : '')} style={{ '--i': i } as CSSProperties} onClick={() => pickResult(c.id)}>
                    <strong>{c.title ?? 'Nouvelle conversation'}</strong>
                  </button>
                ))}
                {convs.length === 0 && <p className="search-empty">Aucune conversation pour l’instant.</p>}
              </>
            )}
          </div>
          <div className="picker-hint"><kbd>Entrée</kbd> ouvrir le premier résultat <kbd>Échap</kbd> fermer</div>
        </div>
      </Dialog>
      <Dialog open={goalOpen} title="Lancer un objectif autonome" description="Décris le résultat attendu. Marion exécutera cette tâche et te notifiera à la fin." onClose={() => setGoalOpen(false)} actions={<><button type="button" className="secondary" onClick={() => setGoalOpen(false)}>Annuler</button><button type="button" className="primary" disabled={!goalText.trim()} onClick={() => { const value = goalText.trim(); setGoalOpen(false); onGoal(value); }}>Lancer l’objectif</button></>}>
        <textarea autoFocus rows={4} value={goalText} onChange={(e) => setGoalText(e.target.value)} placeholder="Ex. Fais une veille des nouveautés React de la semaine et résume-les en 5 points…" />
      </Dialog>
      <Dialog open={!!renameTarget} size="sm" title="Renommer la conversation" description="Donne un titre clair pour retrouver cette conversation plus facilement." onClose={() => setRenameTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setRenameTarget(null)}>Annuler</button><button type="button" className="primary" disabled={!renameText.trim()} onClick={() => { if (renameTarget && renameText.trim() !== renameTarget.title) void update(renameTarget.id, { title: renameText.trim() }); setRenameTarget(null); }}>Enregistrer</button></>}>
        <label className="dialog-field">Titre de la conversation<input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (renameTarget && renameText.trim()) void update(renameTarget.id, { title: renameText.trim() }); setRenameTarget(null); } }} /></label>
      </Dialog>
      <Dialog open={!!deleteTarget} size="sm" title="Supprimer cette conversation" description="Cette action est définitive." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) { onDelete(deleteTarget.id); if (archives) setArchives(archives.filter((x) => x.id !== deleteTarget.id)); } setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer « {deleteTarget?.title ?? 'Nouvelle conversation'} » ?</p>
      </Dialog>
    </aside>
  );
}
