import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getPersona, listPersonas, validatePersona } from '../personas.ts';

const isUnique = (e: unknown) => e instanceof Error && /UNIQUE/.test(e.message);
const taken = (name: string) => ({ error: `Un persona s'appelle déjà « ${name} »` });

export function register(app: FastifyInstance, { db }: AppDeps): void {
  app.get('/api/personas', async () => listPersonas(db));

  app.post('/api/personas', async (req, reply) => {
    const p = validatePersona(req.body);
    if (typeof p === 'string') return reply.code(400).send({ error: p });
    try {
      const r = db.prepare('INSERT INTO personas (name, instructions, model, tools_json, created_at) VALUES (?,?,?,?,?)')
        .run(p.name, p.instructions, p.model, p.tools === null ? null : JSON.stringify(p.tools), new Date().toISOString());
      return reply.code(201).send(getPersona(db, Number(r.lastInsertRowid)));
    } catch (e) {
      if (isUnique(e)) return reply.code(409).send(taken(p.name));
      throw e;
    }
  });

  app.put('/api/personas/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!getPersona(db, id)) return reply.code(404).send({ error: 'Persona introuvable' });
    const p = validatePersona(req.body);
    if (typeof p === 'string') return reply.code(400).send({ error: p });
    try {
      db.prepare('UPDATE personas SET name = ?, instructions = ?, model = ?, tools_json = ? WHERE id = ?')
        .run(p.name, p.instructions, p.model, p.tools === null ? null : JSON.stringify(p.tools), id);
    } catch (e) {
      if (isUnique(e)) return reply.code(409).send(taken(p.name));
      throw e;
    }
    return getPersona(db, id);
  });

  // Conversations using it go back to the default persona (ON DELETE SET NULL).
  app.delete('/api/personas/:id', async (req, reply) => {
    const r = db.prepare('DELETE FROM personas WHERE id = ?').run(Number((req.params as { id: string }).id));
    return r.changes ? reply.code(204).send() : reply.code(404).send({ error: 'Persona introuvable' });
  });
}
