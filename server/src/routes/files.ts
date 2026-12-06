import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppDeps } from '../app.ts';
import { MAX_WRITE, resolveInWorkspace } from '../tools/files.ts';
import { getSettings } from '../db.ts';

export type WorkspaceEntry = { name: string; path: string; isDir: boolean; size: number; modifiedAt: string };
export type FileProposal = { id: number; path: string; content: string; reason: string; createdAt: string };
type ProposalRow = { id: number; path: string; content: string; reason: string; created_at: string };

// What the preview can show. HTML/SVG are served as plain text: a file written from web content must not run scripts here.
const TEXT = new Set(['txt', 'md', 'csv', 'tsv', 'json', 'xml', 'html', 'htm', 'svg', 'log', 'yaml', 'yml', 'ini', 'toml',
  'js', 'ts', 'tsx', 'jsx', 'py', 'css', 'sh', 'ps1', 'sql', 'java', 'c', 'cpp', 'h', 'rs', 'go', 'rb', 'php']);
const IMAGES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };

export function mimeOf(file: string): string {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (TEXT.has(ext)) return 'text/plain; charset=utf-8';
  if (IMAGES[ext]) return IMAGES[ext];
  if (ext === 'pdf') return 'application/pdf';
  return 'application/octet-stream';
}

const inside = (base: string, p: string) => { const r = path.relative(base, p); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };

