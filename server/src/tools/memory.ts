import type { DatabaseSync } from 'node:sqlite';
import { getSettings, recordUsage } from '../db.ts';
import { getConversation, getMessages } from '../conversations.ts';
import type { LlmClient, ToolCtx, ToolDef } from '../types.ts';

/** personaId: the persona the memory belongs to, null when it is shared with every persona. */
export type Memory = { id: number; content: string; tags: string; createdAt: string; personaId: number | null };

const toMemory = (r: any): Memory => ({ id: Number(r.id), content: r.content, tags: r.tags, createdAt: r.created_at, personaId: r.persona_id ?? null });

/**
 * Which memories a search sees. undefined = all of them (the memory page); null = shared ones only (no persona);
 * a number = the shared ones plus that persona's own.
 */
export type Scope = number | null | undefined;
function scopeSql(scope: Scope, alias = ''): { sql: string; args: number[] } {
  if (scope === undefined) return { sql: '', args: [] };
  const col = `${alias}persona_id`;
  return scope === null ? { sql: ` AND ${col} IS NULL`, args: [] } : { sql: ` AND (${col} IS NULL OR ${col} = ?)`, args: [scope] };
}

/** The persona of the conversation a tool runs in, null outside a persona conversation. */
export function scopeOf(db: DatabaseSync, ctx: Pick<ToolCtx, 'conversationId'>): number | null {
  return (ctx.conversationId && getConversation(db, ctx.conversationId)?.personaId) || null;
}

export function addMemory(db: DatabaseSync, content: string, tags = '', personaId: number | null = null): Memory {
  const createdAt = new Date().toISOString();
  const r = db.prepare('INSERT INTO memories (content, tags, created_at, persona_id) VALUES (?,?,?,?)').run(content, tags, createdAt, personaId);
  return { id: Number(r.lastInsertRowid), content, tags, createdAt, personaId };
}

export function getMemory(db: DatabaseSync, id: number): Memory | null {
  const r = db.prepare('SELECT * FROM memories WHERE id = ?').get(id);
  return r ? toMemory(r) : null;
}

export function listMemories(db: DatabaseSync, scope?: Scope): Memory[] {
  const s = scopeSql(scope);
  return db.prepare(`SELECT * FROM memories WHERE 1=1${s.sql} ORDER BY id DESC`).all(...s.args).map(toMemory);
}

/** Moves a memory to a persona (its private memory) or, with null, shares it with every persona. */
export function setMemoryPersona(db: DatabaseSync, id: number, personaId: number | null): boolean {
  return Number(db.prepare('UPDATE memories SET persona_id = ? WHERE id = ?').run(personaId, id).changes) > 0;
}

/** Deletes a memory; with a scope, only one that scope can see (a persona cannot forget another persona's private memory). */
export function deleteMemory(db: DatabaseSync, id: number, scope?: Scope): boolean {
  const s = scopeSql(scope);
  return Number(db.prepare(`DELETE FROM memories WHERE id = ?${s.sql}`).run(id, ...s.args).changes) > 0;
}

// Words that match almost every memory and would push unrelated ones up.
const STOPWORDS = new Set(('le la les un une des de du au aux et ou en est sont son sa ses mon ma mes ton ta tes leur leurs ce cet cette ces qui que quoi '
  + 'dans pour par sur avec sans pas ne plus il elle ils elles je tu nous vous on se me te lui moi toi quel quelle quels quelles comment').split(' '));

/** FTS5 query matching any meaningful word of the text; null when there is none. */
export function ftsAnyWord(query: string): string | null {
  const terms = query.match(/[\p{L}\p{N}]{2,}/gu)?.filter((t) => !STOPWORDS.has(t.toLowerCase()));
  return terms?.length ? terms.map((t) => `"${t}"`).join(' OR ') : null;
}

