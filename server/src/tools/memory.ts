import type { DatabaseSync } from 'node:sqlite';
import type { ToolDef } from '../types.ts';

export type Memory = { id: number; content: string; tags: string; createdAt: string };

const toMemory = (r: any): Memory => ({ id: Number(r.id), content: r.content, tags: r.tags, createdAt: r.created_at });

export function addMemory(db: DatabaseSync, content: string, tags = ''): Memory {
  const createdAt = new Date().toISOString();
  const r = db.prepare('INSERT INTO memories (content, tags, created_at) VALUES (?,?,?)').run(content, tags, createdAt);
  return { id: Number(r.lastInsertRowid), content, tags, createdAt };
}

export function listMemories(db: DatabaseSync): Memory[] {
  return db.prepare('SELECT * FROM memories ORDER BY id DESC').all().map(toMemory);
}

export function deleteMemory(db: DatabaseSync, id: number): boolean {
  return Number(db.prepare('DELETE FROM memories WHERE id = ?').run(id).changes) > 0;
}

export function searchMemories(db: DatabaseSync, query: string, limit = 5): Memory[] {
  const terms = query.match(/[\p{L}\p{N}]{2,}/gu);
  if (!terms) return [];
  const match = terms.map((t) => `"${t}"`).join(' OR ');
  return db.prepare(
    'SELECT m.* FROM memories_fts JOIN memories m ON m.id = memories_fts.rowid WHERE memories_fts MATCH ? ORDER BY bm25(memories_fts) LIMIT ?',
  ).all(match, limit).map(toMemory);
}

export function memoryContext(db: DatabaseSync, text: string): string {
  const found = searchMemories(db, text);
  if (!found.length) return '';
  return `Ce que tu sais déjà de l'utilisatrice (mémoire) :\n${found.map((m) => `- [${m.id}] ${m.content}`).join('\n')}`;
}

export const memoryTools: ToolDef[] = [
  {
    name: 'remember', autonomousSafe: true,
    description: "Mémorise un fait durable sur l'utilisatrice (préférence, projet, personne, habitude).",
    parameters: { type: 'object', properties: { content: { type: 'string' }, tags: { type: 'string', description: 'mots-clés séparés par des espaces' } }, required: ['content'] },
    async run(args, ctx) {
      const content = String(args?.content ?? '').trim();
      if (!content) throw new Error('content est requis');
      const m = addMemory(ctx.db, content, args.tags ? String(args.tags) : '');
      return `Souvenir enregistré (id ${m.id}).`;
    },
  },
  {
    name: 'recall', autonomousSafe: true,
    description: 'Cherche dans la mémoire long terme par mots-clés.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async run(args, ctx) {
      const found = searchMemories(ctx.db, String(args?.query ?? ''), 10);
      return found.length ? found.map((m) => `[${m.id}] ${m.content}`).join('\n') : 'Aucun souvenir trouvé.';
    },
  },
  {
    name: 'forget', autonomousSafe: true,
    description: 'Supprime un souvenir par son id.',
    parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    async run(args, ctx) {
      return deleteMemory(ctx.db, Number(args?.id)) ? 'Souvenir supprimé.' : 'Souvenir introuvable.';
    },
  },
];
