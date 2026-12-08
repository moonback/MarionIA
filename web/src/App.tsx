import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { runningIds, subscribeRunning } from './runs.ts';
import type { Conversation } from '../../server/src/types.ts';
import type { AppNotification } from '../../server/src/events.ts';
import type { TelegramStatus } from '../../server/src/telegram/index.ts';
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
import { ActivityLog } from './components/ActivityLog.tsx';
import { VoiceBar } from './components/VoiceBar.tsx';
import { useLiveVoice } from './hooks/useLiveVoice.ts';
import { SettingsPage } from './pages/Settings.tsx';
import { IconBell, IconCheck, IconMenu, IconX } from './components/Icons.tsx';
import { HomePage } from './pages/Home.tsx';
import { BrowserPage } from './pages/Browser.tsx';
import { ProjectsPage } from './pages/Projects.tsx';
import { AgentsPage } from './pages/Agents.tsx';
import { AutonomyPage } from './pages/Autonomy.tsx';
import { SelfImprovementPage } from './pages/SelfImprovement.tsx';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

export function App() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstallPrompt(null);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);
  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };
  const [page, setPage] = useState<Page>('home');
  const [convs, setConvs] = useState<Conversation[]>([]);
  const [jobConvs, setJobConvs] = useState<Conversation[]>([]);
  const [jobsTick, setJobsTick] = useState(0);
  // Bumped when the open conversation changes elsewhere (a Telegram message).
  const [chatReload, setChatReload] = useState<{ id: string; n: number }>({ id: '', n: 0 });
  const [toast, setToast] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [autonomyMissionId, setAutonomyMissionId] = useState<string | null>(null);
  const [browserTabToOpen, setBrowserTabToOpen] = useState<{ id: string; url: string; title: string } | null>(null);
  const [browserPanelOpen, setBrowserPanelOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const running = useSyncExternalStore(subscribeRunning, runningIds);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const wasNavOpen = useRef(false);
  const [error, setError] = useState<string | null>(null);

  // Une seule session vocale, au niveau de l'app : elle survit à la navigation.
  const voiceConv = useRef<string | null>(null);
  const voiceChanged = useCallback(() => { const id = voiceConv.current; if (id) setChatReload({ id, n: Date.now() }); }, []);
  const live = useLiveVoice({
    conversationId: activeId ?? '', onTranscript: voiceChanged, onToolEvent: voiceChanged,
    onOpenBrowser: (tab) => { setBrowserTabToOpen(tab); setBrowserPanelOpen(true); setNavOpen(false); },
  });
  voiceConv.current = live.sessionConversationId;

  const refresh = useCallback(async () => {
    const list = await api.listConversations('chat');
    setConvs(list);
    return list;
  }, []);

  const refreshJobs = useCallback(() => api.listConversations('job').then(setJobConvs).catch(() => {}), []);
  useEffect(() => { void refreshJobs(); }, [refreshJobs]);
  // Which scheduled objectives are running now, so the sidebar can offer to cancel them.
  const [runningJobIds, setRunningJobIds] = useState<number[]>([]);
  useEffect(() => {
    const poll = () => api.listJobs().then((js) => setRunningJobIds(js.filter((j) => j.running).map((j) => j.id))).catch(() => {});
    void poll();
    const timer = window.setInterval(poll, 5000);
    return () => window.clearInterval(timer);
  }, [jobsTick]);

  // Statut Telegram : interrogé au chargement puis toutes les 30 s (pas d'événement SSE pour ça).
  const [telegram, setTelegram] = useState<TelegramStatus | null>(null);
  const refreshTelegram = useCallback(() => api.getTelegram().then(setTelegram).catch(() => {}), []);
  useEffect(() => {
    void refreshTelegram();
    const t = setInterval(refreshTelegram, 30000);
    return () => clearInterval(t);
  }, [refreshTelegram]);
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
  const bellButtonRef = useRef<HTMLButtonElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);
  const bellPanelRef = useRef<HTMLUListElement>(null);
  const wasBellOpen = useRef(false);
  useEvents((e) => {
    if (e.type === 'job_finished') { void refreshJobs(); setJobsTick((n) => n + 1); return; }
    if (e.type === 'conversation_updated') { void refresh(); setChatReload({ id: e.conversationId, n: Date.now() }); return; }
    if (e.type !== 'notification') return;
    setNotifs((l) => [e.notification, ...l]);
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = e.notification;
      const sys = new Notification(n.title, { body: n.body, tag: 'marion-' + n.id });
      sys.onclick = () => { window.focus(); if (n.conversationId) { setActiveId(n.conversationId); setPage('chat'); } };
    }
  }, () => {
    // (re)connect: reload the list and merge by id, so nothing emitted while disconnected is lost or duplicated
    void refreshJobs(); setJobsTick((n) => n + 1); void refreshTelegram();
    api.listNotifications().then((list) => setNotifs((cur) => {
      const ids = new Set(list.map((n) => n.id));
      return [...cur.filter((n) => !ids.has(n.id)), ...list].sort((a, b) => b.id - a.id);
    })).catch((e) => setError(e.message));
  });
  useEffect(() => {
    if (!bellOpen && !navOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setBellOpen(false);
      setNavOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [bellOpen, navOpen]);

  useEffect(() => {
    if (!bellOpen) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !bellRef.current?.contains(event.target)) setBellOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [bellOpen]);

  useEffect(() => {
    if (wasNavOpen.current && !navOpen) menuButtonRef.current?.focus();
    wasNavOpen.current = navOpen;
  }, [navOpen]);

  useEffect(() => {
    if (bellOpen) {
      const firstNotification = bellPanelRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])');
      (firstNotification ?? bellPanelRef.current)?.focus();
    } else if (wasBellOpen.current) {
      bellButtonRef.current?.focus();
    }
    wasBellOpen.current = bellOpen;
  }, [bellOpen]);

  const unread = notifs.filter((n) => !n.read).length;
  const tgBadge = telegram ? telegramBadge(telegram) : null;
  const toggleBell = () => {
    if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission();
    if (bellOpen && unread) { setNotifs((l) => l.map((n) => ({ ...n, read: true }))); api.markAllNotificationsRead().catch(() => {}); }
    setBellOpen(!bellOpen);
  };

  const guard = (p: Promise<unknown>) => p.catch((e: Error) => setError(e.message));
  // Supprime un objectif et toutes ses exécutions. Un objectif en cours n'est pas supprimable depuis la barre latérale.
  const deleteObjective = async (jobId: number) => {
    const runs = await api.listJobRuns(jobId);
    await Promise.all(runs.map((r) => api.deleteConversation(r.id)));
    await api.deleteJob(jobId);
    setJobsTick((n) => n + 1);
    await refreshJobs();
    if (activeId && runs.some((r) => r.id === activeId)) {
      const list = await refresh();
      if (list.length) setActiveId(list[0].id); else await create();
    }
  };

  return (
    <div className={'app' + (navOpen ? ' nav-open' : '')}>
      <Sidebar
        convs={convs} jobConvs={jobConvs} activeId={activeId} page={page} navOpen={navOpen} runningIds={running} runningJobIds={runningJobIds}
        onNew={() => guard(create())}
        onGoal={(g) => guard(api.createJob({ name: g.slice(0, 60), prompt: g, schedule: { type: 'once', at: new Date().toISOString() } }).then(() => setToast('Objectif lancé : le résultat arrivera par notification.')))}
        onSelect={(id) => { setActiveId(id); setPage('chat'); setNavOpen(false); }}
        onPage={(p) => { setPage(p); if (p !== 'browser') { setBrowserTabToOpen(null); setBrowserPanelOpen(false); } setNavOpen(false); }}
        onUpdate={(id, patch) => api.updateConversation(id, patch).then(refresh).then(() => {}, (e: Error) => setError(e.message))}
        onDeleteObjective={(jobId) => guard(deleteObjective(jobId))}
        onDelete={(id) => guard(api.deleteConversation(id).then(async () => {
          const list = await refresh();
          if (id === activeId) { if (list.length) setActiveId(list[0].id); else await create(); }
        }))}
      />
      {navOpen && <button type="button" className="scrim" aria-label="Fermer le menu" onClick={() => setNavOpen(false)} />}
      <main className="main">
        <header className="topbar">
          <button ref={menuButtonRef} className="icon-btn menu-btn" aria-label="Ouvrir le menu" aria-expanded={navOpen} aria-controls="app-sidebar" onClick={() => setNavOpen(true)}><IconMenu /></button>
          <span className="topbar-title" key={page + (activeId ?? '')}>{page === 'chat' ? convs.find((c) => c.id === activeId)?.title ?? 'Nouvelle conversation' : PAGE_LABELS[page]}</span>
          {tgBadge && (
            <button type="button" className={`mcp-status tg-badge ${tgBadge.cls}`} title="Ouvrir les réglages Telegram"
              aria-label={`Telegram : ${tgBadge.label}`} onClick={() => { setPage('settings'); setNavOpen(false); }}>
              {tgBadge.label}
            </button>
          )}
          {installPrompt && <button type="button" className="install-app-btn" onClick={() => void installApp()}>Installer l’application</button>}
          <div className="bell" ref={bellRef}>
            <button ref={bellButtonRef} className={'icon-btn bell-btn' + (unread > 0 ? ' has-unread' : '')} aria-label={unread ? `Notifications (${unread} non lues)` : 'Notifications'} aria-haspopup="dialog" aria-expanded={bellOpen} aria-controls={bellOpen ? "notification-panel" : undefined} onClick={toggleBell}>
              <IconBell />{unread > 0 && <span className="bell-badge" key={unread}>{unread}</span>}
            </button>
            {bellOpen && (
              <div className="bell-pop">
                <div className="bell-head"><strong>Notifications</strong>{unread > 0 && <span className="bell-count">{unread} non lue{unread > 1 ? 's' : ''}</span>}</div>
                <ul ref={bellPanelRef} className="bell-panel" id="notification-panel" role="dialog" aria-label="Notifications" tabIndex={-1}>
                  {notifs.length === 0 && <li className="bell-empty" role="status"><IconCheck size={18} /> Aucune notification</li>}
                  {notifs.map((n, i) => (
                    <li key={n.id} style={{ '--i': Math.min(i, 10) } as CSSProperties}>
                      <button className={n.read ? '' : 'unread'} disabled={!n.conversationId}
                        onClick={() => { if (n.conversationId) { setActiveId(n.conversationId); setPage('chat'); setBellOpen(false); } }}>
                        <strong>{n.title}</strong><span>{n.body}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </header>
        {error && <div className="banner" role="alert"><span>{error}</span><button className="icon-btn" aria-label="Fermer" onClick={() => setError(null)}><IconX size={16} /></button></div>}
        <div className={'view' + (page === 'chat' ? ' view-chat' : ' view-page')} key={page === 'chat' ? 'chat' : page}>
        {/* {page !== 'chat' && (
          <div className="page-heading">
            <span className="page-eyebrow">Espace de travail</span>
            <h1>{PAGE_LABELS[page]}</h1>
          </div>
        )} */}
        {page === 'home' ? <HomePage refreshKey={jobsTick} onOpenPage={setPage} onOpenMission={(id) => { setAutonomyMissionId(id); setPage('autonomy'); }} onOpenRun={(id) => { setActiveId(id); setPage('chat'); }} onNew={() => guard(create())} />
          : page === 'chat'
          ? activeId && <div className={'chat-browser-layout' + (browserPanelOpen ? ' browser-panel-open' : '')}>
              <div className="chat-browser-conversation">
                <ChatView key={activeId} id={activeId} live={live} reloadKey={chatReload.id === activeId ? chatReload.n : 0} title={[...convs, ...jobConvs].find((c) => c.id === activeId)?.title ?? 'Conversation'} onTitle={() => Promise.all([refresh(), refreshJobs()])}
                  onBranch={(c) => { setConvs((l) => [c, ...l]); setActiveId(c.id); setToast('Branche créée : la conversation d’origine reste intacte.'); }} onOpenBrowser={(tab) => { setBrowserTabToOpen(tab); setBrowserPanelOpen(true); setNavOpen(false); }} />
              </div>
              {browserPanelOpen && <aside className="chat-browser-panel" aria-label="Navigateur intégré">
                <BrowserPage initialTab={browserTabToOpen} onClose={() => { setBrowserPanelOpen(false); setBrowserTabToOpen(null); }} />
              </aside>}
            </div>
          : page === 'agents' ? <AgentsPage />
          : page === 'self-improvement' ? <SelfImprovementPage />
          : page === 'autonomy' ? <AutonomyPage initialObjectiveId={autonomyMissionId} onOpenConversation={(id) => { setActiveId(id); setPage('chat'); }} />
          : page === 'projects' ? <ProjectsPage onOpenConversation={(c) => { setConvs((list) => [c, ...list.filter(x => x.id !== c.id)]); setActiveId(c.id); setPage('chat'); }} />
          : page === 'browser' ? <BrowserPage initialTab={browserTabToOpen} />
          : page === 'memory' ? <MemoryPage />
          : page === 'prompts' ? <PromptsPage />
          : page === 'personas' ? <PersonasPage />
          : page === 'files' ? <FilesPage />
          : page === 'tools' ? <ToolsPage onOpenConversation={(id) => { setActiveId(id); setPage('chat'); }} />
          : page === 'tasks' ? <TasksPage />
          : page === 'jobs' ? <JobsPage refreshKey={jobsTick} onHistoryCleared={refreshJobs} onOpenRun={(id) => { setActiveId(id); setPage('chat'); }} />
          : page === 'activity' ? <ActivityLog onOpenConversation={(id) => { setActiveId(id); setPage('chat'); }} />
          : page === 'usage' ? <UsagePage />
          : page === 'settings' ? <SettingsPage onConversationsCleared={() => { setConvs([]); setActiveId(null);
              api.createConversation().then((c) => { setConvs([c]); setActiveId(c.id); }).catch((e: Error) => setError(e.message)); }} />
          : <div className="empty"><h2>{PAGE_LABELS[page]}</h2><p>Cette page arrive bientôt.</p></div>}
        </div>
      </main>
      {live.sessionConversationId && !(page === 'chat' && activeId === live.sessionConversationId) && (
        <VoiceBar live={live} title={[...convs, ...jobConvs].find((c) => c.id === live.sessionConversationId)?.title ?? 'Conversation'}
          onReturn={() => { setActiveId(live.sessionConversationId); setPage('chat'); setNavOpen(false); }} />
      )}
      {toast && <div className="toast" role="status"><span className="toast-dot" aria-hidden />{toast}</div>}
    </div>
  );
}

const PAGE_LABELS: Record<Page, string> = {
  home: 'Accueil', chat: 'Conversation', projects: 'Projets', agents: 'Équipes d’agents', autonomy: 'Autonomie', 'self-improvement': 'Auto-amélioration', browser: 'Navigateur', memory: 'Mémoire', prompts: 'Prompts favoris', personas: 'Personas', files: 'Fichiers', tools: 'Outils', tasks: 'Tâches', jobs: 'Tâches planifiées', activity: 'Activité', usage: 'Consommation', settings: 'Réglages',
};

/** Same wording as the Telegram settings panel, for the topbar badge. */
function telegramBadge(s: TelegramStatus): { label: string; cls: string } {
  if (!s.configured) return { label: 'Telegram non configuré', cls: 'disabled' };
  if (!s.enabled || s.state === 'off') return { label: 'Telegram désactivé', cls: 'disabled' };
  const [label, cls] = { running: ['connecté', 'ready'], backoff: ['reconnexion…', 'connecting'], conflict: ['conflit', 'error'], stopped: ['arrêté', 'error'] }[s.state];
  return { label: `Telegram ${label}`, cls };
}
