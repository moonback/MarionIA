import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from '../events.ts';
import type { McpManager } from '../mcp.ts';
import type { AgentEvent, Conversation, LlmClient } from '../types.ts';
import { runAgent, MAX_STEPS } from '../agent.ts';
import { addMessage, createConversation, getConversation } from '../conversations.ts';
import { getCostSince, getSettings } from '../db.ts';
import { getPersona } from '../personas.ts';
import { memoryContext } from '../tools/memory.ts';
import { generateTitle, startOfDay, toolsFor } from '../chatTurn.ts';
import { redact, TelegramError, type TelegramApi, type TgCallback, type TgMessage, type TgUpdate } from './api.ts';
import { escapeHtml, formatForTelegram, plainChunks, TG_MAX } from './format.ts';
import type { Pairing } from './pairing.ts';

export type BridgeDeps = {
  db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; mcp?: McpManager; now: () => Date;
  api: TelegramApi; pairing: Pairing; log: (msg: string) => void;
  /** Unanswered approval = refusal after this delay. */
  approvalTimeoutMs?: number;
  /** Minimum delay between two edits of the streamed answer (Telegram rate limits edits). */
  editIntervalMs?: number;
  typingIntervalMs?: number;
};
export type Bridge = { handle(u: TgUpdate): Promise<void>; abortAll(): void; busy(chatId: number): boolean };

export const HELP = [
  '<b>Marion sur Telegram</b>',
  'Écris-moi comme dans l’application : je garde le fil de la conversation.',
  '',
  '/nouveau — nouvelle conversation',
  '/stop — interrompre la réponse en cours',
  '/cout — dépense du jour',
  '/aide — cette aide',
  '',
  'Les actions sensibles (écrire un fichier, planifier une tâche…) attendent ton accord par des boutons.',
].join('\n');
export const BUSY = 'Je réponds encore au message précédent (/stop pour l’interrompre).';
const APPROVAL_TIMEOUT_MS = 10 * 60_000;
const ARGS_PREVIEW = 300;

