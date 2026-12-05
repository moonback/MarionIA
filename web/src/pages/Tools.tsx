import { useCallback, useEffect, useState } from 'react';
import type { ToolHistoryEntry, ToolOverview } from '../../../server/src/routes/settings.ts';
import * as api from '../api.ts';

const when = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export function ToolsPage({ onOpenConversation }: { onOpenConversation: (id: string) => void }) {
  const [tools, setTools] = useState<ToolOverview[]>([]);
  const [shown, setShown] = useState<string | null>(null); // tool whose history is open; '' = every tool
  const [history, setHistory] = useState<ToolHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.toolsOverview().then(setTools).catch((e: Error) => setError(e.message)), []);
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
    <div className="memory-page settings-page tools-page">
      <p className="hint">Un outil désactivé n'est plus proposé à Marion, ni en conversation ni dans les tâches planifiées.</p>
      {error && <div className="banner" role="alert">{error}</div>}
      <ul className="memory-list">
        {tools.map((t) => (
          <li key={t.name} className={t.enabled ? undefined : 'tool-off'}>
            <label className="tool-toggle">
              <input type="checkbox" checked={t.enabled} onChange={(e) => toggle(t, e.target.checked)} aria-label={`Activer ${t.name}`} />
              <span><code>{t.name}</code>{t.mcp && <span className="tool-tag">MCP</span>}
                <small className="prompt-preview">{t.description}</small>
                <small>{t.calls ? `${t.calls} appel${t.calls > 1 ? 's' : ''} · dernier le ${when(t.lastUsedAt!)}` : 'Jamais utilisé'}</small>
              </span>
            </label>
            {t.calls > 0 && <button type="button" className="copy-btn" onClick={() => setShown(shown === t.name ? null : t.name)}
              aria-expanded={shown === t.name} aria-label={`Historique de ${t.name}`}>Historique</button>}
          </li>
        ))}
      </ul>
      <section className="tool-history" aria-label="Historique des appels">
        <h3>Historique des appels{shown ? <> : <code>{shown}</code></> : ''}
          <button type="button" className="copy-btn" onClick={() => setShown(shown === '' ? null : '')}>{shown === '' ? 'Masquer' : 'Tous les outils'}</button>
        </h3>
        {shown !== null && history?.length === 0 && <p className="empty">Aucun appel.</p>}
        {shown !== null && (
          <ul className="memory-list">
            {history?.map((h, i) => (
              <li key={i}>
                <div>
                  <strong>{h.name}</strong> <small>{when(h.at)} · </small>
                  <button type="button" className="link-btn" onClick={() => onOpenConversation(h.conversationId)}>{h.conversationTitle || 'Conversation sans titre'}</button>
                  <pre>{h.args}</pre>
                  <pre className={h.result?.startsWith('Erreur') || h.result?.startsWith('Refusé') ? 'tool-error' : undefined}>{h.result ?? '(pas de résultat)'}</pre>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
