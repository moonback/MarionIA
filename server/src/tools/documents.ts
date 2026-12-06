import fs from 'node:fs/promises';
import path from 'node:path';
import { DOC_FORMATS, toDocx, toPdf } from '../documents.ts';
import type { ToolDef } from '../types.ts';
import { MAX_WRITE, resolveInWorkspace } from './files.ts';

export const documentTools: ToolDef[] = [
  {
    // Writes a file like file_write, so it always waits for the user's approval in a conversation.
    name: 'document_create', autonomousSafe: false, confirm: true,
    description: "Crée un document dans l'espace de travail à partir d'un texte en Markdown, au format .md, .docx ou .pdf. Markdown accepté : titres (#, ##, ###), listes (-) et paragraphes ; le gras et l'italique sont retirés. Crée les dossiers parents.",
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Chemin du fichier avec son extension, par ex. documents/bilan.pdf' },
        content: { type: 'string', description: 'Contenu en Markdown.' },
      },
      required: ['name', 'content'],
    },
    async run(args, ctx) {
      const rel = String(args?.name ?? '').trim();
      const ext = path.extname(rel).slice(1).toLowerCase();
      if (!(DOC_FORMATS as readonly string[]).includes(ext)) throw new Error('Extension non prise en charge : .md, .docx ou .pdf');
      const content = String(args?.content ?? '');
      if (!content.trim()) throw new Error('content requis');
      if (Buffer.byteLength(content) > MAX_WRITE) throw new Error('Contenu trop volumineux (plus de 200 Ko)');
      const base = path.resolve(ctx.workspaceDir);
      const file = resolveInWorkspace(base, rel);
      if (file === base) throw new Error('name doit désigner un fichier');
      const data = ext === 'md' ? content : ext === 'docx' ? await toDocx(content) : await toPdf(content);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, data);
      // JSON like generate_image: the chat shows a card with the file from this path.
      return { path: path.relative(base, file).split(path.sep).join('/') };
    },
  },
];
