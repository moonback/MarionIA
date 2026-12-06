import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { BrowserState, BrowserTab } from '../../../server/src/browser/types.ts';
import { browserApi } from '../browserApi.ts';

export function BrowserPage({ initialTab, onClose }: { initialTab?: { id: string; url: string; title: string } | null; onClose?: () => void } = {}) {
  const [state, setState] = useState<BrowserState | null>(null);
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null);

  const tabs = useMemo(() => state?.sessions.flatMap((session) => session.tabs) ?? [], [state]);
  const activeTab = tabs.find((tab) => tab.id === state?.activeTabId) ?? tabs[0] ?? null;

  const refresh = useCallback(async () => {
    const next = await browserApi.state();
    setState(next);
    return next;
  }, []);

  useEffect(() => {
    let alive = true;
    const start = async () => {
      try {
        const next = await browserApi.state();
        if (!alive) return;
        setState(next);
        const tabExists = !!initialTab && next.sessions.some((session) => session.tabs.some((tab) => tab.id === initialTab.id));
        if (initialTab && tabExists) {
          await browserApi.action(initialTab.id, 'switch');
          const selected = await browserApi.state();
          if (alive) setState(selected);
        } else if (initialTab?.url) {
          const created = await browserApi.createTab(next.activeSessionId ?? undefined, initialTab.url);
          if (alive) await refresh();
          if (alive) setAddress(created.tab.url);
        }
        if (!initialTab && !next.sessions.some((session) => session.tabs.length)) {
          const created = await browserApi.createTab();
          if (alive) await refresh();
          if (alive) setAddress(created.tab.url);
        }
      } catch (e) { if (alive) setError(e instanceof Error ? e.message : String(e)); }
    };
    void start();
    const timer = window.setInterval(() => { if (alive) void refresh().catch(() => {}); }, 1500);
    return () => { alive = false; window.clearInterval(timer); window.marionBrowser?.setBounds({ x: 0, y: 0, width: 0, height: 0 }); };
  }, [refresh, initialTab]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element || !window.marionBrowser) return;
    const update = () => {
      const rect = element.getBoundingClientRect();
      window.marionBrowser?.setBounds({ x: rect.left, y: rect.top, width: rect.width, height: rect.height });
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    update();
    return () => { observer.disconnect(); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [state !== null]);

  useEffect(() => {
    if (activeTab) setAddress(activeTab.url);
  }, [activeTab?.id, activeTab?.url]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError(null);
    try { await action(); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };

  const openAddress = (event: FormEvent) => {
    event.preventDefault();
    if (!activeTab || !address.trim()) return;
    const value = address.trim();
    const target = /^https?:\/\//i.test(value) ? value : `https://www.google.com/search?q=${encodeURIComponent(value)}`;
    void run(() => browserApi.navigate(activeTab.id, target));
  };

  const newTab = () => void run(async () => {
    const created = await browserApi.createTab(state?.activeSessionId ?? undefined);
    await refresh();
    setAddress(created.tab.url);
  });

  const selectTab = (tab: BrowserTab) => void run(() => browserApi.action(tab.id, 'switch'));

  return (
    <section className="browser-page">
      <div className="browser-toolbar">
        {onClose && <button type="button" className="secondary browser-panel-close" onClick={onClose} aria-label="Fermer le panneau navigateur" title="Fermer le navigateur">×</button>}
        <div className="browser-controls">
          <button type="button" className="secondary" disabled={!activeTab || busy} onClick={() => void run(() => browserApi.action(activeTab!.id, 'back'))} aria-label="Précédent">←</button>
          <button type="button" className="secondary" disabled={!activeTab || busy} onClick={() => void run(() => browserApi.action(activeTab!.id, 'forward'))} aria-label="Suivant">→</button>
          <button type="button" className="secondary" disabled={!activeTab || busy} onClick={() => void run(() => browserApi.action(activeTab!.id, 'reload'))} aria-label="Actualiser">↻</button>
        </div>
        <form className="browser-address" onSubmit={openAddress}>
          <input aria-label="Adresse ou recherche" value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Rechercher ou saisir une adresse…" />
          <button type="submit" className="primary" disabled={!activeTab || busy || !address.trim()}>Ouvrir</button>
        </form>
        <button type="button" onClick={newTab} disabled={busy}>Nouvel onglet +</button>
      </div>
      <div className="browser-tabs" role="tablist" aria-label="Onglets du navigateur">
        {tabs.map((tab) => (
          <div className={'browser-tab' + (tab.id === activeTab?.id ? ' active' : '')} key={tab.id}>
            <button type="button" role="tab" aria-selected={tab.id === activeTab?.id} onClick={() => selectTab(tab)} title={tab.url}>
              <span className={'browser-tab-status ' + tab.status} aria-hidden />
              <span>{tab.title || tab.url || 'Nouvel onglet'}</span>
            </button>
            <button type="button" className="browser-tab-close" aria-label="Fermer l’onglet" onClick={() => void run(async () => { await browserApi.closeTab(tab.id); })}>×</button>
          </div>
        ))}
      </div>
      {error && <div className="browser-error" role="alert">{error}</div>}
      <div className="browser-viewport" ref={viewportRef}>
        {!state && !error && <p className="muted">Initialisation du navigateur…</p>}
        {state && !window.marionBrowser && <div className="browser-unavailable"><strong>Navigateur intégré indisponible</strong><p>Le contrôle des vues natives nécessite l’application Marion Desktop. En mode Web, utilisez la recherche et la lecture HTTP classiques.</p></div>}
        {activeTab?.status === 'loading' && <span className="browser-loading">Chargement…</span>}
        {activeTab?.status === 'error' && <span className="browser-loading">{activeTab.error}</span>}
      </div>
    </section>
  );
}
