import fs from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings } from './db.ts';
import { docKind, extractDocument, fileBlock } from './extract.ts';
import { resolveInWorkspace } from './tools/files.ts';

// Enough for a few documents in one message; more mentions are ignored rather than flooding the context.
const MAX_REFS = 5;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Indexed knowledge-base files, as the composer offers them after "@". */
export function knowledgeFiles(db: DatabaseSync): string[] {
  return (db.prepare('SELECT path FROM kb_files ORDER BY path').all() as { path: string }[]).map((r) => r.path);
}

/**
 * Text of the knowledge-base files the message names as @path. It goes into the model's context for this
 * run only: the stored message keeps just the typed reference. Files gone since indexing are skipped.
 */
export async function mentionedDocs(db: DatabaseSync, text: string, allowedPaths?: string[]): Promise<string> {
  const { knowledgeDir } = getSettings(db);
  if (!knowledgeDir || !text.includes('@')) return '';
  const hits = knowledgeFiles(db)
    .filter((p) => (allowedPaths === undefined || allowedPaths.includes(p)) && new RegExp(`(^|\\s)@${escapeRe(p)}(?=[\\s.,;:!?)]|$)`).test(text))
    .slice(0, MAX_REFS);
  const blocks = await Promise.all(hits.map(async (rel) => {
    try {
      const file = resolveInWorkspace(knowledgeDir, rel);
      return fileBlock(rel, await extractDocument(docKind(rel)!, await fs.readFile(file)));
    } catch { return ''; }
  }));
  const found = blocks.filter(Boolean);
  return found.length ? `L'utilisateur cite ces documents de la base de connaissances :\n\n${found.join('\n\n')}` : '';
}
