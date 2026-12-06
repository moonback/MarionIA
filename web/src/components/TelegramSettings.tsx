import { useEffect, useState } from 'react';
import type { TelegramStatus } from '../../../server/src/telegram/index.ts';
import * as api from '../api.ts';
import { Dialog } from './Dialog.tsx';

const STATE: Record<TelegramStatus['state'], [string, string]> = {
  running: ['connecté', 'ready'], backoff: ['reconnexion…', 'connecting'], conflict: ['conflit', 'error'], stopped: ['arrêté', 'error'], off: ['désactivé', 'disabled'],
};
const remaining = (iso: string, now: number) => {
  const s = Math.max(0, Math.round((Date.parse(iso) - now) / 1000));
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};
const dateTime = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'long', timeStyle: 'short' });

export type TelegramPanelProps = {
  status: TelegramStatus | null; pairing: api.TelegramPairing | null; now: number; error: string | null;
  onPair(): void; onCancelPairing(): void; onNotify(chatId: number, notify: boolean): void; onRemove(chatId: number): void;
};

/** What the settings page shows; pure, so it renders the same in tests. */
export function TelegramPanel({ status, pairing, now, error, onPair, onCancelPairing, onNotify, onRemove }: TelegramPanelProps) {
  if (!status) return <p className="empty">Chargement…</p>;
  if (!status.configured) {
    return (
      <div className="telegram-setup">
        <p>Discute avec Marion depuis ton téléphone. Elle va chercher tes messages chez Telegram : aucun port n'est ouvert sur cet ordinateur.</p>
        <ol>
          <li>Dans Telegram, écris à <strong>@BotFather</strong>, envoie <code>/newbot</code> et choisis un nom. Copie le jeton qu'il te donne.</li>
          <li>Ajoute la ligne <code>TELEGRAM_BOT_TOKEN=…</code> dans le fichier <code>.env</code> de Marion.</li>
          <li>Redémarre Marion, puis reviens ici pour appairer ton téléphone.</li>
        </ol>
      </div>
    );
  }
  const [label, cls] = STATE[status.state];
  const live = pairing && Date.parse(pairing.expiresAt) > now ? pairing : null;
  return (
    <div className="telegram-panel">
      <section className="telegram-account" aria-label="Compte du bot Telegram">
        <div className="mcp-head">
          <strong>Bot Telegram</strong>
          <span className={`mcp-status ${cls}`} role="status" aria-live="polite">{status.enabled ? label : 'désactivé'}</span>
        </div>
        <dl className="telegram-details">
          <div><dt>Compte du bot</dt><dd>{status.bot ? `@${status.bot.username}` : 'Identification en attente…'}</dd></div>
          <div><dt>Service</dt><dd>{status.enabled ? 'Activé' : 'Désactivé dans les réglages'}</dd></div>
          <div><dt>Comptes appairés</dt><dd>{status.chats.length}</dd></div>
          <div><dt>Dernière communication reçue</dt><dd>{status.lastUpdateAt ? dateTime(status.lastUpdateAt) : 'Aucune communication reçue depuis le démarrage'}</dd></div>
        </dl>
        <p className="hint">Le jeton du bot reste stocké côté serveur et n’est jamais affiché ici.</p>
      </section>
      {status.error && <div className="field-error" role="alert">{status.error}</div>}
      {error && <div className="field-error" role="alert">{error}</div>}

      {status.enabled && (live ? (
        <div className="telegram-pairing" role="group" aria-label="Code d'appairage">
          <p>Envoie ce message au bot depuis Telegram (le code expire dans {remaining(live.expiresAt, now)}) :</p>
          <code className="telegram-code">/start {live.code}</code>
          {live.link && <p><a href={live.link} target="_blank" rel="noreferrer">Ouvrir Telegram avec le code</a></p>}
          <div><button type="button" onClick={onCancelPairing}>Annuler</button></div>
        </div>
      ) : (
        <div><button type="button" onClick={onPair}>Appairer un compte Telegram</button></div>
      ))}

      <section aria-label="Comptes Telegram associés">
        <h3>Comptes Telegram associés</h3>
        {status.chats.length > 0 ? (
          <ul className="telegram-chats">
            {status.chats.map((c) => (
              <li key={c.chatId} className="mcp-server">
                <div className="mcp-head">
                  <strong>{c.name}</strong>
                  <button type="button" onClick={() => onRemove(c.chatId)} aria-label={`Retirer ${c.name}`}>Retirer</button>
                </div>
                <dl className="telegram-details">
                  <div><dt>Identifiant Telegram</dt><dd><code>{c.chatId}</code></dd></div>
                  <div><dt>Compte associé depuis</dt><dd>{dateTime(c.pairedAt)}</dd></div>
                  <div><dt>Notifications</dt><dd>{c.notify ? 'Activées' : 'Désactivées'}</dd></div>
                </dl>
                <label><input type="checkbox" checked={c.notify} onChange={(e) => onNotify(c.chatId, e.target.checked)} /><span>Recevoir les notifications et les résultats des tâches planifiées</span></label>
              </li>
            ))}
          </ul>
        ) : <p className="empty">Aucun compte Telegram associé. Appaire ton téléphone pour autoriser une discussion.</p>}
      </section>
    </div>
  );
}

/** `version` changes after each settings save: enabling or disabling restarts the bot. */
export function TelegramSettings({ version }: { version: number }) {
  const [status, setStatus] = useState<TelegramStatus | null>(null);
  const [pairing, setPairing] = useState<api.TelegramPairing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [removing, setRemoving] = useState<{ chatId: number; name: string } | null>(null);
  const load = () => api.getTelegram().then((s) => { setStatus(s); if (!s.pairing) setPairing(null); }).catch((e: Error) => setError(e.message));

  useEffect(() => { void load(); }, [version]);
  // While a code is shown: tick the countdown, and notice when the phone has paired.
  useEffect(() => {
    if (!pairing) return;
    const t = setInterval(() => { setNow(Date.now()); void load(); }, 2000);
    return () => clearInterval(t);
  }, [pairing]);

  const act = (p: Promise<unknown>) => p.then(load, (e: Error) => setError(e.message));
  return (
    <>
      <TelegramPanel status={status} pairing={pairing} now={now} error={error}
        onPair={() => { setError(null); api.createTelegramPairing().then((p) => { setPairing(p); setNow(Date.now()); }, (e: Error) => setError(e.message)); }}
        onCancelPairing={() => { setPairing(null); void act(api.cancelTelegramPairing()); }}
        onNotify={(id, notify) => void act(api.setTelegramChatNotify(id, notify))}
        onRemove={(id) => setRemoving(status?.chats.find((c) => c.chatId === id) ?? null)} />
      <Dialog open={removing !== null} title="Retirer ce compte" description="Marion ignorera ensuite ses messages. Les conversations déjà échangées restent dans l’historique."
        onClose={() => setRemoving(null)}
        actions={<><button type="button" className="secondary" onClick={() => setRemoving(null)}>Annuler</button>
          <button type="button" className="danger-btn" onClick={() => { if (removing) void act(api.removeTelegramChat(removing.chatId)); setRemoving(null); }}>Retirer</button></>}>
        <p>Retirer « {removing?.name} » ?</p>
      </Dialog>
    </>
  );
}