const chatName = (m: TgMessage) =>
  [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || (m.chat.username ? `@${m.chat.username}` : String(m.chat.id));
const money = (n: number) => `${n.toFixed(n < 0.1 ? 3 : 2)} $`;
const errText = (e: unknown) => redact(e instanceof Error ? e.message : String(e), '');
const isParseError = (e: unknown) => e instanceof TelegramError && e.code === 400 && /parse entities|can't find end/i.test(e.message);

export function createBridge(d: BridgeDeps): Bridge {
  const { db, api, pairing, log } = d;
  const runs = new Map<number, AbortController>();
  type Pending = { chatId: number; messageId: number | null; html: string; decide: (ok: boolean, label: string) => void };
  const approvals = new Map<string, Pending>();

  /** Sends HTML messages, falling back to plain text when Telegram refuses the markup. */
  async function sendFormatted(chatId: number, markdown: string, editId?: number): Promise<void> {
    const chunks = formatForTelegram(markdown);
    for (let i = 0; i < chunks.length; i++) {
      try {
        if (i === 0 && editId !== undefined) await api.editMessageText(chatId, editId, chunks[i], { html: true });
        else await api.sendMessage(chatId, chunks[i], { html: true });
      } catch (e) {
        if (!isParseError(e)) throw e;
        // Same content, without markup: the rest of the answer goes plain too.
        const rest = plainChunks(markdown);
        if (i === 0 && editId !== undefined) { await api.editMessageText(chatId, editId, rest[0]); rest.shift(); }
        for (const p of rest) await api.sendMessage(chatId, p);
        return;
      }
    }
  }

  function linkedConversation(chatId: number): Conversation {
    const row = db.prepare('SELECT conversation_id FROM telegram_links WHERE chat_id = ?').get(chatId) as { conversation_id: string | null } | undefined;
    const conv = row?.conversation_id ? getConversation(db, row.conversation_id) : null;
    return conv && conv.kind === 'chat' ? conv : newConversation(chatId);
  }

  function newConversation(chatId: number): Conversation {
    const s = getSettings(db);
    const conv = createConversation(db, { kind: 'chat', model: s.telegramModel || s.defaultModel, channel: 'telegram' });
    db.prepare(`INSERT INTO telegram_links (chat_id, conversation_id, updated_at) VALUES (?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET conversation_id = excluded.conversation_id, updated_at = excluded.updated_at`)
      .run(chatId, conv.id, d.now().toISOString());
    return conv;
  }

  /** Streams one answer into a Telegram message, edited at most every editIntervalMs. */
  function liveAnswer(chatId: number, queue: (fn: () => Promise<unknown>) => Promise<void>) {
    const interval = d.editIntervalMs ?? 1500;
    let text = '';
    let messageId: number | null = null;
    let last = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const preview = () => (text.length > TG_MAX - 10 ? `${text.slice(0, TG_MAX - 10)}…` : `${text} ▍`);
    const flush = () => {
      timer = null;
      last = Date.now();
      if (!text.trim()) return;
      void queue(async () => {
        if (messageId === null) messageId = (await api.sendMessage(chatId, preview())).message_id;
        else await api.editMessageText(chatId, messageId, preview());
      });
    };
    return {
      append(t: string) {
        text += t;
        if (timer) return;
        const wait = interval - (Date.now() - last);
        if (wait <= 0) flush(); else timer = setTimeout(flush, wait);
      },
      /** Final, formatted version; resets for the next step. */
      async finish(suffix = ''): Promise<boolean> {
        if (timer) { clearTimeout(timer); timer = null; }
        const final = (text + suffix).trim();
        const hadText = !!text.trim();
        text = '';
        if (!final) return hadText;
        await queue(async () => {
          const id = messageId;
          messageId = null;
          await sendFormatted(chatId, final, id ?? undefined);
        });
        return true;
      },
    };
  }

  async function runTurn(chatId: number, userText: string, ac: AbortController): Promise<void> {
    // Telegram calls for one chat run in order: an edit never overtakes the message it edits.
    let chain: Promise<unknown> = Promise.resolve();
    const queue = (fn: () => Promise<unknown>) => {
      const p = chain.then(fn).catch((e) => log(`Telegram : envoi impossible : ${errText(e)}`));
      chain = p;
      return p as Promise<void>;
    };
    const settings = getSettings(db);
    const spent = getCostSince(db, startOfDay(d.now()));
    if (spent >= settings.dailyCostCap) {
      await queue(() => api.sendMessage(chatId, `Plafond de coût du jour atteint (${money(spent)} / ${money(settings.dailyCostCap)}). Tu peux le relever dans Réglages.`));
      return;
    }
    const conv = linkedConversation(chatId);
    addMessage(db, { conversationId: conv.id, role: 'user', content: userText });
    d.bus.emit({ type: 'conversation_updated', conversationId: conv.id });
    const persona = conv.personaId === null ? null : getPersona(db, conv.personaId);

    const typing = () => void api.sendChatAction(chatId, 'typing').catch(() => {});
    typing();
    const typingTimer = setInterval(typing, d.typingIntervalMs ?? 4000);
    const answer = liveAnswer(chatId, queue);
    let answered = false;
    // One activity message per turn, listing the tools used.
    const activity = new Map<string, string>();
    let activityId: Promise<number | null> | null = null;
    const showActivity = () => {
      const body = [...activity.values()].join('\n');
      if (!activityId) {
        let resolve!: (id: number | null) => void;
        activityId = new Promise((r) => { resolve = r; });
        void queue(async () => { try { resolve((await api.sendMessage(chatId, body)).message_id); } catch (e) { resolve(null); throw e; } });
      } else {
        const idP = activityId;
        void queue(async () => { const id = await idP; if (id !== null) await api.editMessageText(chatId, id, [...activity.values()].join('\n')); });
      }
    };

    const onEvent = (e: AgentEvent) => {
      if (e.type === 'delta') answer.append(e.text);
      else if (e.type === 'tool_call') {
        void answer.finish().then((had) => { answered ||= had; });
        activity.set(e.id, `🔧 ${e.name}…`);
        showActivity();
      } else if (e.type === 'tool_result') {
        activity.set(e.id, `${e.isError ? '⚠️' : '✅'} ${e.name}`);
        showActivity();
      }
    };

    try {
      const reason = await runAgent({
        db, client: d.client, conversationId: conv.id, model: conv.model, tools: toolsFor(d.mcp, persona), persona: persona?.instructions,
        ctx: { db, client: d.client, mode: 'interactive', conversationId: conv.id, bus: d.bus, workspaceDir: d.workspaceDir, now: d.now },
        extra: [await memoryContext(db, userText, d.client)],
        onEvent, signal: ac.signal,
        approve: (call) => askApproval(chatId, call, ac.signal, queue),
      });
      const suffix = reason === 'max_steps' ? `\n\n_(arrêtée après ${MAX_STEPS} étapes)_` : reason === 'aborted' ? '\n\n⏹️ Interrompu.' : '';
      answered = (await answer.finish(suffix)) || answered;
      if (!answered && reason === 'stop') await queue(() => api.sendMessage(chatId, '(pas de réponse)'));
      if (!conv.title && !ac.signal.aborted) {
        try { await generateTitle(db, d.client, conv.id); } catch { /* title failure is ignored */ }
      }
    } catch (e) {
      if (ac.signal.aborted) {
        if (!(await answer.finish('\n\n⏹️ Interrompu.'))) await queue(() => api.sendMessage(chatId, '⏹️ Interrompu.'));
      } else {
        await answer.finish();
        await queue(() => api.sendMessage(chatId, `⚠️ ${errText(e)}`.slice(0, TG_MAX)));
      }
    } finally {
      clearInterval(typingTimer);
      await chain;
      d.bus.emit({ type: 'conversation_updated', conversationId: conv.id });
    }
  }

  function askApproval(chatId: number, call: { id: string; name: string; args: unknown }, signal: AbortSignal,
    queue: (fn: () => Promise<unknown>) => Promise<void>): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      if (signal.aborted) return resolve(false);
      const token = randomBytes(9).toString('base64url'); // callback_data is limited to 64 bytes
      let args = JSON.stringify(call.args, null, 1) ?? '';
      if (args.length > ARGS_PREVIEW) args = `${args.slice(0, ARGS_PREVIEW)}…`;
      const html = `Marion veut utiliser <b>${escapeHtml(call.name)}</b> :\n<pre>${escapeHtml(args)}</pre>`;
      const entry: Pending = { chatId, messageId: null, html, decide: () => {} };
      let done = false;
      entry.decide = (ok, label) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        approvals.delete(token);
        resolve(ok);
        void queue(async () => { if (entry.messageId !== null) await api.editMessageText(chatId, entry.messageId, `${html}\n${label}`, { html: true, keyboard: null }); });
      };
      const timer = setTimeout(() => entry.decide(false, '⌛ Expiré : refusé.'), d.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS);
      const onAbort = () => entry.decide(false, '⏹️ Annulé : refusé.');
      signal.addEventListener('abort', onAbort);
      approvals.set(token, entry);
      void queue(async () => {
        const sent = await api.sendMessage(chatId, html, {
          html: true, keyboard: [[{ text: '✅ Approuver', callback_data: `ap:${token}:1` }, { text: '❌ Refuser', callback_data: `ap:${token}:0` }]],
        });
        entry.messageId = sent.message_id;
        if (done) await api.editMessageText(chatId, sent.message_id, `${html}\n⏹️ Annulé : refusé.`, { html: true, keyboard: null });
      });
    });
  }

  async function onCallback(q: TgCallback): Promise<void> {
    const m = q.data?.match(/^ap:([\w-]{1,32}):([01])$/);
    const entry = m ? approvals.get(m[1]) : undefined;
    if (!m || !entry || q.message?.chat.id !== entry.chatId || q.from.id !== entry.chatId || !pairing.isAllowed(entry.chatId)) {
      await api.answerCallbackQuery(q.id, 'Action expirée.').catch(() => {});
      return;
    }
    const ok = m[2] === '1';
    entry.decide(ok, ok ? '✅ Approuvé.' : '❌ Refusé.');
    await api.answerCallbackQuery(q.id, ok ? 'Approuvé' : 'Refusé').catch(() => {});
  }

  async function onMessage(msg: TgMessage): Promise<void> {
    if (msg.chat.type !== 'private' || msg.from?.is_bot) return;
    const chatId = msg.chat.id;
    const text = (msg.text ?? msg.caption ?? '').trim();
    const cmd = text.match(/^\/([a-zA-Z_]+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
    const name = cmd?.[1].toLowerCase();

    if (!pairing.isAllowed(chatId)) {
      // Strangers get nothing, except feedback on a pairing attempt while a code is pending.
      if (name !== 'start' || !cmd?.[2]) return;
      const r = pairing.redeem({ id: chatId, name: chatName(msg) }, cmd[2]);
      const reply = {
        ok: `Appairage réussi ✅\n\n${HELP}`,
        invalid: 'Code incorrect.',
        expired: 'Code expiré : génères-en un nouveau dans Réglages → Telegram.',
        locked: 'Trop d’essais : génères-en un nouveau dans Réglages → Telegram.',
        none: null,
      }[r];
      if (reply) await api.sendMessage(chatId, reply, { html: r === 'ok' });
      if (r === 'ok') log(`Telegram : discussion ${chatId} appairée.`);
      return;
    }

    if (name === 'start' || name === 'aide' || name === 'help') { await api.sendMessage(chatId, HELP, { html: true }); return; }
    if (name === 'stop') {
      const run = runs.get(chatId);
      if (run) run.abort();
      else await api.sendMessage(chatId, 'Rien en cours.');
      return;
    }
    if (name === 'cout') {
      const s = getSettings(db);
      await api.sendMessage(chatId, `Dépense du jour : ${money(getCostSince(db, startOfDay(d.now())))} sur un plafond de ${money(s.dailyCostCap)}.`);
      return;
    }
    if (name === 'nouveau' || name === 'new') {
      if (runs.has(chatId)) { await api.sendMessage(chatId, BUSY); return; }
      newConversation(chatId);
      await api.sendMessage(chatId, 'Nouvelle conversation ✨');
      return;
    }
    if (cmd) { await api.sendMessage(chatId, 'Commande inconnue. /aide pour la liste.'); return; }
    if (!text) {
      if (msg.photo || msg.voice || msg.document) await api.sendMessage(chatId, 'Pour l’instant, je ne lis que les messages texte.');
      return;
    }
    if (runs.has(chatId)) { await api.sendMessage(chatId, BUSY); return; }
    // Claimed before any await: two messages in the same batch cannot both start a run.
    const ac = new AbortController();
    runs.set(chatId, ac);
    try { await runTurn(chatId, text, ac); } finally { runs.delete(chatId); }
  }

  return {
    async handle(u) {
      if (u.callback_query) return onCallback(u.callback_query);
      if (u.message) return onMessage(u.message);
    },
    abortAll() { for (const ac of runs.values()) ac.abort(); },
    busy: (chatId) => runs.has(chatId),
  };
}
