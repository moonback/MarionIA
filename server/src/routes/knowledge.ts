import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSettings, setSettings } from '../db.ts';
import { docKind } from '../extract.ts';
import { indexKnowledge, knowledgeStatus, MAX_FILE_BYTES } from '../knowledge.ts';
import { knowledgeFiles } from '../knowledgeRefs.ts';
import { resolveInWorkspace } from '../tools/files.ts';

/** First free name: "a.md", then "a (2).md", "a (3).md"… so an added document never replaces an existing one. */
async function freeName(file: string): Promise<string> {
  const { dir, name, ext } = path.parse(file);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? file : path.join(dir, `${name} (${n})${ext}`);
    if (!(await fs.stat(candidate).catch(() => null))) return candidate;
  }
}

export function register(app: FastifyInstance, { db, client, workspaceDir }: AppDeps): void {
  app.get('/api/knowledge', async () => knowledgeStatus(db));
  app.get('/api/knowledge/files', async () => knowledgeFiles(db));
  app.post('/api/knowledge/reindex', async (_req, reply) => {
    try { return { ...(await indexKnowledge(db, client)), status: knowledgeStatus(db) }; }
    catch (e) { return reply.code(400).send({ error: e instanceof Error ? e.message : String(e) }); }
  });

  // One document per request (bodies are capped at 25 MB); the client reindexes once at the end.
  app.post('/api/knowledge/files', async (req, reply) => {
    const { path: rel, data } = (req.body ?? {}) as { path?: unknown; data?: unknown };
    if (typeof rel !== 'string' || !rel.trim() || rel.length > 500 || typeof data !== 'string') return reply.code(400).send({ error: 'path et data (base64) attendus' });
    if (!docKind(rel)) return reply.code(400).send({ error: `Format non pris en charge : ${path.basename(rel)}` });
    if (rel.split(/[\\/]/).some((s) => s.startsWith('.'))) return reply.code(400).send({ error: `Nom ignoré (caché) : ${rel}` });
    const bytes = Buffer.from(data, 'base64');
    if (bytes.length > MAX_FILE_BYTES) return reply.code(400).send({ error: `${path.basename(rel)} : fichier trop volumineux (plus de 10 Mo)` });
    let root = getSettings(db).knowledgeDir;
    if (!root) { // no folder chosen yet: documents go to the workspace, which also puts them in backups
      root = path.resolve(workspaceDir, 'connaissances');
      setSettings(db, { knowledgeDir: root });
    }
    let file: string;
    try { file = resolveInWorkspace(root, rel); } catch { return reply.code(400).send({ error: `Chemin invalide : ${rel}` }); }
    await fs.mkdir(path.dirname(file), { recursive: true });
    file = await freeName(file);
    await fs.writeFile(file, bytes, { flag: 'wx' });
    return { path: path.relative(root, file).split(path.sep).join('/'), dir: root };
  });
}
