import { afterEach, beforeEach, expect, test } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { mentionedDocs } from '../src/knowledgeRefs.ts';
import { fakeClient } from './fakes.ts';

let root: string, db: ReturnType<typeof openDb>, app: ReturnType<typeof buildApp>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marion-kbref-'));
  const kb = join(root, 'kb');
  mkdirSync(join(kb, 'Notes'), { recursive: true });
  writeFileSync(join(kb, 'Notes', 'recette.md'), 'Crème : 2 œufs');
  writeFileSync(join(kb, 'autre.md'), 'hors sujet');
  db = openDb(':memory:');
  setSettings(db, { knowledgeDir: kb });
  for (const p of ['Notes/recette.md', 'autre.md', 'Notes/disparu.md']) // "disparu" was indexed, then deleted from disk
    db.prepare('INSERT INTO kb_files (path, mtime, size) VALUES (?,?,?)').run(p, 0, 1);
  app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: join(root, 'ws') });
});
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });

test('a document named with @ goes into the context as a block; the others stay out', async () => {
  const ctx = await mentionedDocs(db, 'Quels ingrédients dans @Notes/recette.md ?');
  expect(ctx).toContain('<fichier nom="Notes/recette.md">');
  expect(ctx).toContain('Crème : 2 œufs');
  expect(ctx).not.toContain('hors sujet');
});

test('no context unless a whole indexed path follows a space or the start of the message', async () => {
  expect(await mentionedDocs(db, 'bonjour')).toBe('');
  expect(await mentionedDocs(db, 'lis @Notes/recette')).toBe('');
  expect(await mentionedDocs(db, 'mon email@autre.md')).toBe('');
  expect(await mentionedDocs(db, '@autre.md, merci')).toContain('hors sujet');
});

test('a document deleted since indexing is skipped', async () => {
  expect(await mentionedDocs(db, 'voir @Notes/disparu.md')).toBe('');
});

test('GET /api/knowledge/files lists the indexed paths', async () => {
  expect((await app.inject('/api/knowledge/files')).json()).toEqual(['Notes/disparu.md', 'Notes/recette.md', 'autre.md']);
});
