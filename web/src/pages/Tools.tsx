import { useCallback, useEffect, useState } from 'react';
import type { ToolHistoryEntry, ToolOverview } from '../../../server/src/routes/settings.ts';
import * as api from '../api.ts';

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export function ToolsPage({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const [tools, setTools] = useState<ToolOverview[]>([]);
  const [loading, setLoading] = useState(true);
  const [shown, setShown] = useState<string | null>(null); // tool whose history is open; '' = every tool
  const [activeTab, setActiveTab] = useState<'catalogue' | 'history'>('catalogue');
  const [history, setHistory] = useState<ToolHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.toolsOverview().then(setTools).catch((e: Error) => setError(e.message)).finally(() => setLoading(false)), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    setHistory(null);
    if (shown !== null) api.toolHistory(shown || undefined).then(setHistory).catch((e: Error) => setError(e.message));
  }, [shown]);

  const toggle = (t: ToolOverview, on: boolean) => {
    setError(null);
    // From the saved list, so tools of an MCP server that is stopped right now stay disabled.
    api.getSettings().then((s) => api.putSettings({ disabledTools: on ? s.disabledTools.filter((n) => n !== t.name) : [...s.disabledTools, t.name] }))
      .then(load).catch((e: Error) => setError(e.message));
  };

  return (
    <div className="memory-page settings-page tools-page" aria-busy={loading}>
      <header className="workspace-hero workspace-hero-tools"><div><span className="workspace-eyebrow">ESPACE DE TRAVAIL · CAPACITÉS</span><h2>Outils</h2><p>Gérez les capacités disponibles pour Marion et consultez les appels effectués pendant les conversations et les tâches planifiées.</p></div><span className="workspace-hero-symbol" aria-hidden="true">⌘</span></header>
      {error && <div className="banner" role="alert">{error}</div>}
      {loading && <p className="empty" role="status">Chargement des outils…</p>}
      <div className="workspace-tabs" role="tablist" aria-label="Outils et historique"><button type="button" role="tab" aria-selected={activeTab === "catalogue"} className={activeTab === "catalogue" ? "active" : ""} onClick={() => setActiveTab("catalogue")}>Catalogue <span>{tools.length}</span></button><button type="button" role="tab" aria-selected={activeTab === "history"} className={activeTab === "history" ? "active" : ""} onClick={() => { setActiveTab("history"); if (shown === null) setShown(""); }}>Historique des appels</button></div>
      {activeTab === "catalogue" && !loading && !error && tools.length === 0 && <p className="empty">Aucun outil disponible.</p>}
      {activeTab === "catalogue" && <ul className="memory-list">
        {tools.map((t) => (
          <li key={t.name} className={t.enabled ? undefined : 'tool-off'}>
            <label className="tool-toggle">
              <input type="checkbox" checked={t.enabled} onChange={(e) => toggle(t, e.target.checked)} aria-label={`Activer ${t.name}`} />
              <span><code>{t.name}</code>{t.mcp && <span className="tool-tag">MCP</span>}
                <small className="prompt-preview">{t.description}</small>
                <small>{t.calls ? `${t.calls} appel${t.calls > 1 ? 's' : ''} · dernier le ${when(t.lastUsedAt!)}` : 'Jamais utilisé'}</small>
              </span>
            </label>
            {t.calls > 0 && <button type="button" className="copy-btn" onClick={() => { setShown(shown === t.name ? "" : t.name); setActiveTab("history"); }}
              aria-expanded={shown === t.name} aria-label={`Historique de ${t.name}`}>Historique</button>}
          </li>
        ))}
      </ul>}
      {activeTab === "history" && <section className="tool-history" aria-label="Historique des appels" aria-busy={shown !== null && history === null}>
        <h3>Historique des appels{shown ? <> : <code>{shown}</code></> : ''}
          <button type="button" className="copy-btn" onClick={() => setShown(shown === '' ? null : '')}>{shown === '' ? 'Masquer' : 'Tous les outils'}</button>
        </h3>
        {shown !== null && history === null && <p className="hint" role="status">Chargement de l’historique…</p>}
        {shown !== null && history?.length === 0 && <p className="empty">Aucun appel.</p>}
        {shown !== null && (
          <ul className="memory-list">
            {history?.map((h, i) => (
              <li key={i} className="tool-history-entry">
                <div className="tool-history-main">
                  <div className="tool-history-title"><strong>{h.name}</strong><small>{when(h.at)}</small></div>
                  <button type="button" className="link-btn" onClick={() => onOpenConversation(h.conversationId)}>{h.conversationTitle || 'Conversation sans titre'} <span aria-hidden>→</span></button>
                  <details className="tool-history-details">
                    <summary>Voir les arguments et le résultat</summary>
                    <div className="tool-history-payload"><span>Arguments</span><pre>{h.args}</pre><span>Résultat</span><pre className={h.result?.startsWith('Erreur') || h.result?.startsWith('Refusé') ? 'tool-error' : undefined}>{h.result ?? '(pas de résultat)'}</pre></div>
                  </details>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>}
    </div>
  );
}
