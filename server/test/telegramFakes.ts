import type { InlineKeyboard, TelegramApi, TgUpdate } from '../src/telegram/api.ts';

export type Sent = { method: string; chatId?: number; messageId?: number; text?: string; html?: boolean; keyboard?: InlineKeyboard | null; id?: string };

/** Records every Telegram call; message ids count from 100. */
/** files: file_id -> content, served by getFile / downloadFile. */
export function fakeTelegram(o: { failHtml?: boolean; files?: Record<string, Uint8Array> } = {}) {
  const sent: Sent[] = [];
  let next = 100;
  const api: TelegramApi = {
    async getMe() { return { id: 1, username: 'marion_test_bot' }; },\n    async setMyCommands() {},
    getUpdates: (_offset, _timeout, signal) =>
      new Promise((resolve) => signal?.addEventListener('abort', () => resolve([]), { once: true })), // like a long poll with no news
    async sendMessage(chatId, text, opts = {}) {
      if (o.failHtml && opts.html) { const { TelegramError } = await import('../src/telegram/api.ts'); throw new TelegramError("Bad Request: can't parse entities", 400); }
      sent.push({ method: 'sendMessage', chatId, text, html: !!opts.html, keyboard: opts.keyboard });
      return { message_id: next++ };
    },
    async editMessageText(chatId, messageId, text, opts = {}) {
      if (o.failHtml && opts.html) { const { TelegramError } = await import('../src/telegram/api.ts'); throw new TelegramError("Bad Request: can't parse entities", 400); }
      sent.push({ method: 'editMessageText', chatId, messageId, text, html: !!opts.html, keyboard: opts.keyboard });
    },
    async sendChatAction(chatId) { sent.push({ method: 'sendChatAction', chatId }); },
    async answerCallbackQuery(id, text) { sent.push({ method: 'answerCallbackQuery', id, text }); },
    async getFile(fileId) {
      const f = o.files?.[fileId];
      if (!f) throw new Error(`fichier inconnu ${fileId}`);
      return { file_path: `files/${fileId}`, file_size: f.byteLength };
    },
    async downloadFile(path, max) {
      const f = o.files?.[path.slice('files/'.length)];
      if (!f) throw new Error('introuvable');
      if (f.byteLength > max) throw new Error('Fichier trop volumineux');
      return f;
    },
  };
  /** Messages as the user sees them now: last text of each message id. */
  const screen = () => {
    const byId = new Map<number, string>();
    let id = 100;
    for (const s of sent) {
      if (s.method === 'sendMessage') byId.set(id++, s.text!);
      if (s.method === 'editMessageText') byId.set(s.messageId!, s.text!);
    }
    return [...byId.values()];
  };
  return { api, sent, screen };
}

let updateId = 1;
export const textUpdate = (chatId: number, text: string, extra: object = {}): TgUpdate => ({
  update_id: updateId++,
  message: { message_id: updateId, chat: { id: chatId, type: 'private', first_name: 'Marie' }, from: { id: chatId, is_bot: false }, text, ...extra },
});
export const callbackUpdate = (chatId: number, data: string, fromId = chatId): TgUpdate => ({
  update_id: updateId++,
  callback_query: { id: `cb${updateId}`, from: { id: fromId }, message: { message_id: 1, chat: { id: chatId, type: 'private' } }, data },
});
