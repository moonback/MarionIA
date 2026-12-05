import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';

export type SavedPrompt = { id: number; name: string; content: string; createdAt: string };

const MAX_NAME = 60;
const MAX_CONTENT = 20_000;
const toPrompt = (r: any): SavedPrompt => ({ id: r.id, name: r.name, content: r.content, createdAt: r.created_at });

function validate(body: unknown): { name: string; content: string } | string {
  const { name, content } = (body ?? {}) as { name?: unknown; content?: unknown };
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_NAME || /[\r\n]/.test(name)) return `name : une ligne de 1 à ${MAX_NAME} caractères`;
  if (typeof content !== 'string' || !content.trim() || content.length > MAX_CONTENT) return `content : 1 à ${MAX_CONTENT} caractères`;
  return { name: name.trim(), content };
}

const isUnique = (e: unknown) => e instanceof Error && /UNIQUE/.test(e.message);

export function register(app: FastifyInstance, { db }: AppDeps): void {
  const get = (id: number) => db.prepare('SELECT * FROM prompts WHERE id = ?').get(id);

  app.get('/api/prompts', async () => db.prepare('SELECT * FROM prompts ORDER BY name COLLATE NOCASE').all().map(toPrompt));

  app.post('/api/prompts', async (req, reply) => {
    const p = validate(req.body);
    if (typeof p === 'string') return reply.code(400).send({ error: p });
    try {
      const r = db.prepare('INSERT INTO prompts (name, content, created_at) VALUES (?, ?, ?)').run(p.name, p.content, new Date().toISOString());
      return reply.code(201).send(toPrompt(get(Number(r.lastInsertRowid))));
    } catch (e) {
      if (isUnique(e)) return reply.code(409).send({ error: `Un prompt s'appelle déjà « ${p.name} »` });
      throw e;
    }
  });

  app.put('/api/prompts/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!get(id)) return reply.code(404).send({ error: 'Prompt introuvable' });
    const p = validate(req.body);
    if (typeof p === 'string') return reply.code(400).send({ error: p });
    try {
      db.prepare('UPDATE prompts SET name = ?, content = ? WHERE id = ?').run(p.name, p.content, id);
    } catch (e) {
      if (isUnique(e)) return reply.code(409).send({ error: `Un prompt s'appelle déjà « ${p.name} »` });
      throw e;
    }
    return toPrompt(get(id));
  });

  app.delete('/api/prompts/:id', async (req, reply) => {
    const r = db.prepare('DELETE FROM prompts WHERE id = ?').run(Number((req.params as { id: string }).id));
    return r.changes ? reply.code(204).send() : reply.code(404).send({ error: 'Prompt introuvable' });
  });
}
