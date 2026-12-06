import { afterEach, beforeEach, expect, test } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let root: string, ws: string, db: ReturnType<typeof openDb>, app: ReturnType<typeof buildApp>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marion-files-'));
  ws = join(root, 'ws');
  mkdirSync(join(ws, 'docs', 'sub'), { recursive: true });
  writeFileSync(join(ws, 'b.txt'), 'bonjour');
  writeFileSync(join(ws, 'page.html'), '<script>alert(1)</script>');
  writeFileSync(join(ws, 'a.bin'), Buffer.from([0, 1, 2]));
  writeFileSync(join(ws, 'docs', 'note.md'), '# Note');
  writeFileSync(join(root, 'secret.txt'), 'secret');
  db = openDb(':memory:');
  app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: ws });
});
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
const q = encodeURIComponent;

test('lists a folder, folders first, with relative paths', async () => {
  const top = (await app.inject('/api/files')).json();
  expect(top.map((e: { path: string; isDir: boolean }) => `${e.isDir ? 'd' : 'f'}:${e.path}`)).toEqual(['d:docs', 'f:a.bin', 'f:b.txt', 'f:page.html']);
  expect(top.find((e: { name: string }) => e.name === 'b.txt')).toMatchObject({ size: 7 });
  expect((await app.inject(`/api/files?dir=docs`)).json().map((e: { path: string }) => e.path)).toEqual(['docs/sub', 'docs/note.md']);
  expect((await app.inject(`/api/files?dir=b.txt`)).statusCode).toBe(404);
});

test('raw: text inline, HTML as sandboxed plain text, unknown types as downloads', async () => {
  const txt = await app.inject(`/api/files/raw?path=b.txt`);
  expect(txt.body).toBe('bonjour');
  expect(txt.headers['content-type']).toBe('text/plain; charset=utf-8');
  const html = await app.inject(`/api/files/raw?path=page.html`);
  expect(html.headers['content-type']).toBe('text/plain; charset=utf-8');
  expect(html.headers['content-security-policy']).toMatch(/^sandbox/);
  expect(html.headers['x-content-type-options']).toBe('nosniff');
  expect((await app.inject(`/api/files/raw?path=a.bin`)).headers['content-disposition']).toMatch(/^attachment/);
  expect((await app.inject(`/api/files/raw?path=b.txt&download=1`)).headers['content-disposition']).toMatch(/^attachment; filename\*=UTF-8''b\.txt/);
});

test('nothing outside the workspace can be read, renamed or deleted', async () => {
  for (const p of ['../secret.txt', q(join(root, 'secret.txt')), 'docs/../../secret.txt'])
    expect((await app.inject(`/api/files/raw?path=${p}`)).statusCode, p).toBe(404);
  expect((await app.inject(`/api/files?dir=..`)).statusCode).toBe(404);
  // a link inside the workspace that points outside it
  let linked = true;
  try { symlinkSync(root, join(ws, 'lien'), 'junction'); } catch { linked = false; }
  if (linked) {
    expect((await app.inject(`/api/files/raw?path=lien/secret.txt`)).statusCode).toBe(404);
    expect((await app.inject(`/api/files?dir=lien`)).statusCode).toBe(404);
  }
  expect((await app.inject({ method: 'POST', url: '/api/files/rename', payload: { from: 'b.txt', to: '../vole.txt' } })).statusCode).toBe(400);
  expect((await app.inject({ method: 'DELETE', url: '/api/files?path=../secret.txt' })).statusCode).toBe(404);
  expect((await app.inject({ method: 'DELETE', url: '/api/files?path=' })).statusCode).toBe(404); // not the workspace itself
  expect(existsSync(join(root, 'secret.txt'))).toBe(true);
  expect(existsSync(ws)).toBe(true);
});

test('rename and delete', async () => {
  const mv = (from: string, to: string) => app.inject({ method: 'POST', url: '/api/files/rename', payload: { from, to } });
  expect((await mv('b.txt', 'docs/salut.txt')).json()).toEqual({ path: 'docs/salut.txt' });
  expect(readFileSync(join(ws, 'docs', 'salut.txt'), 'utf8')).toBe('bonjour');
  expect((await mv('docs/salut.txt', 'docs/note.md')).statusCode).toBe(409);
  expect((await mv('docs', 'docs/sub/x')).statusCode).toBe(400);
  expect((await mv('absent.txt', 'x.txt')).statusCode).toBe(404);
  expect((await mv('a.bin', 'nouveau/dossier/a.bin')).statusCode).toBe(400); // parent folder must exist
  expect((await mv('a.bin', ' ')).statusCode).toBe(400);
  expect((await app.inject({ method: 'DELETE', url: '/api/files?path=docs' })).statusCode).toBe(204);
  expect(existsSync(join(ws, 'docs'))).toBe(false);
  expect((await app.inject({ method: 'DELETE', url: '/api/files?path=docs' })).statusCode).toBe(404);
});

test('root=knowledge browses the knowledge base folder, confined to it like the workspace', async () => {
  expect((await app.inject('/api/files?root=knowledge')).statusCode).toBe(404); // no folder chosen yet
  const kb = join(root, 'kb');
  mkdirSync(join(kb, 'Notes'), { recursive: true });
  writeFileSync(join(kb, 'Notes', 'a.md'), 'recette');
  setSettings(db, { knowledgeDir: kb });
  expect((await app.inject('/api/files?root=knowledge')).json().map((e: { path: string }) => e.path)).toEqual(['Notes']);
  expect((await app.inject(`/api/files/raw?root=knowledge&path=${q('Notes/a.md')}`)).body).toBe('recette');
  expect((await app.inject(`/api/files/raw?root=knowledge&path=${q('../secret.txt')}`)).statusCode).toBe(404);
  expect((await app.inject('/api/files')).json().map((e: { path: string }) => e.path)).toContain('b.txt'); // workspace unchanged
  expect((await app.inject({ method: 'DELETE', url: `/api/files?root=knowledge&path=${q('Notes/a.md')}` })).statusCode).toBe(204);
  expect(existsSync(join(kb, 'Notes', 'a.md'))).toBe(false);
  expect(existsSync(join(ws, 'b.txt'))).toBe(true);
});