export function searchMemories(db: DatabaseSync, query: string, limit = 5, scope?: Scope): Memory[] {
  const match = ftsAnyWord(query);
  if (!match) return [];
  const s = scopeSql(scope, 'm.');
  return db.prepare(
    `SELECT m.* FROM memories_fts JOIN memories m ON m.id = memories_fts.rowid WHERE memories_fts MATCH ?${s.sql} ORDER BY bm25(memories_fts) LIMIT ?`,
  ).all(match, ...s.args, limit).map(toMemory);
}

// shortcut: one threshold, measured on openai/text-embedding-3-small (related 0.32-0.45, unrelated under 0.27); other models score higher overall (qwen3 ~0.45 for unrelated), make it per model if they are used.
export const MIN_SIMILARITY = 0.3;
export const RRF_K = 60; // reciprocal rank fusion constant
const MAX_BACKFILL = 200; // memories embedded per search, at most

export const toVector = (b: Uint8Array) => new Float32Array(new Uint8Array(b).buffer); // copy: the blob may not be 4-byte aligned
export const toBlob = (v: number[]) => new Uint8Array(new Float32Array(v).buffer);
export function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Ids of the memories closest in meaning to the query. Embeds, in the same call, the memories that have no vector for the model yet. */
async function semanticIds(db: DatabaseSync, client: LlmClient, query: string, limit: number, scope?: Scope): Promise<number[]> {
  const model = getSettings(db).embeddingModel;
  if (!model || !client.embed || !query.trim()) return [];
  const missing = db.prepare(`SELECT m.id, m.content, m.tags FROM memories m LEFT JOIN memory_vectors v ON v.memory_id = m.id AND v.model = ?
    WHERE v.memory_id IS NULL LIMIT ?`).all(model, MAX_BACKFILL) as { id: number; content: string; tags: string }[];
  const vectors = await client.embed(model, [query.slice(0, 4000), ...missing.map((m) => [m.content, m.tags].filter(Boolean).join(' — '))]);
  const save = db.prepare('INSERT OR REPLACE INTO memory_vectors (memory_id, model, vector) VALUES (?,?,?)');
  missing.forEach((m, i) => save.run(m.id, model, toBlob(vectors[i + 1])));
  const q = vectors[0];
  const s = scopeSql(scope, 'm.');
  return (db.prepare(`SELECT v.memory_id, v.vector FROM memory_vectors v JOIN memories m ON m.id = v.memory_id WHERE v.model = ?${s.sql}`).all(model, ...s.args) as { memory_id: number; vector: Uint8Array }[])
    .map((r) => ({ id: Number(r.memory_id), s: cosine(q, toVector(r.vector)) }))
    .filter((x) => x.s >= MIN_SIMILARITY).sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.id);
}

