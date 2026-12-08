// Minimal Telegram Bot API client over native fetch. The token sits in every URL path: never let it reach a log or an error.

export type TgChat = { id: number; type: string; first_name?: string; last_name?: string; username?: string; title?: string };
export type TgPhotoSize = { file_id: string; file_size?: number; width: number; height: number };
export type TgMessage = {
  message_id: number; chat: TgChat; from?: { id: number; is_bot: boolean; first_name?: string; username?: string };
  text?: string; caption?: string; media_group_id?: string; photo?: TgPhotoSize[];
  voice?: { file_id: string; duration: number; mime_type?: string; file_size?: number };
  document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
};
export type TgCallback = { id: string; from: { id: number }; message?: { message_id: number; chat: TgChat }; data?: string };
export type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: TgCallback };
export type InlineKeyboard = { text: string; callback_data: string }[][];

export type TelegramApi = {
  getMe(): Promise<{ id: number; username: string }>;
  setMyCommands(commands: { command: string; description: string }[]): Promise<void>;
  getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TgUpdate[]>;
  sendMessage(chatId: number, text: string, o?: { html?: boolean; keyboard?: InlineKeyboard }): Promise<{ message_id: number }>;
  editMessageText(chatId: number, messageId: number, text: string, o?: { html?: boolean; keyboard?: InlineKeyboard | null }): Promise<void>;
  sendChatAction(chatId: number, action: 'typing'): Promise<void>;
  answerCallbackQuery(id: string, text?: string): Promise<void>;
  getFile(fileId: string): Promise<{ file_path: string; file_size?: number }>;
  downloadFile(filePath: string, maxBytes: number): Promise<Uint8Array>;
};

export class TelegramError extends Error {
  readonly code: number;
  readonly retryAfter: number | undefined;
  constructor(message: string, code: number, retryAfter?: number) {
    super(message);
    this.name = 'TelegramError';
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Removes the bot token (alone or inside /bot<token>/ paths) from any text. */
export function redact(text: string, token: string): string {
  let out = text;
  if (token) out = out.split(token).join('[TELEGRAM_TOKEN]');
  // A token is "<digits>:<35 chars>"; catch it even when the caller passed another one.
  return out.replace(/(?<![0-9])\d{5,}:[A-Za-z0-9_-]{30,}/g, '[TELEGRAM_TOKEN]');
}

const REQUEST_TIMEOUT_MS = 20_000;

export function createTelegramApi(o: { token: string; fetch?: typeof fetch; base?: string }): TelegramApi {
  const doFetch = o.fetch ?? fetch;
  const base = o.base ?? 'https://api.telegram.org';
  const clean = (e: unknown) => redact(e instanceof Error ? e.message : String(e), o.token);

  async function call<T>(method: string, params: object, timeoutMs = REQUEST_TIMEOUT_MS, signal?: AbortSignal): Promise<T> {
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await doFetch(`${base}/bot${o.token}/${method}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(params),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (e) {
      if (signal?.aborted) throw e;
      throw new TelegramError(`Telegram injoignable (${method}) : ${clean(e)}`, 0);
    }
    let body: { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } };
    try { body = await res.json(); } catch { throw new TelegramError(`Réponse illisible de Telegram (${method}, HTTP ${res.status})`, res.status); }
    if (!body.ok) throw new TelegramError(redact(`Telegram ${method} : ${body.description ?? `HTTP ${res.status}`}`, o.token), body.error_code ?? res.status, body.parameters?.retry_after);
    return body.result as T;
  }

  const markup = (k: InlineKeyboard | null | undefined) => (k === undefined ? {} : { reply_markup: { inline_keyboard: k ?? [] } });

  return {
    getMe: () => call('getMe', {}),
    setMyCommands: async (commands) => { await call('setMyCommands', { commands }); },
    getUpdates: (offset, timeoutSec, signal) =>
      call('getUpdates', { offset, timeout: timeoutSec, allowed_updates: ['message', 'callback_query'] }, (timeoutSec + 10) * 1000, signal),
    sendMessage: (chatId, text, opts = {}) =>
      call('sendMessage', { chat_id: chatId, text, ...(opts.html ? { parse_mode: 'HTML' } : {}), link_preview_options: { is_disabled: true }, ...markup(opts.keyboard) }),
    editMessageText: async (chatId, messageId, text, opts = {}) => {
      try {
        await call('editMessageText', { chat_id: chatId, message_id: messageId, text, ...(opts.html ? { parse_mode: 'HTML' } : {}), link_preview_options: { is_disabled: true }, ...markup(opts.keyboard) });
      } catch (e) {
        // Editing with the same text is not an error worth surfacing.
        if (e instanceof TelegramError && /message is not modified/i.test(e.message)) return;
        throw e;
      }
    },
    sendChatAction: async (chatId, action) => { await call('sendChatAction', { chat_id: chatId, action }); },
    answerCallbackQuery: async (id, text) => { await call('answerCallbackQuery', { callback_query_id: id, ...(text ? { text } : {}) }); },
    getFile: (fileId) => call('getFile', { file_id: fileId }),
    async downloadFile(filePath, maxBytes) {
      let res: Response;
      try { res = await doFetch(`${base}/file/bot${o.token}/${filePath}`, { signal: AbortSignal.timeout(60_000) }); } catch (e) {
        throw new TelegramError(`Téléchargement impossible : ${clean(e)}`, 0);
      }
      if (!res.ok || !res.body) throw new TelegramError(`Téléchargement impossible (HTTP ${res.status})`, res.status);
      const declared = Number(res.headers.get('content-length'));
      if (declared > maxBytes) throw new TelegramError('Fichier trop volumineux', 413);
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new TelegramError('Fichier trop volumineux', 413);
        chunks.push(chunk);
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) { out.set(c, at); at += c.byteLength; }
      return out;
    },
  };
}
