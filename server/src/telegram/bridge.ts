import { randomBytes } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from '../events.ts';
import type { McpManager } from '../mcp.ts';
import type { AgentEvent, ContentPart, Conversation, LlmClient } from '../types.ts';
import { runAgent, MAX_STEPS } from '../agent.ts';
import { addMessage, createConversation, getConversation } from '../conversations.ts';
import { getCostSince, getSettings, recordUsage } from '../db.ts';
import { getPersona } from '../personas.ts';
import { memoryContext } from '../tools/memory.ts';
import { generateTitle, startOfDay, textOf, toolsFor } from '../chatTurn.ts';
import { monthlyCapReached } from '../budget.ts';
import { docKind, extractDocument, fileBlock } from '../extract.ts';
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
  /** How long to wait for the other photos of an album. */
  albumWaitMs?: number;
};
export type Bridge = {
  handle(u: TgUpdate): Promise<void>; abortAll(): void; busy(chatId: number): boolean;
  /** The conversation a run is answering in this chat right now, if any. */
  activeConversation(chatId: number): string | null;
  /** Sends Markdown as formatted messages (plain text if Telegram refuses the markup). */
  sendMarkdown(chatId: number, markdown: string): Promise<void>;
};

export const HELP = [
  '<b>Marion sur Telegram</b>',
  'Écris-moi comme dans l’application : je garde le fil de la conversation. Tu peux aussi m’envoyer des photos, des documents (PDF, DOCX, texte) et des messages vocaux.',
  '',
  '/menu — ouvrir le menu interactif',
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
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_DOC_BYTES = 10 * 1024 * 1024;
export const MAX_VOICE_BYTES = 5 * 1024 * 1024;
export const MAX_VOICE_SECONDS = 120;
const MAX_IMAGES = 4; // as in the web chat
const IMAGE_MIME = /^image\/(jpeg|png|webp|gif)$/;
const TRANSCRIBE_PROMPT = 'Transcris fidèlement ce message vocal, dans sa langue d’origine. Réponds uniquement par la transcription, sans guillemets ni commentaire.';
/** Content of the turn, or null when the bridge has already answered (unsupported, too big, disabled…). */
type Input = string | ContentPart[] | null;

const chatName = (m: TgMessage) =>
  [m.chat.first_name, m.chat.last_name].filter(Boolean).join(' ') || (m.chat.username ? `@${m.chat.username}` : String(m.chat.id));
const money = (n: number) => `${n.toFixed(n < 0.1 ? 3 : 2)} $`;
const errText = (e: unknown) => redact(e instanceof Error ? e.message : String(e), '');
const isParseError = (e: unknown) => e instanceof TelegramError && e.code === 400 && /parse entities|can't find end/i.test(e.message);

export function createBridge(d: BridgeDeps): Bridge {
  const { db, api, pairing, log } = d;
  const runs = new Map<number, AbortController>();
  const runConversation = new Map<number, string>();
  const albums = new Map<string, TgMessage[]>();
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

  function linkTo(chatId: number, conversationId: string): void {
    db.prepare(`INSERT INTO telegram_links (chat_id, conversation_id, updated_at) VALUES (?,?,?)
      ON CONFLICT(chat_id) DO UPDATE SET conversation_id = excluded.conversation_id, updated_at = excluded.updated_at`)
      .run(chatId, conversationId, d.now().toISOString());
  }

  function newConversation(chatId: number): Conversation {
    const s = getSettings(db);
    const conv = createConversation(db, { kind: 'chat', model: s.telegramModel || s.defaultModel, channel: 'telegram' });
    linkTo(chatId, conv.id);
    return conv;
  }

  /** The daily or monthly cap message, or null when there is room left. With a model, its own monthly cap counts too. */
  function capReached(model = ''): string | null {
    const s = getSettings(db);
    const spent = getCostSince(db, startOfDay(d.now()));
    if (spent >= s.dailyCostCap) return `Plafond de coût du jour atteint (${money(spent)} / ${money(s.dailyCostCap)}). Tu peux le relever dans Réglages.`;
    return monthlyCapReached(db, d.now(), model);
  }

  const menuKeyboard = () => [
    [{ text: '💬 Nouvelle conversation', callback_data: 'menu:new' }, { text: '📚 Conversations', callback_data: 'menu:recent' }],
    [{ text: '📊 État', callback_data: 'menu:status' }, { text: '💰 Dépenses', callback_data: 'menu:cost' }],
    [{ text: '⏹ Arrêter', callback_data: 'menu:stop' }, { text: '❓ Aide', callback_data: 'menu:help' }],
  ];

  function linkedConversationId(chatId: number): string | null {
    const row = db.prepare('SELECT conversation_id FROM telegram_links WHERE chat_id = ?').get(chatId) as { conversation_id: string | null } | undefined;
    return row?.conversation_id ?? null;
  }

  async function showMenu(chatId: number, messageId?: number, heading = 'Centre de contrôle <b>MarionIA</b>'): Promise<void> {
    const id = linkedConversationId(chatId);
    const conv = id ? getConversation(db, id) : null;
    const current = conv?.kind === 'chat' ? escapeHtml(conv.title ?? 'Conversation sans titre') : 'Aucune conversation sélectionnée';
    const body = `${heading}\n\n<b>Conversation :</b> ${current}\nChoisis une action dans le menu.`;
    if (messageId !== undefined) await api.editMessageText(chatId, messageId, body, { html: true, keyboard: menuKeyboard() });
    else await api.sendMessage(chatId, body, { html: true, keyboard: menuKeyboard() });
  }

  async function showRecent(chatId: number, messageId: number): Promise<void> {
    const rows = db.prepare("SELECT id, title FROM conversations WHERE kind = 'chat' AND archived = 0 ORDER BY pinned DESC, updated_at DESC LIMIT 6").all() as { id: string; title: string | null }[];
    const keyboard = rows.map((row) => [{ text: (row.title ?? 'Conversation sans titre').slice(0, 60), callback_data: `menu:open:${row.id}` }]);
    keyboard.push([{ text: '⬅️ Retour au menu', callback_data: 'menu:home' }]);
    const body = rows.length ? '<b>Conversations récentes</b>\nSélectionne une conversation :' : 'Aucune conversation disponible.';
    await api.editMessageText(chatId, messageId, body, { html: true, keyboard });
  }

  async function handleMenuCallback(q: TgCallback, chatId: number): Promise<boolean> {
    const data = q.data ?? '';
    if (!data.startsWith('menu:')) return false;
    const messageId = q.message!.message_id;
    if (data === 'menu:home') await showMenu(chatId, messageId);
    else if (data === 'menu:new') {
      if (runs.has(chatId)) await api.editMessageText(chatId, messageId, BUSY, { keyboard: [[{ text: '⬅️ Retour', callback_data: 'menu:home' }]] });
      else {
        const conv = newConversation(chatId);
        await api.editMessageText(chatId, messageId, `Nouvelle conversation créée ✨\nModèle : ${escapeHtml(conv.model)}`, { keyboard: [[{ text: '🏠 Menu principal', callback_data: 'menu:home' }]] });
      }
    } else if (data === 'menu:recent') await showRecent(chatId, messageId);
    else if (data.startsWith('menu:open:')) {
      const id = data.slice('menu:open:'.length);
      const conv = /^[0-9a-f-]{36}$/i.test(id) ? getConversation(db, id) : null;
      if (!conv || conv.kind !== 'chat' || conv.archived) {
        await api.answerCallbackQuery(q.id, 'Conversation indisponible.');
        return true;
      }
      if (runs.has(chatId)) {
        await api.answerCallbackQuery(q.id, 'Une réponse est en cours (/stop).');
        return true;
      }
      linkTo(chatId, conv.id);
      await api.editMessageText(chatId, messageId, `Conversation active : <b>${escapeHtml(conv.title ?? 'Sans titre')}</b>`, { html: true, keyboard: [[{ text: '🏠 Menu principal', callback_data: 'menu:home' }]] });
    } else if (data === 'menu:status') {
      const id = linkedConversationId(chatId);
      const conv = id ? getConversation(db, id) : null;
      const body = [
        '<b>État de MarionIA</b>',
        `• Telegram : opérationnel`,
        `• Exécution : ${runs.has(chatId) ? 'en cours' : 'au repos'}`,
        `• Modèle : ${escapeHtml(conv?.model ?? (getSettings(db).telegramModel || getSettings(db).defaultModel))}`,
        `• Conversation : ${escapeHtml(conv?.title ?? 'aucune')}`,
      ].join('\n');
      await api.editMessageText(chatId, messageId, body, { html: true, keyboard: [[{ text: '🔄 Actualiser', callback_data: 'menu:status' }], [{ text: '⬅️ Retour', callback_data: 'menu:home' }]] });
    } else if (data === 'menu:cost') {
      const s = getSettings(db);
      const spent = getCostSince(db, startOfDay(d.now()));
      await api.editMessageText(chatId, messageId, `<b>Dépenses du jour</b>\n${money(spent)} consommés sur ${money(s.dailyCostCap)}.`, { html: true, keyboard: [[{ text: '🔄 Actualiser', callback_data: 'menu:cost' }], [{ text: '⬅️ Retour', callback_data: 'menu:home' }]] });
    } else if (data === 'menu:help') {
      await api.editMessageText(chatId, messageId, HELP, { html: true, keyboard: [[{ text: '🏠 Menu principal', callback_data: 'menu:home' }]] });
    } else if (data === 'menu:stop') {
      const run = runs.get(chatId);
      if (run) run.abort();
      await api.answerCallbackQuery(q.id, run ? 'Interruption demandée.' : 'Aucune exécution en cours.');
      await showMenu(chatId, messageId);
      return true;
    } else return false;
    await api.answerCallbackQuery(q.id).catch(() => {});
    return true;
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

  async function runTurn(chatId: number, content: string | ContentPart[], ac: AbortController): Promise<void> {
    const userText = textOf(content);
    // Telegram calls for one chat run in order: an edit never overtakes the message it edits.
    let chain: Promise<unknown> = Promise.resolve();
    const queue = (fn: () => Promise<unknown>) => {
      const p = chain.then(fn).catch((e) => log(`Telegram : envoi impossible : ${errText(e)}`));
      chain = p;
      return p as Promise<void>;
    };
    const cap = capReached();
    if (cap) { await queue(() => api.sendMessage(chatId, cap)); return; }
    const conv = linkedConversation(chatId);
    const modelCap = monthlyCapReached(db, d.now(), conv.model);
    if (modelCap) { await queue(() => api.sendMessage(chatId, modelCap)); return; }
    runConversation.set(chatId, conv.id);
    addMessage(db, { conversationId: conv.id, role: 'user', content });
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
        extra: [await memoryContext(db, userText, d.client, persona?.id ?? null)],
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
      runConversation.delete(chatId);
      await chain;
      d.bus.emit({ type: 'conversation_updated', conversationId: conv.id });
    }
  }

  async function download(fileId: string, max: number): Promise<Uint8Array> {
    const f = await api.getFile(fileId);
    if ((f.file_size ?? 0) > max) throw new TelegramError('Fichier trop volumineux', 413);
    return api.downloadFile(f.file_path, max);
  }

  /** Turns one message (or an album) into the content of a turn. */
  async function prepareInput(chatId: number, msgs: TgMessage[]): Promise<Input> {
    const say = (t: string, html = false) => api.sendMessage(chatId, t, { html }).then(() => null);
    const text = msgs.map((m) => (m.text ?? m.caption ?? '').trim()).find(Boolean) ?? '';

    const voice = msgs.find((m) => m.voice)?.voice;
    if (voice) {
      const model = getSettings(db).telegramTranscriptionModel;
      if (!model) return say('Les messages vocaux ne sont pas activés : choisis un modèle de transcription dans Réglages → Telegram.');
      if (voice.duration > MAX_VOICE_SECONDS) return say(`Message vocal trop long (${MAX_VOICE_SECONDS / 60} min maximum).`);
      const cap = capReached(model);
      if (cap) return say(cap);
      void api.sendChatAction(chatId, 'typing').catch(() => {});
      const audio = await download(voice.file_id, MAX_VOICE_BYTES);
      const conv = linkedConversation(chatId);
      const r = await d.client.complete({
        model,
        messages: [{ role: 'user', content: [
          { type: 'text', text: TRANSCRIBE_PROMPT },
          { type: 'input_audio', input_audio: { data: Buffer.from(audio).toString('base64'), format: 'ogg' } },
        ] }],
      });
      recordUsage(db, { conversationId: conv.id, model, ...r.usage });
      const heard = r.content.trim();
      if (!heard) return say('Je n’ai rien compris dans ce message vocal.');
      await api.sendMessage(chatId, `🎤 <blockquote>${escapeHtml(heard)}</blockquote>`, { html: true });
      return heard;
    }

    const parts: ContentPart[] = text ? [{ type: 'text', text }] : [];
    const images: { id: string; mime: string }[] = [];
    for (const m of msgs) {
      if (m.photo?.length) {
        // Largest size that fits; Telegram lists them smallest first.
        const fit = m.photo.filter((p) => (p.file_size ?? 0) <= MAX_IMAGE_BYTES);
        const best = (fit.length ? fit : m.photo).at(-1)!;
        images.push({ id: best.file_id, mime: 'image/jpeg' });
      } else if (m.document) {
        const doc = m.document;
        const name = doc.file_name ?? 'document';
        if (IMAGE_MIME.test(doc.mime_type ?? '')) { images.push({ id: doc.file_id, mime: doc.mime_type! }); continue; }
        const kind = docKind(name, doc.mime_type);
        if (!kind) return say(`Je ne sais pas lire « ${name} » : envoie un PDF, un DOCX ou un fichier texte.`);
        if ((doc.file_size ?? 0) > MAX_DOC_BYTES) return say(`« ${name} » est trop volumineux (${MAX_DOC_BYTES / 1024 / 1024} Mo maximum).`);
        void api.sendChatAction(chatId, 'typing').catch(() => {});
        const extracted = await extractDocument(kind, await download(doc.file_id, MAX_DOC_BYTES));
        if (!extracted.trim()) return say(`Je n’ai trouvé aucun texte dans « ${name} » (document scanné ?).`);
        parts.push({ type: 'text', text: fileBlock(name, extracted) });
      }
    }
    if (images.length) {
      const model = linkedConversation(chatId).model;
      const info = (await d.client.listModels().catch(() => [])).find((m) => m.id === model);
      if (info && !info.vision) return say(`Le modèle ${model} ne lit pas les images. Choisis un modèle compatible pour cette conversation.`);
      if (images.length > MAX_IMAGES) await api.sendMessage(chatId, `Je ne regarde que les ${MAX_IMAGES} premières images.`);
      for (const img of images.slice(0, MAX_IMAGES)) {
        const bytes = await download(img.id, MAX_IMAGE_BYTES);
        parts.push({ type: 'image_url', image_url: { url: `data:${img.mime};base64,${Buffer.from(bytes).toString('base64')}` } });
      }
    }
    if (!parts.length) return null;
    return parts.length === 1 && parts[0].type === 'text' && parts[0].text === text ? text : parts;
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
    const chatId = q.message?.chat.id;
    if (chatId === undefined || q.message?.chat.type !== 'private') {
      await api.answerCallbackQuery(q.id, 'Action expirée.').catch(() => {});
      return;
    }
    if ((q.data ?? '').startsWith('menu:')) {
      if (q.from.id !== chatId || !pairing.isAllowed(chatId)) {
        await api.answerCallbackQuery(q.id, 'Action non autorisée.').catch(() => {});
        return;
      }
      if (await handleMenuCallback(q, chatId)) return;
    }
    const job = q.data?.match(/^job:([0-9a-f-]{36})$/);
    if (job) return resumeHere(q, job[1]);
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

  /** "Continuer ici" under a notification: this chat now talks in that conversation. */
  async function resumeHere(q: TgCallback, conversationId: string): Promise<void> {
    const chatId = q.message?.chat.id;
    const conv = getConversation(db, conversationId);
    if (chatId === undefined || q.from.id !== chatId || !pairing.isAllowed(chatId) || !conv) {
      await api.answerCallbackQuery(q.id, 'Conversation introuvable.').catch(() => {});
      return;
    }
    if (runs.has(chatId)) { await api.answerCallbackQuery(q.id, 'Une réponse est en cours (/stop).').catch(() => {}); return; }
    // A scheduled run becomes an ordinary conversation, continued from Telegram.
    if (conv.kind === 'job') db.prepare("UPDATE conversations SET kind = 'chat', channel = 'telegram' WHERE id = ?").run(conv.id);
    linkTo(chatId, conv.id);
    d.bus.emit({ type: 'conversation_updated', conversationId: conv.id });
    await api.answerCallbackQuery(q.id, 'Conversation reprise').catch(() => {});
    await api.sendMessage(chatId, `On reprend « ${conv.title ?? 'la conversation'} » : je t’écoute.`);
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
        ok: `Appairage réussi ✅`,
        invalid: 'Code incorrect.',
        expired: 'Code expiré : génères-en un nouveau dans Réglages → Telegram.',
        locked: 'Trop d’essais : génères-en un nouveau dans Réglages → Telegram.',
        none: null,
      }[r];
      if (reply) { if (r === 'ok') await showMenu(chatId, undefined, 'Appairage réussi ✅ — Centre de contrôle <b>MarionIA</b>'); else await api.sendMessage(chatId, reply); }
      if (r === 'ok') log(`Telegram : discussion ${chatId} appairée.`);
      return;
    }

    if (name === 'start' || name === 'menu') { await showMenu(chatId); return; }
    if (name === 'aide' || name === 'help') { await api.sendMessage(chatId, HELP, { html: true, keyboard: [[{ text: '🏠 Menu principal', callback_data: 'menu:home' }]] }); return; }
    if (name === 'stop') {
      const run = runs.get(chatId);
      if (run) run.abort();
      else await api.sendMessage(chatId, 'Rien en cours.');
      return;
    }
    if (name === 'cout') {
      const s = getSettings(db);
      await api.sendMessage(chatId, `Dépense du jour : ${money(getCostSince(db, startOfDay(d.now())))} sur un plafond de ${money(s.dailyCostCap)}.`, { keyboard: [[{ text: '🏠 Menu principal', callback_data: 'menu:home' }]] });
      return;
    }
    if (name === 'nouveau' || name === 'new') {
      if (runs.has(chatId)) { await api.sendMessage(chatId, BUSY); return; }
      newConversation(chatId);
      await api.sendMessage(chatId, 'Nouvelle conversation ✨');
      return;
    }
    if (cmd) { await api.sendMessage(chatId, 'Commande inconnue. /aide pour la liste.'); return; }
    if (!text && !msg.photo && !msg.voice && !msg.document) return;

    // The photos of an album arrive as separate messages: the first one collects the others.
    const albumKey = msg.media_group_id ? `${chatId}:${msg.media_group_id}` : null;
    if (albumKey && albums.has(albumKey)) { albums.get(albumKey)!.push(msg); return; }
    if (runs.has(chatId)) {
      if (albumKey) { albums.set(albumKey, []); setTimeout(() => albums.delete(albumKey), d.albumWaitMs ?? 1500); }
      await api.sendMessage(chatId, BUSY);
      return;
    }
    // Claimed before any await: two messages in the same batch cannot both start a run.
    const ac = new AbortController();
    runs.set(chatId, ac);
    try {
      const msgs = [msg];
      if (albumKey) {
        albums.set(albumKey, msgs);
        await new Promise((r) => setTimeout(r, d.albumWaitMs ?? 1500));
        albums.delete(albumKey);
      }
      const content = await prepareInput(chatId, msgs);
      if (content !== null && !ac.signal.aborted) await runTurn(chatId, content, ac);
    } catch (e) {
      await api.sendMessage(chatId, `⚠️ ${errText(e)}`.slice(0, TG_MAX)).catch(() => {});
    } finally { runs.delete(chatId); }
  }

  return {
    async handle(u) {
      if (u.callback_query) return onCallback(u.callback_query);
      if (u.message) return onMessage(u.message);
    },
    abortAll() { for (const ac of runs.values()) ac.abort(); },
    busy: (chatId) => runs.has(chatId),
    activeConversation: (chatId) => runConversation.get(chatId) ?? null,
    sendMarkdown: (chatId, markdown) => sendFormatted(chatId, markdown),
  };
}
