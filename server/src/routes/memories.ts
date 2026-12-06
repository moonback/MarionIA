import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { addMemory, deleteMemory, findMemories, getMemory, listMemories, setMemoryPersona, suggestMemories, type Scope } from '../tools/memory.ts';
import { getConversation } from '../conversations.ts';
import { getPersona } from '../personas.ts';

/** A persona id that exists, or null for a shared memory; undefined when the value is neither. */
function personaArg(db: DatabaseSync, v: unknown): number | null | undefined {
  if (v === null) return null;
  return typeof v === 'number' && Number.isInteger(v) && getPersona(db, v) ? v : undefined;
}

export function register(app: FastifyInstance, { db, client }: AppDeps): void {
  app.get('/api/memories', async (req, reply) => {
    const { q, persona } = req.query as { q?: string; persona?: string };
    // persona: "all" (default), "shared" (no persona), or a persona id.
    let scope: Scope;
    if (persona === undefined || persona === 'all') scope = undefined;
    else if (persona === 'shared') scope = null;
    else if (/^\d+$/.test(persona)) scope = Number(persona);
    else return reply.code(400).send({ error: 'persona : "all", "shared" ou un identifiant' });
    return q?.trim() ? findMemories(db, client, q, 50, scope) : listMemories(db, scope);
  });
  app.post('/api/memories', async (req, reply) => {
    const { content, tags, personaId } = (req.body ?? {}) as { content?: unknown; tags?: unknown; personaId?: unknown };
    if (typeof content !== 'string' || !content.trim()) return reply.code(400).send({ error: 'content ne doit pas être vide' });
    const scope = personaId === undefined ? null : personaArg(db, personaId);
    if (scope === undefined) return reply.code(400).send({ error: 'personaId : persona introuvable, ou null pour un souvenir partagé' });
    return addMemory(db, content.trim(), typeof tags === 'string' ? tags : '', scope);
  });
  // Moves a memory to a persona, or shares it (personaId: null).
  app.patch('/api/memories/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const scope = personaArg(db, (req.body as { personaId?: unknown } | null)?.personaId);
    if (scope === undefined) return reply.code(400).send({ error: 'personaId : persona introuvable, ou null pour un souvenir partagé' });
    if (!setMemoryPersona(db, id, scope)) return reply.code(404).send({ error: 'Souvenir introuvable' });
    return getMemory(db, id);
  });
  app.post('/api/conversations/:id/memory-suggestions', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!getConversation(db, id)) return reply.code(404).send({ error: 'Conversation introuvable' });
    try { return { facts: await suggestMemories(db, client, id) }; }
    catch (e) { return reply.code(502).send({ error: e instanceof Error ? e.message : String(e) }); }
  });
  app.delete('/api/memories/:id', async (req, reply) => {
    const ok = deleteMemory(db, Number((req.params as { id: string }).id));
    return ok ? reply.code(204).send() : reply.code(404).send({ error: 'Souvenir introuvable' });
  });
}
