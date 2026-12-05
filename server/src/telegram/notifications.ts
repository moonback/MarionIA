import type { DatabaseSync } from 'node:sqlite';
import type { AppNotification, EventBus } from '../events.ts';
import { getConversation } from '../conversations.ts';
import { getSettings } from '../db.ts';
import type { TelegramApi } from './api.ts';
import type { Bridge } from './bridge.ts';
import { escapeHtml } from './format.ts';

const MAX_BODY = 1000;

/**
 * Sends every notification (job results, the notify tool, cost cap…) to the paired chats that want them.
 * At most perMinute per chat: the rest is summed up in one message at the end of the minute.
 */
export function forwardNotifications(o: {
  db: DatabaseSync; bus: EventBus; api: TelegramApi; bridge: Bridge; log: (m: string) => void; perMinute?: number; windowMs?: number;
}): () => void {
  const perMinute = o.perMinute ?? 20;
  const windowMs = o.windowMs ?? 60_000;
  const windows = new Map<number, { count: number; overflow: string[]; timer: ReturnType<typeof setTimeout> }>();
  const fail = (e: unknown) => o.log(`Telegram : notification non envoyée : ${e instanceof Error ? e.message : String(e)}`);

  const send = (chatId: number, n: AppNotification) => {
    const conv = n.conversationId ? getConversation(o.db, n.conversationId) : null;
    const body = n.body.length > MAX_BODY ? `${n.body.slice(0, MAX_BODY)}…` : n.body;
    const html = `🔔 <b>${escapeHtml(n.title)}</b>\n${escapeHtml(body)}`;
    // A scheduled run can be continued from the phone.
    const keyboard = conv?.kind === 'job' ? [[{ text: '💬 Continuer ici', callback_data: `job:${conv.id}` }]] : undefined;
    void o.api.sendMessage(chatId, html, { html: true, keyboard }).catch(fail);
  };

  const off = o.bus.subscribe((e) => {
    if (e.type !== 'notification') return;
    const n = e.notification;
    for (const chat of getSettings(o.db).telegramChats.filter((c) => c.notify)) {
      // No echo: a notification raised by the run this chat is waiting for.
      if (n.conversationId && o.bridge.activeConversation(chat.chatId) === n.conversationId) continue;
      let w = windows.get(chat.chatId);
      if (!w) {
        const created = { count: 0, overflow: [] as string[], timer: setTimeout(() => {
          windows.delete(chat.chatId);
          if (!created.overflow.length) return;
          const list = created.overflow.slice(0, 30).map((t) => `• ${escapeHtml(t)}`).join('\n');
          void o.api.sendMessage(chat.chatId, `🔔 ${created.overflow.length} autres notifications :\n${list}`, { html: true }).catch(fail);
        }, windowMs) };
        w = created;
        windows.set(chat.chatId, w);
      }
      if (w.count++ < perMinute) send(chat.chatId, n);
      else w.overflow.push(n.title);
    }
  });

  return () => {
    off();
    for (const w of windows.values()) clearTimeout(w.timer);
    windows.clear();
  };
}
