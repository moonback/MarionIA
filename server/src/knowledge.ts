// Knowledge base: a local folder chosen by the user, cut into passages, searched by words and by meaning.
// The model only gets passages through knowledge_search: it never chooses a path.
import fs from 'node:fs/promises';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings } from './db.ts';
import { docKind, extractDocument } from './extract.ts';
import { cosine, ftsAnyWord, MIN_SIMILARITY, RRF_K, toBlob, toVector } from './tools/memory.ts';
import type { LlmClient, ToolDef } from './types.ts';

const CHUNK_CHARS = 1200;
const OVERLAP_CHARS = 150;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
// shortcut: a hard cap keeps embedding costs bounded (embeddings are not counted in usage); raise it if real folders hit it.
export const MAX_CHUNKS = 5000;
const EMBED_BATCH = 64;

export type KnowledgeStatus = { dir: string; files: number; chunks: number; embedded: number; indexedAt: string | null };
export type IndexResult = { indexed: number; removed: number; chunks: number; errors: string[] };
export type KnowledgeHit = { path: string; ord: number; text: string };

const getState = (db: DatabaseSync, key: string) => (db.prepare('SELECT value FROM kb_state WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? null;
const setState = (db: DatabaseSync, key: string, value: string) => db.prepare('INSERT OR REPLACE INTO kb_state (key, value) VALUES (?,?)').run(key, value);

/** Passages of about CHUNK_CHARS, cut at paragraph breaks, each starting with the end of the previous one. */
export function chunkText(text: string): string[] {
  const clean = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const out: string[] = [];
  let cur = '';
  for (const para of clean.split('\n\n')) {
    for (let i = 0; i < para.length; i += CHUNK_CHARS) {
      const piece = para.slice(i, i + CHUNK_CHARS);
      if (cur && cur.length + piece.length + 2 > CHUNK_CHARS) { out.push(cur); cur = cur.slice(-OVERLAP_CHARS) + '\n\n' + piece; }
      else cur = cur ? cur + '\n\n' + piece : piece;
    }
  }
  if (cur.trim()) out.push(cur);
  return out;
}

async function* walk(dir: string): AsyncGenerator<string> {
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(full);
    else if (e.isFile() && docKind(e.name)) yield full;
  }
}

function removeFile(db: DatabaseSync, id: number): void {
  db.prepare('DELETE FROM kb_chunks WHERE file_id = ?').run(id); // explicit, so the FTS delete trigger runs for each chunk
  db.prepare('DELETE FROM kb_files WHERE id = ?').run(id);
}

const currentRoot = (db: DatabaseSync) => { const d = getSettings(db).knowledgeDir; return d ? path.resolve(d) : ''; };

export function knowledgeStatus(db: DatabaseSync): KnowledgeStatus {
  const { knowledgeDir: dir, embeddingModel } = getSettings(db);
  if (!dir || getState(db, 'root') !== currentRoot(db)) return { dir, files: 0, chunks: 0, embedded: 0, indexedAt: null }; // folder changed: old index is void
  const n = (sql: string, ...a: string[]) => Number((db.prepare(sql).get(...a) as { n: number }).n);
  return {
    dir,
    files: n('SELECT count(*) AS n FROM kb_files'),
    chunks: n('SELECT count(*) AS n FROM kb_chunks'),
    embedded: n('SELECT count(*) AS n FROM kb_vectors WHERE model = ?', embeddingModel),
    indexedAt: getState(db, 'indexedAt'),
  };
}

async function runIndex(db: DatabaseSync, client: LlmClient): Promise<IndexResult> {
  const { knowledgeDir, embeddingModel: model } = getSettings(db);
  if (!knowledgeDir) throw new Error('Aucun dossier de connaissances configuré (Réglages → Base de connaissances).');
  if (!model || !client.embed) throw new Error("La base de connaissances demande un modèle d'embeddings (Réglages → Modèles et coûts).");
  const root = path.resolve(knowledgeDir);
  if (!(await fs.stat(root).catch(() => null))?.isDirectory()) throw new Error(`Dossier introuvable : ${root}`);
  if (getState(db, 'root') !== root) { // stored paths are relative to the old folder: start over
    db.exec('DELETE FROM kb_chunks; DELETE FROM kb_files');
    setState(db, 'root', root);
  }

  const known = new Map((db.prepare('SELECT id, path, mtime, size FROM kb_files').all() as { id: number; path: string; mtime: number; size: number }[]).map((f) => [f.path, f]));
  const seen = new Set<string>();
  const errors: string[] = [];
  const count = (fileId?: number) => Number((db.prepare(`SELECT count(*) AS n FROM kb_chunks ${fileId === undefined ? '' : 'WHERE file_id = ?'}`)
    .get(...(fileId === undefined ? [] : [fileId])) as { n: number }).n);
  let total = count();
  let indexed = 0, complete = true;
  const addFile = db.prepare('INSERT INTO kb_files (path, mtime, size) VALUES (?,?,?)');
  const addChunk = db.prepare('INSERT INTO kb_chunks (file_id, ord, text) VALUES (?,?,?)');

  for await (const file of walk(root)) {
    const rel = path.relative(root, file).split(path.sep).join('/');
    seen.add(rel);
    const st = await fs.stat(file);
    const old = known.get(rel);
    if (old && old.mtime === st.mtimeMs && old.size === st.size) continue;
    if (old) { total -= count(old.id); removeFile(db, old.id); }
    if (st.size > MAX_FILE_BYTES) { errors.push(`${rel} : fichier trop volumineux (plus de 10 Mo)`); continue; }
    let chunks: string[];
    try { chunks = chunkText(await extractDocument(docKind(rel)!, await fs.readFile(file), Infinity)); }
    catch (e) { errors.push(`${rel} : ${e instanceof Error ? e.message : e}`); continue; }
    if (total + chunks.length > MAX_CHUNKS) { errors.push(`Limite de ${MAX_CHUNKS} passages atteinte : le reste du dossier n'est pas indexé.`); complete = false; break; }
    db.exec('BEGIN');
    try {
      const id = Number(addFile.run(rel, st.mtimeMs, st.size).lastInsertRowid);
      chunks.forEach((c, i) => addChunk.run(id, i, c));
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    total += chunks.length;
    indexed++;
  }
  let removed = 0;
  if (complete) for (const [p, f] of known) if (!seen.has(p)) { removeFile(db, f.id); removed++; }

  // Passages without a vector for this model (new, or the model changed). A failure here leaves them for the next run.
  const missing = db.prepare(`SELECT c.id, c.text, f.path FROM kb_chunks c JOIN kb_files f ON f.id = c.file_id
    LEFT JOIN kb_vectors v ON v.chunk_id = c.id AND v.model = ? WHERE v.chunk_id IS NULL`).all(model) as { id: number; text: string; path: string }[];
  const save = db.prepare('INSERT OR REPLACE INTO kb_vectors (chunk_id, model, vector) VALUES (?,?,?)');
  for (let i = 0; i < missing.length; i += EMBED_BATCH) {
    const batch = missing.slice(i, i + EMBED_BATCH);
    const vectors = await client.embed(model, batch.map((c) => `${c.path}\n${c.text}`));
    batch.forEach((c, j) => save.run(c.id, model, toBlob(vectors[j])));
  }
  setState(db, 'indexedAt', new Date().toISOString());
  return { indexed, removed, chunks: count(), errors };
}

let running: Promise<IndexResult> | null = null;
/** Incremental: only new or changed files are read and embedded. Concurrent calls share the run in progress. */
export function indexKnowledge(db: DatabaseSync, client: LlmClient): Promise<IndexResult> {
  return running ??= runIndex(db, client).finally(() => { running = null; });
}

/** Word search and search by meaning over the passages, merged by rank (as for the memory). */
export async function searchKnowledge(db: DatabaseSync, client: LlmClient | undefined, query: string, limit = 6, allowedPaths?: string[]): Promise<KnowledgeHit[]> {
  if (!getSettings(db).knowledgeDir || getState(db, 'root') !== currentRoot(db)) return [];
  const match = ftsAnyWord(query);
  const scope = allowedPaths === undefined ? '' : allowedPaths.length ? ` AND rowid IN (SELECT c.id FROM kb_chunks c JOIN kb_files f ON f.id=c.file_id WHERE f.path IN (${allowedPaths.map(() => '?').join(',')}))` : ' AND 0';
  const words = match ? (db.prepare(`SELECT rowid AS id FROM kb_fts WHERE kb_fts MATCH ?${scope} ORDER BY bm25(kb_fts) LIMIT ?`).all(match, ...(allowedPaths?.length ? allowedPaths : []), limit) as { id: number }[]).map((r) => Number(r.id)) : [];
  let meaning: number[] = [];
  const model = getSettings(db).embeddingModel;
  if (client?.embed && model && query.trim()) {
    try {
      const [q] = await client.embed(model, [query.slice(0, 4000)]);
      meaning = (db.prepare(`SELECT v.chunk_id, v.vector FROM kb_vectors v JOIN kb_chunks c ON c.id=v.chunk_id JOIN kb_files f ON f.id=c.file_id WHERE v.model = ?${allowedPaths === undefined ? '' : allowedPaths.length ? ` AND f.path IN (${allowedPaths.map(() => '?').join(',')})` : ' AND 0'}`).all(model, ...(allowedPaths?.length ? allowedPaths : [])) as { chunk_id: number; vector: Uint8Array }[])
        .map((r) => ({ id: Number(r.chunk_id), s: cosine(q, toVector(r.vector)) }))
        .filter((x) => x.s >= MIN_SIMILARITY).sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.id);
    } catch (e) { console.warn('Recherche par le sens indisponible :', e instanceof Error ? e.message : e); }
  }
  const score = new Map<number, number>();
  const add = (id: number, rank: number) => score.set(id, (score.get(id) ?? 0) + 1 / (RRF_K + rank));
  words.forEach(add);
  meaning.forEach(add);
  const ids = [...score].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([id]) => id);
  if (!ids.length) return [];
  const rows = db.prepare(`SELECT c.id, c.ord, c.text, f.path FROM kb_chunks c JOIN kb_files f ON f.id = c.file_id WHERE c.id IN (${ids.map(() => '?').join(',')})${allowedPaths === undefined ? '' : allowedPaths.length ? ` AND f.path IN (${allowedPaths.map(() => '?').join(',')})` : ' AND 0'}`)
    .all(...ids, ...(allowedPaths?.length ? allowedPaths : [])) as { id: number; ord: number; text: string; path: string }[];
  const byId = new Map(rows.map((r) => [Number(r.id), { path: r.path, ord: Number(r.ord), text: r.text }]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export const knowledgeTools: ToolDef[] = [
  {
    name: 'knowledge_search', autonomousSafe: true,
    description: "Cherche dans la base de connaissances de l'utilisatrice (ses documents locaux indexés : notes, PDF, Word, textes). "
      + "Utilise-le dès qu'une question peut porter sur ses documents. Appuie ta réponse sur les passages trouvés et cite chaque source utilisée "
      + "sous la forme [n] chemin/du/fichier, avec la liste des sources en fin de réponse. Si rien n'est trouvé, dis-le au lieu d'inventer.",
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'ce qui est cherché, en quelques mots' } }, required: ['query'] },
    async run(args, ctx) {
      const query = String(args?.query ?? '').trim();
      if (!query) throw new Error('query est requis');
      if (!getSettings(ctx.db).knowledgeDir) return "Aucune base de connaissances : l'utilisatrice peut choisir un dossier dans Réglages → Base de connaissances.";
      // Tool tests and non-conversation callers may omit a conversation; in that case search the global knowledge base.
      const conv = ctx.conversationId
        ? ctx.db.prepare('SELECT project_id FROM conversations WHERE id=?').get(ctx.conversationId) as {project_id:string|null}|undefined
        : undefined;
      const allowedPaths = conv?.project_id ? (ctx.db.prepare('SELECT f.path FROM project_documents d JOIN kb_files f ON f.id=d.file_id WHERE d.project_id=?').all(conv.project_id) as {path:string}[]).map(x=>x.path) : undefined;
      // Project searches only use already-indexed, explicitly linked files; never index the global folder from a project turn.
      if (!conv?.project_id) {
        try { await indexKnowledge(ctx.db, ctx.client); }
        catch (e) { console.warn('Indexation de la base de connaissances :', e instanceof Error ? e.message : e); }
      }
      const hits = await searchKnowledge(ctx.db, ctx.client, query, 6, allowedPaths);
      if (!hits.length) return 'Aucun passage trouvé dans la base de connaissances.';
      // Repeated in the result: small models follow what they read last better than the tool description.
      return hits.map((h, i) => `[${i + 1}] ${h.path} (passage ${h.ord + 1})\n${h.text}`).join('\n\n---\n\n')
        + "\n\n---\n\nAppuie-toi sur ces passages et indique de quel document vient chaque information, au format décrit dans tes instructions.";
    },
  },
];
