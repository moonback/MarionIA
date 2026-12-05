import { useEffect, useState } from 'react';
import type { McpServerConfig } from '../../../server/src/types.ts';
import type { McpStatus } from '../../../server/src/mcp.ts';
import * as api from '../api.ts';
import { Dialog } from './Dialog.tsx';

const STATUS = { disabled: 'désactivé', connecting: 'connexion…', ready: 'connecté', error: 'erreur' } as const;

/** `version` changes after each save: the status is reloaded, then polled while a server is still starting. */
export function McpServers({ value, onChange, version }: { value: McpServerConfig[]; onChange(v: McpServerConfig[]): void; version: number }) {
  const [status, setStatus] = useState<McpStatus[]>([]);
  const [removeIndex, setRemoveIndex] = useState<number | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    const load = () => api.getMcpStatus().then((st) => {
      if (!alive) return;
      setStatus(st);
      if (st.some((s) => s.status === 'connecting')) timer = setTimeout(load, 1500);
    }).catch(() => {});
    load();
    return () => { alive = false; clearTimeout(timer); };
  }, [version]);

  const update = (i: number, patch: Partial<McpServerConfig>) => onChange(value.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const add = () => onChange([...value, { name: `serveur${value.length + 1}`, command: 'npx', args: [], env: [], enabled: true, confirm: true }]);

  return (
    <fieldset className="confirm-tools mcp-servers">
      <legend>Serveurs MCP</legend>
      <p>Ajoutez des outils à Marion via le Model Context Protocol : chaque serveur est un programme lancé sur cet ordinateur (souvent avec <code>npx</code> ou <code>uvx</code>). N'ajoutez que des serveurs de confiance. Leurs outils ne servent que dans les conversations, jamais dans les tâches planifiées.</p>
      {value.map((s, i) => {
        const st = status.find((x) => x.name === s.name);
        const id = `mcp-${i}`;
        return (
          <div className="mcp-server" key={i} role="group" aria-labelledby={`${id}-title`}>
            <div className="mcp-head">
              <strong id={`${id}-title`}>{s.name || 'sans nom'}</strong>
              {st && <span className={`mcp-status ${st.status}`} role="status" aria-live="polite">{STATUS[st.status]}{st.status === 'ready' && ` · ${st.tools.length} outil${st.tools.length > 1 ? 's' : ''}`}</span>}
              <button type="button" onClick={() => setRemoveIndex(i)} aria-label={`Retirer le serveur ${s.name}`}>Retirer</button>
            </div>
            {st?.error && <div className="field-error" role="alert">{st.error}</div>}
            <div className="mcp-grid">
              <label>Nom<input value={s.name} onChange={(e) => update(i, { name: e.target.value })} placeholder="fichiers" /></label>
              <label>Commande<input value={s.command} onChange={(e) => update(i, { command: e.target.value })} placeholder="npx" /></label>
              <label>Arguments (un par ligne)<textarea rows={3} value={s.args.join('\n')} onChange={(e) => update(i, { args: e.target.value.split('\n') })} placeholder={'-y\n@modelcontextprotocol/server-filesystem\nC:\\Users\\moi\\Documents'} /></label>
              <label>Variables (NOM=valeur, une par ligne)<textarea rows={3} value={s.env.join('\n')} onChange={(e) => update(i, { env: e.target.value.split('\n') })} placeholder="API_KEY=…" /></label>
            </div>
            <label><input type="checkbox" checked={s.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} /><span>Activé</span></label>
            <label><input type="checkbox" checked={s.confirm} onChange={(e) => update(i, { confirm: e.target.checked })} /><span>Demander avant chaque utilisation de ses outils</span></label>
            {st?.status === 'ready' && st.tools.length > 0 && <small>Outils : {st.tools.map((t) => t.slice(`mcp__${s.name}__`.length)).join(', ')}</small>}
          </div>
        );
      })}
      <div><button type="button" onClick={add}>Ajouter un serveur</button></div>
      <Dialog open={removeIndex !== null} title="Retirer le serveur MCP" description="Les modifications ne seront appliquées qu’après enregistrement des réglages." onClose={() => setRemoveIndex(null)} actions={<><button type="button" className="secondary" onClick={() => setRemoveIndex(null)}>Annuler</button><button type="button" className="danger-btn" onClick={() => { if (removeIndex !== null) onChange(value.filter((_, i) => i !== removeIndex)); setRemoveIndex(null); }}>Retirer</button></>}><p>Retirer « {removeIndex !== null ? value[removeIndex]?.name ?? "ce serveur" : ""} » de la configuration ?</p></Dialog>
    </fieldset>
  );
}
