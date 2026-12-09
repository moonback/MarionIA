import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Conversation, Label } from '../../../server/src/types.ts';
import type { SearchHit } from '../../../server/src/conversations.ts';
import * as api from '../api.ts';
import { LABELS, labelInfo } from '../labels.ts';
import { snippetParts } from '../search.ts';
import { useTheme, type Theme } from '../hooks/useTheme.ts';
import { Dialog } from './Dialog.tsx';
import { Menu } from './Menu.tsx';
import {
  IconArchive, IconBrain, IconChart, IconCheck, IconFile, IconHome, IconCheckSquare, IconClock, IconEdit, IconFolder, IconList,
  IconMonitor, IconMoon, IconMore, IconNewChat, IconPin, IconSearch, IconSettings, IconSidebar, IconSliders, IconSpark, IconSun, IconTarget,
  IconSend, IconTool, IconTrash, IconUnarchive, IconUsers, Logo,
} from './Icons.tsx';

const THEME_LABEL: Record<Theme, string> = { auto: 'Auto', light: 'Clair', dark: 'Sombre' };
const COLLAPSE_KEY = 'marion.sidebar.collapsed';

export type Page = 'home' | 'chat' | 'browser' | 'memory' | 'prompts' | 'personas' | 'files' | 'tools' | 'tasks' | 'jobs' | 'activity' | 'usage' | 'settings' | 'projects' | 'agents' | 'autonomy' | 'self-improvement';

/** Every page, for the "Plus de pages" menu. */
const LINKS: [Page, string, ReactNode][] = [
  ['home', 'Accueil', <IconHome />],
  ['projects', 'Projets', <IconFolder />],
  ['agents', 'Équipes d’agents', <IconUsers />],
  ['autonomy', 'Autonomie', <IconTarget />],
  ['self-improvement', 'Auto-amélioration', <IconSpark />],
  ['browser', 'Navigateur', <IconMonitor />],
  ['memory', 'Mémoire', <IconBrain />], ['prompts', 'Prompts', <IconSpark />], ['personas', 'Personas', <IconSliders />],
  ['files', 'Fichiers', <IconFile />], ['tools', 'Outils', <IconTool />], ['tasks', 'Tâches', <IconCheckSquare />],
  ['activity', 'Activité', <IconList />], ['usage', 'Consommation', <IconChart />], ['settings', 'Réglages', <IconSettings />],
];
/** Pages shown directly in the sidebar; the rest live in the "Plus de pages" menu. */
const MAIN_PAGES: Page[] = ['home', 'projects', 'agents', 'autonomy', 'jobs'];

type Props = {
  convs: Conversation[]; jobConvs: Conversation[]; activeId: string | null; page: Page; navOpen: boolean;
  /** Conversations whose answer is still being generated. */
  runningIds: string[];
  /** Ids of scheduled objectives running right now (their conversations can be cancelled). */
  runningJobIds: number[];
  /** Deletes a finished objective with all its runs. */
  onDeleteObjective(jobId: number): void;
  onNew(): void; onGoal(prompt: string): void; onSelect(id: string): void; onPage(p: Page): void;
  /** Resolves once the main list is refreshed (errors are reported by the caller). */
  onUpdate(id: string, patch: api.ConversationPatch): Promise<void>; onDelete(id: string): void;
};

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

function readCollapsed(): boolean {
  try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}