/** Word search and search by meaning, merged by rank. Without an embeddings model, or when it fails, words only. */
export async function findMemories(db: DatabaseSync, client: LlmClient | undefined, query: string, limit = 5, scope?: Scope): Promise<Memory[]> {
  const words = searchMemories(db, query, limit, scope);
  let meaning: number[] = [];
  if (client) {
    try { meaning = await semanticIds(db, client, query, limit, scope); } catch (e) { console.warn('Recherche par le sens indisponible :', e instanceof Error ? e.message : e); }
  }
  if (!meaning.length) return words;
  const score = new Map<number, number>();
  const add = (id: number, rank: number) => score.set(id, (score.get(id) ?? 0) + 1 / (RRF_K + rank));
  words.forEach((m, i) => add(m.id, i));
  meaning.forEach((id, i) => add(id, i));
  const ids = [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
  const byId = new Map((db.prepare(`SELECT * FROM memories WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)).map(toMemory).map((m) => [m.id, m]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

/** Memory lines for the system prompt: the shared memories and the persona's own (only shared ones without a persona). */
export async function memoryContext(db: DatabaseSync, text: string, client?: LlmClient, personaId: number | null = null): Promise<string> {
  const found = await findMemories(db, client, text, 5, personaId);
  if (!found.length) return '';
  return `Ce que tu sais déjà de l'utilisatrice (mémoire) :\n${found.map((m) => `- [${m.id}] ${m.content}`).join('\n')}`;
}

const MAX_SUGGESTIONS = 8;

/** Durable facts about the user found in a conversation and not yet in memory, for her to validate. Nothing is saved here. */
export async function suggestMemories(db: DatabaseSync, client: LlmClient, conversationId: string): Promise<string[]> {
  const transcript = getMessages(db, conversationId)
    .filter((m) => m.role === 'user') // facts about her come from her own words; Marion's answers only add noise
    .map((m) => `- ${typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : '[image]')).join(' ')}`)
    .join('\n').slice(-12000); // the end of a long conversation matters most
  if (!transcript.trim()) return [];
  const known = listMemories(db).slice(0, 200).map((m) => m.content);
  const model = getSettings(db).utilityModel;
  const r = await client.complete({ model, temperature: 0, messages: [{ role: 'user', content:
    `Voici les messages de l'utilisatrice à son assistante Marion :\n${transcript}\n\n`
    + `Ce que Marion sait déjà :\n${known.map((k) => `- ${k}`).join('\n') || '(rien)'}\n\n`
    + `Liste les faits DURABLES et nouveaux sur l'utilisatrice (préférences, projets, proches, habitudes, contraintes) qui méritent d'être mémorisés. `
    + `Ignore ce qui est déjà su et les demandes du moment. Une phrase courte par fait, à la troisième personne (« L'utilisatrice… »). `
    + `Exemple : « Je suis végétarienne, trouve-moi un restaurant ce soir » donne ["L'utilisatrice est végétarienne."], pas « cherche un restaurant ». `
    + `Réponds uniquement par un tableau JSON de chaînes, au plus ${MAX_SUGGESTIONS}, ou [] s'il n'y a rien.` }] });
  recordUsage(db, { conversationId, model, ...r.usage });
  const json = r.content.match(/\[[\s\S]*\]/)?.[0];
  let parsed: unknown = [];
  try { parsed = json ? JSON.parse(json) : []; } catch { throw new Error("Le modèle utilitaire n'a pas renvoyé une liste lisible"); }
  const seen = new Set(known.map((k) => k.trim().toLowerCase()));
  const out: string[] = [];
  for (const f of Array.isArray(parsed) ? parsed : []) {
    const fact = typeof f === 'string' ? f.trim().slice(0, 300) : '';
    if (!fact || seen.has(fact.toLowerCase())) continue;
    seen.add(fact.toLowerCase());
    out.push(fact);
  }
  return out.slice(0, MAX_SUGGESTIONS);
}

export const memoryTools: ToolDef[] = [
  {
    name: 'remember', autonomousSafe: true,
    description: "Mémorise un fait durable sur l'utilisatrice (préférence, projet, personne, habitude).",
    parameters: { type: 'object', properties: { content: { type: 'string' }, tags: { type: 'string', description: 'mots-clés séparés par des espaces' } }, required: ['content'] },
    async run(args, ctx) {
      const content = String(args?.content ?? '').trim();
      if (!content) throw new Error('content est requis');
      const m = addMemory(ctx.db, content, args.tags ? String(args.tags) : '', scopeOf(ctx.db, ctx));
      return `Souvenir enregistré (id ${m.id}).`;
    },
  },
  {
    name: 'recall', autonomousSafe: true,
    description: 'Cherche dans la mémoire long terme, par mots-clés et par le sens.',
    parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
    async run(args, ctx) {
      const found = await findMemories(ctx.db, ctx.client, String(args?.query ?? ''), 10, scopeOf(ctx.db, ctx));
      return found.length ? found.map((m) => `[${m.id}] ${m.content}`).join('\n') : 'Aucun souvenir trouvé.';
    },
  },
  {
    name: 'forget', autonomousSafe: true,
    description: 'Supprime un souvenir par son id.',
    parameters: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    async run(args, ctx) {
      return deleteMemory(ctx.db, Number(args?.id), scopeOf(ctx.db, ctx)) ? 'Souvenir supprimé.' : 'Souvenir introuvable.';
    },
  },
];