export function register(app: FastifyInstance, { db, workspaceDir }: AppDeps): void {
  // ?root=knowledge browses the knowledge base folder instead of the workspace, with the same confinement.
  const inKnowledge = (req: FastifyRequest) => (req.query as { root?: string }).root === 'knowledge';
  const dirOf = (req: FastifyRequest) => (inKnowledge(req) ? getSettings(db).knowledgeDir : workspaceDir);
  const root = async (req: FastifyRequest) => {
    const dir = dirOf(req);
    if (!dir) throw Object.assign(new Error('Aucun dossier de base de connaissances : ajoute des documents ou choisis un dossier dans Réglages.'), { statusCode: 404 });
    await fs.mkdir(dir, { recursive: true });
    return fs.realpath(dir);
  };

  /** Absolute path inside the request's root folder, also once symlinks are followed; null when outside or missing. */
  async function locate(req: FastifyRequest, rel: unknown, { allowRoot = false, mustExist = true } = {}): Promise<string | null> {
    if (typeof rel !== 'string' || rel.length > 1000) return null;
    const base = await root(req);
    let target: string;
    try { target = resolveInWorkspace(base, rel); } catch { return null; }
    if (!allowRoot && target === base) return null;
    const real = await fs.realpath(mustExist ? target : path.dirname(target)).catch(() => null);
    return real && inside(base, real) ? target : null;
  }
  const rel = async (req: FastifyRequest, abs: string) => path.relative(await root(req), abs).split(path.sep).join('/');
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'Fichier ou dossier introuvable' });

  app.get('/api/files', async (req, reply) => {
    if (!dirOf(req)) return reply.code(404).send({ error: 'Aucun dossier de base de connaissances : ajoute des documents ou choisis un dossier dans Réglages.' });
    const dir = await locate(req, (req.query as { dir?: string }).dir ?? '', { allowRoot: true });
    if (!dir || !(await fs.stat(dir)).isDirectory()) return notFound(reply);
    const out: WorkspaceEntry[] = [];
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      const s = await fs.stat(path.join(dir, e.name)).catch(() => null);
      if (!s) continue; // broken link
      out.push({ name: e.name, path: await rel(req, path.join(dir, e.name)), isDir: s.isDirectory(), size: s.isDirectory() ? 0 : s.size, modifiedAt: s.mtime.toISOString() });
    }
    return out.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, 'fr'));
  });

  app.get('/api/files/raw', async (req, reply) => {
    const q = req.query as { path?: string; download?: string };
    const file = await locate(req, q.path);
    if (!file || !(await fs.stat(file)).isFile()) return notFound(reply);
    const type = mimeOf(file);
    reply.header('content-type', type).header('x-content-type-options', 'nosniff')
      .header('content-disposition', `${q.download || type === 'application/octet-stream' ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(path.basename(file))}`);
    if (type !== 'application/pdf') reply.header('content-security-policy', "sandbox; default-src 'none'; img-src 'self'"); // the browser PDF viewer refuses a sandbox
    return reply.send(createReadStream(file));
  });

  app.post('/api/files/rename', async (req, reply) => {
    const { from, to } = (req.body ?? {}) as { from?: unknown; to?: unknown };
    const src = await locate(req, from);
    if (!src) return notFound(reply);
    if (typeof to !== 'string' || !to.trim()) return reply.code(400).send({ error: 'to : nouveau chemin requis' });
    const dst = await locate(req, to.trim(), { mustExist: false });
    if (!dst) return reply.code(400).send({ error: "Le nouveau chemin doit rester dans l'espace de travail, dans un dossier existant" });
    if (await fs.lstat(dst).catch(() => null)) return reply.code(409).send({ error: 'Un fichier ou dossier porte déjà ce nom' });
    if (dst.startsWith(src + path.sep)) return reply.code(400).send({ error: 'Un dossier ne peut pas être déplacé dans lui-même' });
    const oldRel = await rel(req, src);
    await fs.rename(src, dst);
    const newRel = await rel(req, dst);
    if (!inKnowledge(req)) moveProposals(oldRel, newRel);
    return { path: newRel };
  });

  app.delete('/api/files', async (req, reply) => {
    const target = await locate(req, (req.query as { path?: string }).path);
    if (!target) return notFound(reply);
    if (!inKnowledge(req)) moveProposals(await rel(req, target), null);
    await fs.rm(target, { recursive: true, force: true });
    return reply.code(204).send();
  });

  /** Writes a workspace text file. Refuses links and folders, and a parent folder that resolves outside the workspace. */
  async function writeWorkspace(rel: unknown, content: string, mustExist: boolean): Promise<string | null> {
    if (typeof rel !== 'string' || rel.length > 1000) return null;
    await fs.mkdir(workspaceDir, { recursive: true });
    const base = await fs.realpath(workspaceDir);
    let target: string;
    try { target = resolveInWorkspace(base, rel); } catch { return null; }
    if (target === base) return null;
    const st = await fs.lstat(target).catch(() => null);
    if ((st && (st.isSymbolicLink() || st.isDirectory())) || (mustExist && !st)) return null;
    const dir = await fs.realpath(path.dirname(target)).catch(() => null);
    if (!dir || !inside(base, dir)) return null;
    // A CRLF file keeps CRLF: the editor works in LF, since a textarea always reports LF.
    const old = st ? await fs.readFile(target, 'utf8') : '';
    await fs.writeFile(target, old.includes('\r\n') ? content.replace(/\r?\n/g, '\r\n') : content, 'utf8');
    return path.relative(base, target).split(path.sep).join('/');
  }
  // Proposals follow their file: renaming a file or folder moves them, deleting it drops them.
  function moveProposals(from: string, to: string | null): void {
    for (const r of db.prepare('SELECT id, path FROM file_proposals').all() as { id: number; path: string }[]) {
      if (r.path !== from && !r.path.startsWith(from + '/')) continue;
      if (to === null) db.prepare('DELETE FROM file_proposals WHERE id = ?').run(r.id);
      else db.prepare('UPDATE file_proposals SET path = ? WHERE id = ?').run(to + r.path.slice(from.length), r.id);
    }
  }
  const textFits = (v: unknown): v is string => typeof v === 'string' && Buffer.byteLength(v) <= MAX_WRITE;

  app.put('/api/files/content', async (req, reply) => {
    const { path: rel, content } = (req.body ?? {}) as { path?: unknown; content?: unknown };
    if (!textFits(content)) return reply.code(400).send({ error: 'content : texte de 200 Ko au plus' });
    const saved = await writeWorkspace(rel, content, true);
    if (!saved) return notFound(reply);
    return { path: saved };
  });

  app.get('/api/proposals', async (req) => {
    const p = (req.query as { path?: string }).path;
    const rows = p === undefined
      ? db.prepare('SELECT * FROM file_proposals ORDER BY id').all()
      : db.prepare('SELECT * FROM file_proposals WHERE path = ? ORDER BY id').all(p);
    return (rows as ProposalRow[]).map(toProposal);
  });

  // Applying writes the proposed text over the file, then drops the proposal. Refused when the file is gone.
  app.post('/api/proposals/:id/apply', async (req, reply) => {
    const row = db.prepare('SELECT * FROM file_proposals WHERE id = ?').get(Number((req.params as { id: string }).id)) as ProposalRow | undefined;
    if (!row) return notFound(reply);
    const saved = await writeWorkspace(row.path, row.content, true);
    if (!saved) return reply.code(409).send({ error: "Le fichier n'existe plus (déplacé ou supprimé) : la proposition ne peut pas être appliquée." });
    db.prepare('DELETE FROM file_proposals WHERE id = ?').run(row.id);
    return { path: saved };
  });

  app.delete('/api/proposals/:id', async (req, reply) => {
    db.prepare('DELETE FROM file_proposals WHERE id = ?').run(Number((req.params as { id: string }).id));
    return reply.code(204).send();
  });
}

const toProposal = (r: ProposalRow): FileProposal => ({ id: r.id, path: r.path, content: r.content, reason: r.reason, createdAt: r.created_at });
