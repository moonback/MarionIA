import { useCallback, useEffect, useRef, useState } from 'react';
import type { Conversation } from '../../server/src/types.ts';
import type { AppNotification } from '../../server/src/events.ts';
import { useEvents } from './hooks/useEvents.ts';
import * as api from './api.ts';
import { Sidebar, type Page } from './components/Sidebar.tsx';
import { ChatView } from './components/ChatView.tsx';
import { MemoryPage } from './pages/Memory.tsx';
import { TasksPage } from './pages/Tasks.tsx';

export function App() {
  const [page, setPage] = useState<Page>('chat');
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    const list = await api.listConversations('chat');
    setConvs(list);
    return list;
  }, []);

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
    if (e.type !== 'notification') return;
    setNotifs((l) => [e.notification, ...l]);
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = e.notification;
      const sys = new Notification(n.title, { body: n.body, tag: 'marion-' + n.id });
      sys.onclick = () => { window.focus(); if (n.conversationId) { setActiveId(n.conversationId); setPage('chat'); } };
    }
  }, () => {
    // (re)connect: reload the list and merge by id, so nothing emitted while disconnected is lost or duplicated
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
        convs={convs} activeId={activeId} page={page}
        onNew={() => guard(create())}
        onSelect={(id) => { setActiveId(id); setPage('chat'); setNavOpen(false); }}
        onPage={(p) => { setPage(p); setNavOpen(false); }}
        onRename={(id, t) => guard(api.renameConversation(id, t).then(refresh))}
        onDelete={(id) => guard(api.deleteConversation(id).then(async () => {
          const list = await refresh();
          if (id === activeId) { if (list.length) setActiveId(list[0].id); else await create(); }
        }))}
      />
      <div className="bell">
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
      </div>
      {navOpen && <div className="scrim" onClick={() => setNavOpen(false)} />}
      <main className="main">
        <header className="topbar">
          <button className="icon-btn menu-btn" aria-label="Ouvrir le menu" onClick={() => setNavOpen(true)}>☰</button>
          <span className="topbar-title">{page === 'chat' ? convs.find((c) => c.id === activeId)?.title ?? 'Nouvelle conversation' : PAGE_LABELS[page]}</span>
        </header>
        {error && <div className="banner" role="alert">{error}<button className="icon-btn" aria-label="Fermer" onClick={() => setError(null)}>×</button></div>}
        {page === 'chat'
          ? activeId && <ChatView key={activeId} id={activeId} onTitle={refresh} />
          : page === 'memory' ? <MemoryPage />
          : page === 'tasks' ? <TasksPage />
          : <div className="empty"><h2>{PAGE_LABELS[page]}</h2><p>Cette page arrive bientôt.</p></div>}
      </main>
    </div>
  );
}

const PAGE_LABELS: Record<Page, string> = {
  chat: 'Conversation', memory: 'Mémoire', tasks: 'Tâches', jobs: 'Tâches planifiées', usage: 'Consommation', settings: 'Réglages',
};
