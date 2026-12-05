import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { runAgent } from '../agent.ts';
import { addMessage, getConversation, getMessages, renameConversation, truncateAtUserMessage } from '../conversations.ts';
import { getSettings, recordUsage } from '../db.ts';
import { memoryContext } from '../tools/memory.ts';
import { buildToolset } from '../tools/index.ts';
import { clearVariants, stashAnswer } from '../variants.ts';
import { allowedTools, getPersona } from '../personas.ts';
import type { AgentEvent, ContentPart } from '../types.ts';

const validContent = (c: unknown): c is string | ContentPart[] =>
  typeof c === 'string' ? c.trim() !== '' : Array.isArray(c) && c.length > 0;

const MAX_IMAGES = 4;
// Only inline data: images are allowed (no remote URLs: the provider would fetch them, and they are an exfiltration channel).
const validPart = (p: any): boolean =>
  !!p && typeof p === 'object' && (p.type === 'text' ? typeof p.text === 'string'
    : p.type === 'image_url' && typeof p.image_url?.url === 'string' && p.image_url.url.startsWith('data:image/'));
const validImages = (c: string | ContentPart[]): boolean =>
  typeof c === 'string' || (c.every(validPart) && c.filter((p) => p.type === 'image_url').length <= MAX_IMAGES);

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db, client, bus, workspaceDir, mcp } = deps;
  const now = deps.now ?? (() => new Date());
  // Tool calls waiting for the user, keyed "conversationId:callId"; lives only as long as the run's stream.
  const pending = new Map<string, (ok: boolean) => void>();

  app.post('/api/conversations/:id/approvals/:callId', async (req, reply) => {
    const { id, callId } = req.params as { id: string; callId: string };
    const { approved } = (req.body ?? {}) as { approved?: unknown };
    if (typeof approved !== 'boolean') return reply.code(400).send({ error: 'approved doit être un booléen' });
    const decide = pending.get(`${id}:${callId}`);
    if (!decide) return reply.code(404).send({ error: 'Aucune action en attente' });
    decide(approved);
    return { approved };
  });

  app.post('/api/conversations/:id/messages', async (req, reply) => {
    const { id } = req.params as { id: string };
    const { content, model, editIndex, regenerate } = (req.body ?? {}) as { content?: unknown; model?: unknown; editIndex?: unknown; regenerate?: unknown };
    const conv = getConversation(db, id);
    if (!conv) return reply.code(404).send({ error: 'Conversation introuvable' });
    if (regenerate !== undefined && (regenerate !== true || content !== undefined || editIndex !== undefined || conv.kind !== 'chat'))
      return reply.code(400).send({ error: 'regenerate : true, sans content ni editIndex' });
    if (!regenerate && !validContent(content)) return reply.code(400).send({ error: 'content ne doit pas être vide' });
    if (!regenerate && !validImages(content as string | ContentPart[])) return reply.code(400).send({ error: `Contenu invalide : parties text ou image_url (data:image/), au plus ${MAX_IMAGES} images` });
    if (model !== undefined && (typeof model !== 'string' || !model.trim())) return reply.code(400).send({ error: 'model invalide' });
    if (editIndex !== undefined && (conv.kind !== 'chat' || !Number.isInteger(editIndex) || (editIndex as number) < 0)) return reply.code(400).send({ error: 'editIndex invalide' });
    // Last check, as it mutates: editing a message drops it and everything after it, then the run starts over from there.
    if (editIndex !== undefined && !truncateAtUserMessage(db, id, editIndex as number)) return reply.code(400).send({ error: 'Message à modifier introuvable' });
    // Regenerating keeps the current answer as a variant; a new or edited message starts a new turn.
    if (regenerate && !stashAnswer(db, id)) return reply.code(400).send({ error: 'Aucune réponse à régénérer' });

    if (model && model !== conv.model) db.prepare('UPDATE conversations SET model = ? WHERE id = ?').run(model, id);
    if (!regenerate) { clearVariants(db, id); addMessage(db, { conversationId: id, role: 'user', content: content as string | ContentPart[] }); }

    const persona = conv.personaId === null ? null : getPersona(db, conv.personaId);
    const asked = regenerate ? getMessages(db, id).findLast((m) => m.role === 'user')!.content : content as string | ContentPart[];
    const userText = typeof asked === 'string' ? asked : asked.map((p) => (p.type === 'text' ? p.text : '')).join(' ');

    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    const send = (e: AgentEvent) => { if (!raw.destroyed) raw.write(`data: ${JSON.stringify(e)}\n\n`); };
    const ac = new AbortController();
    raw.on('close', () => ac.abort());

    try {
      const reason = await runAgent({
        db, client, conversationId: id, model: model ?? conv.model, tools: allowedTools([...buildToolset('interactive'), ...(mcp?.tools() ?? [])], persona), persona: persona?.instructions,
        ctx: { db, client, mode: 'interactive', conversationId: id, bus, workspaceDir, now },
        extra: [await memoryContext(db, userText, client)],
        onEvent: send, signal: ac.signal,
        approve: ({ id: callId }) => new Promise<boolean>((resolve) => {
          if (ac.signal.aborted) return resolve(false);
          const key = `${id}:${callId}`;
          const decide = (ok: boolean) => { pending.delete(key); ac.signal.removeEventListener('abort', onAbort); resolve(ok); };
          const onAbort = () => decide(false); // closed tab or Stop: the action is refused
          pending.set(key, decide);
          ac.signal.addEventListener('abort', onAbort);
        }),
      });
      // title goes first so that done is always the last event
      if (!conv.title && !ac.signal.aborted) {
        try {
          const first = getMessages(db, id).filter((m) => m.role !== 'tool').map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : '[contenu]'}`).join('\n').slice(0, 2000);
          const r = await client.complete({
            model: getSettings(db).utilityModel,
            messages: [{ role: 'user', content: `Donne un titre de 5 mots maximum, sans guillemets, pour cette conversation :\n${first}` }],
          });
          recordUsage(db, { conversationId: id, model: getSettings(db).utilityModel, ...r.usage });
          const title = r.content.trim();
          if (title) { renameConversation(db, id, title); send({ type: 'title', title }); }
        } catch { /* title failure is ignored */ }
      }
      send({ type: 'done', reason });
    } catch (e) {
      send({ type: 'error', message: e instanceof Error ? e.message : String(e) });
    }
    raw.end();
  });
}
