import { afterEach, beforeEach, expect, test } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { chunkText, indexKnowledge, knowledgeStatus, knowledgeTools, searchKnowledge } from '../src/knowledge.ts';
import type { LlmClient, ToolCtx } from '../src/types.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
let dir: string;
beforeEach(() => {
  db = openDb(':memory:');
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marion-kb-'));
  setSettings(db, { knowledgeDir: dir });
});
afterEach(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });

// Fake embeddings: one axis per theme, plus a small constant so no vector is zero.
const THEMES = [/chat|félin|animal/i, /recette|cuisine|gâteau|dessert/i, /voiture|moteur|vidange/i];
function embedClient() {
  const inputs: string[][] = [];
  const client = { ...fakeClient([]), async embed(_m: string, input: string[]) {
    inputs.push(input);
    return input.map((t) => [...THEMES.map((r) => (r.test(t) ? 1 : 0)), 0.05]);
  } } as LlmClient;
  return { client, inputs };
}
const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
const ftsRows = () => (db.prepare("SELECT count(*) AS n FROM kb_fts WHERE kb_fts MATCH 'vidange'").get() as { n: number }).n;

test('chunkText cuts long text into overlapping passages and keeps short text whole', () => {
  expect(chunkText('court')).toEqual(['court']);
  const parts = chunkText(Array.from({ length: 30 }, (_, i) => `Paragraphe ${i} `.repeat(10)).join('\n\n'));
  expect(parts.length).toBeGreaterThan(3);
  expect(parts.every((p) => p.length <= 1200 + 150 + 2)).toBe(true);
  expect(parts[1].startsWith(parts[0].slice(-150))).toBe(true);
});

test('indexes supported files, skips hidden folders, finds by meaning and by words, cites the path', async () => {
  write('cuisine/gateau.md', 'Recette du gâteau au chocolat : 200 g de chocolat.');
  write('garage.txt', 'Faire la vidange tous les 15 000 km.');
  write('photo.png', 'pas du texte');
  write('.git/config', 'vidange secrète');
  const { client, inputs } = embedClient();
  expect(await indexKnowledge(db, client)).toMatchObject({ indexed: 2, removed: 0, chunks: 2, errors: [] });
  expect(knowledgeStatus(db)).toMatchObject({ files: 2, chunks: 2, embedded: 2 });

  expect((await searchKnowledge(db, client, 'un dessert'))[0].path).toBe('cuisine/gateau.md'); // meaning, no shared word
  expect((await searchKnowledge(db, undefined, 'vidange'))).toEqual([{ path: 'garage.txt', ord: 0, text: 'Faire la vidange tous les 15 000 km.' }]);

  const out = await knowledgeTools[0].run({ query: 'gâteau' }, { db, client } as ToolCtx);
  expect(out).toMatch(/^\[1\] cuisine\/gateau\.md \(passage 1\)\nRecette/);
  expect(out).toMatch(/indique de quel document vient chaque information/);

  // nothing changed: nothing re-read or re-embedded
  const calls = inputs.length;
  expect(await indexKnowledge(db, client)).toMatchObject({ indexed: 0, removed: 0 });
  expect(inputs.length).toBe(calls);
});

test('changed and deleted files are updated, also in the word index', async () => {
  write('garage.txt', 'Faire la vidange.');
  write('notes.txt', 'Le chat dort.');
  const { client } = embedClient();
  await indexKnowledge(db, client);
  fs.rmSync(path.join(dir, 'garage.txt'));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'Le chat dort beaucoup.');
  expect(await indexKnowledge(db, client)).toMatchObject({ indexed: 1, removed: 1, chunks: 1 });
  expect(ftsRows()).toBe(0);
  expect((await searchKnowledge(db, client, 'chat'))[0].text).toBe('Le chat dort beaucoup.');
});

test('another folder or another model starts over', async () => {
  write('garage.txt', 'Faire la vidange.');
  const { client, inputs } = embedClient();
  await indexKnowledge(db, client);
  setSettings(db, { embeddingModel: 'autre/modele' });
  await indexKnowledge(db, client);
  expect(inputs.at(-1)).toEqual(['garage.txt\nFaire la vidange.']); // re-embedded for the new model

  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'marion-kb2-'));
  try {
    setSettings(db, { knowledgeDir: other });
    expect(knowledgeStatus(db)).toMatchObject({ files: 0, indexedAt: null });
    expect(await searchKnowledge(db, client, 'vidange')).toEqual([]);
    await indexKnowledge(db, client);
    expect(ftsRows()).toBe(0);
  } finally { fs.rmSync(other, { recursive: true, force: true }); }
});

test('adding documents: saved in the folder without replacing anything, unsafe or unsupported ones refused', async () => {
  const app = buildApp({ db, client: embedClient().client, bus: new EventBus(), workspaceDir: '' });
  const add = (p: string, text = 'Une recette.') => app.inject({ method: 'POST', url: '/api/knowledge/files', payload: { path: p, data: Buffer.from(text).toString('base64') } });
  expect((await add('Notes/a.md')).json()).toEqual({ path: 'Notes/a.md', dir });
  expect((await add('Notes/a.md', 'autre')).json().path).toBe('Notes/a (2).md');
  expect(fs.readFileSync(path.join(dir, 'Notes/a.md'), 'utf8')).toBe('Une recette.');
  for (const bad of ['../evil.md', '/etc/x.md', 'img.png', '.cache/x.md']) expect((await add(bad)).statusCode).toBe(400);
  expect(fs.existsSync(path.join(dir, '..', 'evil.md'))).toBe(false);
  await app.inject({ method: 'POST', url: '/api/knowledge/reindex' });
  expect(knowledgeStatus(db)).toMatchObject({ files: 2 });
});

test('adding a document without a folder uses workspace/connaissances', async () => {
  setSettings(db, { knowledgeDir: '' });
  const app = buildApp({ db, client: embedClient().client, bus: new EventBus(), workspaceDir: dir });
  const res = await app.inject({ method: 'POST', url: '/api/knowledge/files', payload: { path: 'x.txt', data: Buffer.from('ok').toString('base64') } });
  expect(res.json()).toEqual({ path: 'x.txt', dir: path.join(dir, 'connaissances') });
  expect(knowledgeStatus(db).dir).toBe(path.join(dir, 'connaissances'));
});

test('routes: status, reindex, clear errors; settings accept only absolute folders', async () => {
  write('a.md', 'Une recette.');
  const app = buildApp({ db, client: embedClient().client, bus: new EventBus(), workspaceDir: '' });
  const re = await app.inject({ method: 'POST', url: '/api/knowledge/reindex' });
  expect(re.statusCode).toBe(200);
  expect(re.json()).toMatchObject({ indexed: 1, status: { files: 1, chunks: 1 } });
  expect((await app.inject({ method: 'GET', url: '/api/knowledge' })).json()).toMatchObject({ dir, files: 1 });

  setSettings(db, { embeddingModel: '' });
  const noModel = await app.inject({ method: 'POST', url: '/api/knowledge/reindex' });
  expect(noModel.statusCode).toBe(400);
  expect(noModel.json().error).toMatch(/embeddings/);

  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { knowledgeDir: 'relatif/dossier' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'PUT', url: '/api/settings', payload: { knowledgeDir: '' } })).statusCode).toBe(200);
  expect(await knowledgeTools[0].run({ query: 'recette' }, { db, client: embedClient().client } as ToolCtx)).toMatch(/Aucune base de connaissances/);
});
