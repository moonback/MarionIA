import fs from 'node:fs/promises';
import path from 'node:path';
import type { ToolDef } from '../types.ts';

const MAX_READ = 200 * 1024;

export function resolveInWorkspace(root: string, rel: string): string {
  const base = path.resolve(root);
  const target = path.resolve(base, rel);
  const r = path.relative(base, target);
  if (r === '' || (!r.startsWith('..') && !path.isAbsolute(r))) return target;
  throw new Error(`Chemin hors de l'espace de travail : ${rel}`);
}

export const MAX_WRITE = 200 * 1024;

export const fileTools: ToolDef[] = [
  {
    name: 'file_list', autonomousSafe: true,
    description: "Liste le contenu d'un dossier de l'espace de travail.",
    parameters: { type: 'object', properties: { dir: { type: 'string' } } },
    async run(args, ctx) {
      await fs.mkdir(ctx.workspaceDir, { recursive: true });
      const dir = resolveInWorkspace(ctx.workspaceDir, String(args?.dir ?? ''));
      const out = [];
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        const isDir = e.isDirectory();
        out.push({ name: e.name, size: isDir ? 0 : (await fs.stat(path.join(dir, e.name))).size, isDir });
      }
      return out;
    },
  },
  {
    name: 'file_read', autonomousSafe: true,
    description: "Lit un fichier texte de l'espace de travail (200 Ko max).",
    parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    async run(args, ctx) {
      await fs.mkdir(ctx.workspaceDir, { recursive: true });
      const file = resolveInWorkspace(ctx.workspaceDir, String(args?.path ?? ''));
      if ((await fs.stat(file)).size > MAX_READ) throw new Error('Fichier trop volumineux (plus de 200 Ko)');
      return fs.readFile(file, 'utf8');
    },
  },
  {
    name: 'file_write', autonomousSafe: false,
    description: "Écrit (ou remplace) un fichier de l'espace de travail ; crée les dossiers parents.",
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
    async run(args, ctx) {
      await fs.mkdir(ctx.workspaceDir, { recursive: true });
      const file = resolveInWorkspace(ctx.workspaceDir, String(args?.path ?? ''));
      if (file === path.resolve(ctx.workspaceDir)) throw new Error('path doit désigner un fichier');
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, String(args?.content ?? ''), 'utf8');
      return `Fichier écrit : ${path.relative(path.resolve(ctx.workspaceDir), file)}`;
    },
  },
  {
    // Stores the change only: nothing reaches the disk until the user applies it in the editor, so it runs in autonomous mode too.
    name: 'file_propose', autonomousSafe: true,
    description: "Propose une modification d'un fichier de l'espace de travail sans l'écrire : l'utilisateur la compare à la version actuelle et l'applique ou la refuse dans l'éditeur.",
    parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' }, reason: { type: 'string' } }, required: ['path', 'content'] },
    async run(args, ctx) {
      const base = path.resolve(ctx.workspaceDir);
      const file = resolveInWorkspace(base, String(args?.path ?? ''));
      if (file === base) throw new Error('path doit désigner un fichier');
      const content = String(args?.content ?? '');
      if (Buffer.byteLength(content) > MAX_WRITE) throw new Error('Contenu trop volumineux (plus de 200 Ko)');
      const rel = path.relative(base, file).split(path.sep).join('/');
      ctx.db.prepare('INSERT INTO file_proposals (path, content, reason, conversation_id, created_at) VALUES (?,?,?,?,?)')
        .run(rel, content, String(args?.reason ?? '').slice(0, 500), ctx.conversationId, ctx.now().toISOString());
      return `Proposition enregistrée pour ${rel}. L'utilisateur la compare et l'applique ou la refuse dans l'éditeur de fichiers.`;
    },
  },
];
