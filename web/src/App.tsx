import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conversation } from '../../server/src/types.ts';
import type { AppNotification } from '../../server/src/events.ts';
import { useEvents } from './hooks/useEvents.ts';
import * as api from './api.ts';
import { Sidebar, type Page } from './components/Sidebar.tsx';
import { ChatView } from './components/ChatView.tsx';
import { MemoryPage } from './pages/Memory.tsx';
import { PromptsPage } from './pages/Prompts.tsx';
import { PersonasPage } from './pages/Personas.tsx';
import { FilesPage } from './pages/Files.tsx';
import { ToolsPage } from './pages/Tools.tsx';
import { TasksPage } from './pages/Tasks.tsx';
import { JobsPage } from './pages/Jobs.tsx';
import { UsagePage } from './pages/Usage.tsx';
import { SettingsPage } from './pages/Settings.tsx';

export function App() {
  const [page, setPage] = useState<Page>('chat');
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [jobConvs, setJobConvs] = useState<Conversation[]>([]);
  const [jobsTick, setJobsTick] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const list = await api.listConversations('chat');
    setConvs(list);
    return list;
  }, []);

  const refreshJobs = useCallback(() => api.listConversations('job').then(setJobConvs).catch(() => {}), []);
  useEffect(() => { void refreshJobs(); }, [refreshJobs]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4000); return () => clearTimeout(t); }, [toast]);

  const create = useCallback(async () => {
    const c = await api.createConversation();
    setConvs((l) => [c, ...l]);
    setActiveId(c.id); setPage('chat'); setNavOpen(false);
  }, []);

  const started = useRef(false); // StrictMode runs effects twice in dev: bootstrap once
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      const list = await refresh();
      if (list.length) setActiveId(list[0].id); else await create();
    })().catch((e) => setError(e.message));
  }, [refresh, create]);

  const [notifs, setNotifs] = useState<AppNotification[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  useEvents((e) => {
    if (e.type === 'job_finished') { void refreshJobs(); setJobsTick((n) => n + 1); return; }
    if (e.type !== 'notification') return;
    setNotifs((l) => [e.notification, ...l]);
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = e.notification;
      const sys = new Notification(n.title, { body: n.body, tag: 'marion-' + n.id });
      sys.onclick = () => { window.focus(); if (n.conversationId) { setActiveId(n.conversationId); setPage('chat'); } };
    }
  }, () => {
    // (re)connect: reload the list and merge by id, so nothing emitted while disconnected is lost or duplicated
    void refreshJobs(); setJobsTick((n) => n + 1);
    api.listNotifications().then((list) => setNotifs((cur) => {
      const ids = new Set(list.map((n) => n.id));
      return [...cur.filter((n) => !ids.has(n.id)), ...list].sort((a, b) => b.id - a.id);
    })).catch((e) => setError(e.message));
  });
  const unread = notifs.filter((n) => !n.read).length;
  const toggleBell = () => {
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
    if (bellOpen && unread) { setNotifs((l) => l.map((n) => ({ ...n, read: true }))); api.markAllNotificationsRead().catch(() => {}); }
    setBellOpen(!bellOpen);
  };

  const guard = (p: Promise<unknown>) => p.catch((e: Error) => setError(e.message));

  return (
    <div className={'app' + (navOpen ? ' nav-open' : '')}>
      <Sidebar
        convs={convs} jobConvs={jobConvs} activeId={activeId} page={page}
        onNew={() => guard(create())}
        onGoal={(g) => guard(api.createJob({ name: g.slice(0, 60), prompt: g, schedule: { type: 'once', at: new Date().toISOString() } }).then(() => setToast('Objectif lancé : le résultat arrivera par notification.')))}
        onSelect={(id) => { setActiveId(id); setPage('chat'); setNavOpen(false); }}
        onPage={(p) => { setPage(p); setNavOpen(false); }}
        onUpdate={(id, patch) => api.updateConversation(id, patch).then(refresh).then(() => {}, (e: Error) => setError(e.message))}
        onDelete={(id) => guard(api.deleteConversation(id).then(async () => {
          const list = await refresh();
          if (id === activeId) { if (list.length) setActiveId(list[0].id); else await create(); }
        }))}
      />
      {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} />}
      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Afficher les conversations" onClick={() => setNavOpen(true)}>☰</button>
          <div className="topbar-brand" aria-label="MarionIA">
            <span className="brand-mark">M</span>
            <span className="brand-name">MARION<span>IA</span></span><span className="brand-edition">WORKSPACE</span>
          </div>
          <nav className="workspace-tabs" aria-label="Navigation principale">
            {(Object.entries(PAGE_LABELS) as [Page, string][]).map(([p, label]) => (
              <button key={p} type="button" className={p === page ? 'active' : ''} aria-current={p === page ? 'page' : undefined}
                onClick={() => { setPage(p); setNavOpen(false); }}>
                <span className="tab-icon" aria-hidden="true">{TAB_ICONS[p]}</span><span>{label}</span>
              </button>
            ))}
          </nav>
          <span className="topbar-title">{page === 'chat' ? convs.find((c) => c.id === activeId)?.title ?? 'Nouvelle conversation' : PAGE_LABELS[page]}</span>
          <div className="topbar-actions">      <div className="bell">
        <button className="icon-btn" aria-label="Notifications" onClick={toggleBell}>
          🔔{unread > 0 && <span className="bell-badge">{unread}</span>}
        </button>
        {bellOpen && (
          <ul className="bell-panel">
            {notifs.length === 0 && <li className="bell-empty">Aucune notification</li>}
            {notifs.map((n) => (
              <li key={n.id}>
                <button className={n.read ? '' : 'unread'} disabled={!n.conversationId}
                  onClick={() => { if (n.conversationId) { setActiveId(n.conversationId); setPage('chat'); setBellOpen(false); } }}>
                  <strong>{n.title}</strong><span>{n.body}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div></div>
        </header>
        {error && <div className="banner" role="alert">{error}<button className="icon-btn" aria-label="Fermer" onClick={() => setError(null)}>×</button></div>}
        {page === 'chat'
          ? activeId && <ChatView key={activeId} id={activeId} title={[...convs, ...jobConvs].find((c) => c.id === activeId)?.title ?? 'Conversation'} onTitle={refresh} />
          : page === 'memory' ? <MemoryPage />
          : page === 'prompts' ? <PromptsPage />
          : page === 'personas' ? <PersonasPage />
          : page === 'files' ? <FilesPage />
          : page === 'tools' ? <ToolsPage onOpenConversation={(id) => { setActiveId(id); setPage('chat'); }} />
          : page === 'tasks' ? <TasksPage />
          : page === 'jobs' ? <JobsPage refreshKey={jobsTick} onOpenRun={(id) => { setActiveId(id); setPage('chat'); }} />
          : page === 'usage' ? <UsagePage />
          : page === 'settings' ? <SettingsPage />
          : <div className="empty"><h2>{PAGE_LABELS[page]}</h2><p>Cette page arrive bientôt.</p></div>}
      </main>
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

const PAGE_LABELS: Record<Page, string> = {
  chat: 'Chat', memory: 'Mémoire', prompts: 'Prompts', personas: 'Personas', files: 'Fichiers', tools: 'Outils', tasks: 'Tâches', jobs: 'Planifiées', usage: 'Usage', settings: 'Réglages',
};

const TAB_ICONS: Record<Page, string> = {
  chat: '✳', memory: '◈', prompts: '⌘', personas: '◎', files: '▤',
  tools: '⌁', tasks: '✓', jobs: '◷', usage: '▥', settings: '⚙',
};