export function Sidebar({ convs, jobConvs, activeId, page, navOpen, runningIds, runningJobIds, onDeleteObjective, onNew, onGoal, onSelect, onPage, onUpdate, onDelete }: Props) {
  const asideRef = useRef<HTMLElement>(null);
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [renameText, setRenameText] = useState('');
  // Persisted like the theme. On small screens the drawer ignores it (labels stay visible there).
  const [collapsed, setCollapsedState] = useState(readCollapsed);
  const setCollapsed = (value: boolean) => {
    setCollapsedState(value);
    try { localStorage.setItem(COLLAPSE_KEY, value ? '1' : '0'); } catch { /* storage unavailable */ }
  };
  const [theme, setTheme] = useTheme();
  const [searchOpen, setSearchOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [archives, setArchives] = useState<Conversation[] | null>(null); // null: archive view closed
  const [archivesLoading, setArchivesLoading] = useState(false);
  const [archivesError, setArchivesError] = useState(false);
  const [goalOpen, setGoalOpen] = useState(false);
  const [jobsOpen, setJobsOpen] = useState(false); // objectifs autonomes : repliés par défaut
  const [goalText, setGoalText] = useState('');
  const [goalIdea, setGoalIdea] = useState('');
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalError, setGoalError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  const [objectiveTarget, setObjectiveTarget] = useState<Conversation | null>(null);
  const [organizeTarget, setOrganizeTarget] = useState<Conversation | null>(null);
  const [folderText, setFolderText] = useState('');
  const [labelChoice, setLabelChoice] = useState<Label | null>(null);
  const runningSet = useMemo(() => new Set(runningIds), [runningIds]);
  const generateGoal = async () => {
    setGoalBusy(true);
    setGoalError('');
    try { setGoalText((await api.generateJobPrompt(goalIdea.trim())).prompt); }
    catch (e) { setGoalError(e instanceof Error ? e.message : 'Génération impossible.'); }
    finally { setGoalBusy(false); }
  };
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
  const openGoal = () => { setGoalText(''); setGoalIdea(''); setGoalError(''); setGoalOpen(true); };

  // Recent conversations with a folder are listed under the folder's name; the others stay under "Récentes".
  const { pinned, loose, folderNames, byFolder } = useMemo(() => {
    const list = archives ?? convs;
    const pinned = archives ? [] : list.filter((c) => c.pinned);
    const recent = archives ? list : list.filter((c) => !c.pinned);
    const loose = recent.filter((c) => !c.folder || archives);
    const folderNames = [...new Set(convs.map((c) => c.folder).filter((f): f is string => !!f))].sort((a, b) => a.localeCompare(b, 'fr'));
    const byFolder = new Map<string, Conversation[]>();
    for (const c of recent) if (c.folder) byFolder.set(c.folder, [...(byFolder.get(c.folder) ?? []), c]);
    return { pinned, loose, folderNames, byFolder };
  }, [convs, archives]);

  const saveOrganize = () => {
    const c = organizeTarget;
    if (!c) return;
    const folder = folderText.trim();
    void update(c.id, { folder: folder || null, label: labelChoice });
    setOrganizeTarget(null);
  };

  const navItem = (p: Page, label: string, icon: ReactNode) => (
    <button key={p} className={'sb-item' + (page === p ? ' active' : '')} onClick={() => onPage(p)} title={collapsed ? label : undefined} aria-current={page === p ? 'page' : undefined}>
      <span className="sb-icon">{icon}</span><span className="sb-text">{label}</span>
    </button>
  );

  const convRow = (c: Conversation, i: number) => {
    const active = c.id === activeId && page === 'chat';
    return (
      <div key={c.id} className={'conv' + (active ? ' active' : '') + (c.pinned && !archives ? ' pinned' : '')} style={{ '--i': Math.min(i, 14) } as CSSProperties}>
        <button className="conv-title" onClick={() => onSelect(c.id)} title={c.summary ? `${c.title ?? 'Nouvelle conversation'}
${c.summary}` : c.title ?? 'Nouvelle conversation'} aria-current={active ? 'page' : undefined}>
          {c.label && <span className="conv-dot" role="img" aria-label={`Étiquette ${labelInfo(c.label).name}`} style={{ background: labelInfo(c.label).color }} />}
          {runningSet.has(c.id) && <span className="spinner conv-running" role="img" aria-label="Réponse en cours" title="Réponse en cours" />}
          {c.channel === 'telegram' && <IconSend size={13} className="conv-channel" role="img" aria-hidden={false} aria-label="Telegram" />}{c.title ?? 'Nouvelle conversation'}
        </button>
        <Menu label={`Actions pour « ${c.title ?? 'Nouvelle conversation'} »`} trigger={<IconMore size={16} />} triggerClassName="icon-btn conv-more"
          items={[
            { label: 'Renommer', icon: <IconEdit size={16} />, onSelect: () => { setRenameTarget(c); setRenameText(c.title ?? ''); } },
            { label: 'Classer…', icon: <IconFolder size={16} />, onSelect: () => { setOrganizeTarget(c); setFolderText(c.folder ?? ''); setLabelChoice(c.label); } },
            ...(!archives ? [{ label: c.pinned ? 'Désépingler' : 'Épingler', icon: <IconPin size={16} />, onSelect: () => void update(c.id, { pinned: !c.pinned }) }] : []),
            { label: archives ? 'Désarchiver' : 'Archiver', icon: archives ? <IconUnarchive size={16} /> : <IconArchive size={16} />, onSelect: () => void update(c.id, { archived: !archives }) },
            'separator',
            { label: 'Supprimer', icon: <IconTrash size={16} />, danger: true, onSelect: () => setDeleteTarget(c) },
          ]} />
      </div>
    );
  };

  const moreActive = !['chat', 'settings', ...MAIN_PAGES].includes(page);

  return (
    <aside ref={asideRef} id="app-sidebar" className={'sidebar' + (collapsed ? ' collapsed' : '')}>
      <div className="brand">
        <button type="button" className="brand-home" onClick={() => onPage('home')} aria-label="MarionIA — accueil">
          <Logo size={26} /><span className="brand-name">MarionIA</span>
        </button>
        <button type="button" className="sidebar-collapse icon-btn" aria-label={collapsed ? 'Développer la barre latérale' : 'Réduire la barre latérale'}
          title={collapsed ? 'Développer' : 'Réduire'} aria-expanded={!collapsed} aria-controls="app-sidebar" onClick={() => setCollapsed(!collapsed)}><IconSidebar /></button>
      </div>

      <div className="sb-actions">
        <button className="sb-new" onClick={onNew} title={collapsed ? 'Nouvelle conversation' : undefined}>
          <IconNewChat /><span className="sb-text">Nouvelle conversation</span>
        </button>
        <button className="sb-item" onClick={openSearch} aria-haspopup="dialog" title={collapsed ? 'Rechercher' : undefined}>
          <span className="sb-icon"><IconSearch /></span><span className="sb-text">Rechercher</span><kbd className="sb-kbd">{isMac ? '⌘' : 'Ctrl'} K</kbd>
        </button>
      </div>

      <nav className="sb-nav" aria-label="Navigation">
        {navItem('home', 'Accueil', <IconHome />)}
        {navItem('projects', 'Projets', <IconFolder />)}
        {navItem('agents', 'Équipes d’agents', <IconUsers />)}
        {navItem('autonomy', 'Autonomie', <IconTarget />)}
        <button className="sb-item" onClick={openGoal} title={collapsed ? 'Objectif autonome' : undefined}>
          <span className="sb-icon"><IconTarget /></span><span className="sb-text">Objectif autonome</span>
        </button>
        {navItem('jobs', 'Tâches planifiées', <IconClock />)}
      </nav>

      <div className="sb-scroll">
        <nav className="conv-list" id="conversation-list" aria-label={archives ? 'Conversations archivées' : 'Conversations'} aria-busy={archivesLoading}>
          {archivesLoading && <p className="search-empty" role="status"><span className="spinner" aria-hidden /> Chargement des archives…</p>}
          {archivesError && <p className="search-empty" role="alert">Impossible de charger les archives. Réessayez.</p>}
          {archives && <button className="sb-item" onClick={() => setArchives(null)}><span className="sb-icon"><IconList /></span><span>Retour aux conversations</span></button>}
          {archives && !archivesLoading && !archivesError && <p className="sb-label">{archives.length ? 'Conversations archivées' : 'Aucune conversation archivée'}</p>}
          {!archives && convs.length === 0 && <p className="search-empty">Aucune conversation pour l’instant.</p>}
          {pinned.length > 0 && <><p className="sb-label"><IconPin size={12} /> Épinglées</p>{pinned.map(convRow)}</>}
          {!archives && loose.length > 0 && <p className="sb-label">Récentes</p>}
          {loose.map((c, i) => convRow(c, i + pinned.length))}
          {!archives && folderNames.map((f) => (
            <Fragment key={f}>
              <p className="sb-label"><IconFolder size={12} /> {f}</p>
              {(byFolder.get(f) ?? []).map((c, i) => convRow(c, i))}
            </Fragment>
          ))}
        </nav>
        {jobConvs.length > 0 && (
          <nav className="conv-list conv-list-jobs" aria-label="Objectifs autonomes">
            <button type="button" className="sb-label sb-toggle" aria-expanded={jobsOpen} aria-controls="job-conv-list" onClick={() => setJobsOpen(!jobsOpen)}>
              <IconTarget size={12} /> Objectifs autonomes <small>({jobConvs.length})</small> <span aria-hidden>{jobsOpen ? '▾' : '▸'}</span>
            </button>
            {jobsOpen && <div id="job-conv-list">{jobConvs.map((c) => (
              <div key={c.id} className={'conv job' + (c.id === activeId && page === 'chat' ? ' active' : '')}>
                <button className="conv-title" onClick={() => onSelect(c.id)} title={c.title ?? 'Objectif'} aria-current={c.id === activeId && page === 'chat' ? 'page' : undefined}>
                  {runningSet.has(c.id) ? <span className="spinner conv-running" role="img" aria-label="Objectif en cours" title="Objectif en cours" /> : <IconTarget size={13} />}
                  {' '}{c.title ?? 'Objectif'}
                </button>
                {c.jobId != null && runningJobIds.includes(c.jobId) ? (
                  <button type="button" className="conv-cancel" aria-label={`Annuler l’objectif « ${c.title ?? 'Objectif'} »`} title="Annuler l’objectif"
                    onClick={() => void api.cancelJob(c.jobId!).catch(() => {})}>Annuler</button>
                ) : c.jobId != null && (
                  <button type="button" className="icon-btn conv-delete" aria-label={`Supprimer l’objectif « ${c.title ?? 'Objectif'} »`} title="Supprimer l’objectif"
                    onClick={() => setObjectiveTarget(c)}><IconTrash size={14} /></button>
                )}
              </div>
            ))}</div>}
          </nav>
        )}
      </div>

      <div className="sb-foot">
        <button type="button" className={'icon-btn sb-tool' + (archives ? ' active' : '')} aria-pressed={!!archives}
          aria-label={archives ? 'Retour aux conversations' : 'Afficher les archives'} title={archives ? 'Retour aux conversations' : 'Archives'}
          onClick={() => (archives ? setArchives(null) : void loadArchives())}>
          <IconArchive />
        </button>
        <Menu label="Plus de pages" placement="top-start" triggerClassName={'icon-btn sb-tool' + (moreActive ? ' active' : '')}
          trigger={<IconMore />}
          items={LINKS.map(([p, label, icon]) => ({ label, icon: p === page ? <IconCheck size={16} /> : icon, onSelect: () => onPage(p) }))} />
        <Menu label={`Thème : ${THEME_LABEL[theme]}. Changer le thème`} placement="top-start" className="theme-menu"
          triggerClassName="icon-btn sb-tool"
          trigger={theme === 'light' ? <IconSun /> : theme === 'dark' ? <IconMoon /> : <IconMonitor />}
          items={(['auto', 'light', 'dark'] as Theme[]).map((t) => ({
            label: THEME_LABEL[t] + (t === 'auto' ? ' (système)' : ''),
            icon: theme === t ? <IconCheck size={16} /> : t === 'light' ? <IconSun size={16} /> : t === 'dark' ? <IconMoon size={16} /> : <IconMonitor size={16} />,
            onSelect: () => setTheme(t),
          }))} />
        <button type="button" className={'icon-btn sb-tool' + (page === 'settings' ? ' active' : '')} aria-label="Réglages" title="Réglages"
          aria-current={page === 'settings' ? 'page' : undefined} onClick={() => onPage('settings')}>
          <IconSettings />
        </button>
      </div>

      <Dialog open={!!organizeTarget} title="Classer la conversation" description={organizeTarget?.title ?? 'Nouvelle conversation'} onClose={() => setOrganizeTarget(null)}
        actions={<><button type="button" className="secondary" onClick={() => setOrganizeTarget(null)}>Annuler</button><button type="button" className="primary" onClick={saveOrganize}>Enregistrer</button></>}>
        <label className="dialog-field">Dossier (vide pour aucun)
          <input value={folderText} list="folder-options" maxLength={60} placeholder="ex. Projet Alpha" onChange={(e) => setFolderText(e.target.value)} />
        </label>
        <datalist id="folder-options">{folderNames.map((f) => <option key={f} value={f} />)}</datalist>
        <fieldset className="label-picker"><legend>Étiquette</legend>
          <button type="button" className="label-choice" aria-pressed={labelChoice === null} onClick={() => setLabelChoice(null)}>Aucune</button>
          {LABELS.map((l) => (
            <button key={l.key} type="button" className="label-choice" aria-pressed={labelChoice === l.key} aria-label={l.name} title={l.name} onClick={() => setLabelChoice(l.key)}>
              <span className="conv-dot" aria-hidden style={{ background: l.color }} />
            </button>
          ))}
        </fieldset>
      </Dialog>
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
        <label className="dialog-field">Une phrase suffit (optionnel)
          <input value={goalIdea} maxLength={1000} disabled={goalBusy} onChange={(e) => setGoalIdea(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void generateGoal(); } }} placeholder="Ex. Suis les nouveautés React chaque semaine" />
        </label>
        <button type="button" className="secondary" disabled={!goalIdea.trim() || goalBusy} onClick={() => void generateGoal()}>{goalBusy ? 'Génération…' : 'Générer avec l’IA'}</button>
        {goalError && <p role="alert">{goalError}</p>}
        <textarea autoFocus rows={4} value={goalText} onChange={(e) => setGoalText(e.target.value)} placeholder="Ex. Fais une veille des nouveautés React de la semaine et résume-les en 5 points…" />
      </Dialog>
      <Dialog open={!!renameTarget} size="sm" title="Renommer la conversation" description="Donne un titre clair pour retrouver cette conversation plus facilement." onClose={() => setRenameTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setRenameTarget(null)}>Annuler</button><button type="button" className="primary" disabled={!renameText.trim()} onClick={() => { if (renameTarget && renameText.trim() !== renameTarget.title) void update(renameTarget.id, { title: renameText.trim() }); setRenameTarget(null); }}>Enregistrer</button></>}>
        <label className="dialog-field">Titre de la conversation<input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (renameTarget && renameText.trim()) void update(renameTarget.id, { title: renameText.trim() }); setRenameTarget(null); } }} /></label>
      </Dialog>
      <Dialog open={!!objectiveTarget} size="sm" title="Supprimer l’objectif" description="Cette action est définitive." onClose={() => setObjectiveTarget(null)}
        actions={<><button type="button" className="secondary" onClick={() => setObjectiveTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (objectiveTarget?.jobId != null) onDeleteObjective(objectiveTarget.jobId); setObjectiveTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer « {objectiveTarget?.title ?? 'Objectif'} » et toutes ses exécutions ?</p>
      </Dialog>
      <Dialog open={!!deleteTarget} size="sm" title="Supprimer cette conversation" description="Cette action est définitive." onClose={() => setDeleteTarget(null)} actions={<><button type="button" className="secondary" onClick={() => setDeleteTarget(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (deleteTarget) { onDelete(deleteTarget.id); if (archives) setArchives(archives.filter((x) => x.id !== deleteTarget.id)); } setDeleteTarget(null); }}>Supprimer</button></>}>
        <p>Supprimer « {deleteTarget?.title ?? 'Nouvelle conversation'} » ?</p>
      </Dialog>
    </aside>
  );
}
