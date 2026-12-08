import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from '../events.ts';
import type { McpManager } from '../mcp.ts';
import type { LlmClient, TelegramChat } from '../types.ts';
import { getSettings } from '../db.ts';
import { createTelegramApi, type TelegramApi } from './api.ts';
import { createBridge, type Bridge } from './bridge.ts';
import { Pairing } from './pairing.ts';
import { startPolling, type PollerStatus } from './poller.ts';
import { forwardNotifications } from './notifications.ts';
import { setTelegramSender } from '../tools/telegram.ts';

export type TelegramStatus = {
  configured: boolean; enabled: boolean; bot: { username: string } | null;
  state: 'off' | PollerStatus['state']; error: string | null; lastUpdateAt: string | null;
  chats: TelegramChat[]; pairing: { code: string; expiresAt: string } | null;
};
export type TelegramService = {
  status(): TelegramStatus; pairing: Pairing; restart(): Promise<void>; stop(): Promise<void>;
  /** For other modules (notifications); null when Telegram is not configured. */
  api: TelegramApi | null; bridge: Bridge | null;
};

export type TelegramDeps = {
  db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; mcp?: McpManager; now: () => Date;
  token: string; log: (msg: string) => void; fetch?: typeof fetch; api?: TelegramApi; pollTimeoutSec?: number;
};

/** Always returns a service; without a token it only reports "not configured". Nothing runs until restart(). */
export function createTelegramService(d: TelegramDeps): TelegramService {
  const pairing = new Pairing({ db: d.db, now: d.now });
  const api = d.api ?? (d.token ? createTelegramApi({ token: d.token, fetch: d.fetch }) : null);
  const bridge = api ? createBridge({ db: d.db, client: d.client, bus: d.bus, workspaceDir: d.workspaceDir, mcp: d.mcp, now: d.now, api, pairing, log: d.log }) : null;
  let poller: ReturnType<typeof startPolling> | null = null;
  let bot: { username: string } | null = null;
  let botError: string | null = null;
  let meTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  let stopForwarding: (() => void) | null = null;

  // The username is only for display: keep trying quietly while offline.
  const fetchMe = async (gen: number) => {
    if (!api || bot || gen !== generation) return;
    try {
      bot = { username: (await api.getMe()).username }; botError = null;\n      try {
        await api.setMyCommands([
          { command: 'menu', description: 'Ouvrir le menu interactif' },
          { command: 'nouveau', description: 'Nouvelle conversation' },
          { command: 'stop', description: 'Interrompre la réponse en cours' },
          { command: 'cout', description: 'Consulter les dépenses du jour' },
          { command: 'aide', description: 'Afficher l’aide' },
        ]);
      } catch (e) { d.log(`Telegram : impossible d’enregistrer les commandes natives : ${e instanceof Error ? e.message : String(e)}`); }
    } catch (e) {
      botError = e instanceof Error ? e.message : String(e);
      if (gen === generation) meTimer = setTimeout(() => void fetchMe(gen), 60_000);
    }
  };

  const stop = async () => {
    generation++;
    if (meTimer) { clearTimeout(meTimer); meTimer = null; }
    bridge?.abortAll();
    stopForwarding?.();
    stopForwarding = null;
    setTelegramSender(null);
    const p = poller;
    poller = null;
    await p?.stop();
  };

  return {
    pairing, api, bridge,
    status() {
      const enabled = getSettings(d.db).telegramEnabled;
      const ps = poller?.status() ?? null;
      return {
        configured: !!api, enabled, bot,
        state: ps?.state ?? 'off',
        error: ps?.lastError ?? (ps ? botError : null),
        lastUpdateAt: ps?.lastUpdateAt ?? null,
        chats: getSettings(d.db).telegramChats,
        pairing: pairing.current(),
      };
    },
    async restart() {
      await stop();
      if (!api || !bridge || !getSettings(d.db).telegramEnabled) return;
      const gen = generation;
      void fetchMe(gen);
      poller = startPolling({ api, db: d.db, onUpdate: (u) => bridge.handle(u), log: d.log, timeoutSec: d.pollTimeoutSec, now: d.now });
      stopForwarding = forwardNotifications({ db: d.db, bus: d.bus, api, bridge, log: d.log });
      setTelegramSender(async (text) => {
        const chats = getSettings(d.db).telegramChats.filter((c) => c.notify);
        for (const c of chats) await bridge.sendMarkdown(c.chatId, text);
        return chats.length;
      });
      d.log('Telegram : en écoute (long polling).');
    },
    stop,
  };
}
