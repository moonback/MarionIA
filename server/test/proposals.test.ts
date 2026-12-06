import { afterEach, beforeEach, expect, test } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { buildToolset } from '../src/tools/index.ts';
import { fakeClient } from './fakes.ts';

let root: string, ws: string, db: ReturnType<typeof openDb>, app: ReturnType<typeof buildApp>;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marion-proposals-'));
  ws = join(root, 'ws');
  mkdirSync(join(ws, 'docs'), { recursive: true });
  writeFileSync(join(ws, 'docs', 'note.md'), '# Note\nversion 1\n');
  writeFileSync(join(root, 'secret.txt'), 'secret');
  db = openDb(':memory:');
  app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: ws });
});
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });

const ctx = () => ({ db, workspaceDir: ws, conversationId: 'conv-1', now: () => new Date('2026-12-06T10:00:00Z') }) as any;
const propose = (args: object) => buildToolset('interactive').find((t) => t.name === 'file_propose')!.run(args, ctx());
const list = async (q = '') => (await app.inject(`/api/proposals${q}`)).json() as { id: number; path: string; content: string; reason: string }[];

test('file_propose stores a proposal without touching the file, and runs in autonomous mode', async () => {
  await propose({ path: 'docs/note.md', content: '# Note\nversion 2\n', reason: 'mise à jour' });
  expect(readFileSync(join(ws, 'docs', 'note.md'), 'utf8')).toBe('# Note\nversion 1\n');
  expect(await list()).toEqual([expect.objectContaining({ path: 'docs/note.md', content: '# Note\nversion 2\n', reason: 'mise à jour' })]);
  expect(buildToolset('autonomous').map((t) => t.name)).toContain('file_propose');
});

test('file_propose refuses paths outside the workspace and the workspace itself', async () => {
  await expect(propose({ path: '../secret.txt', content: 'x' })).rejects.toThrow('hors de');
  await expect(propose({ path: '', content: 'x' })).rejects.toThrow('fichier');
  await expect(propose({ path: 'a.txt', content: 'x'.repeat(200 * 1024 + 1) })).rejects.toThrow('200 Ko');
  expect(await list()).toEqual([]);
});

test('apply writes the proposed text and drops the proposal; a second apply finds nothing', async () => {
  await propose({ path: 'docs/note.md', content: 'nouveau\n' });
  const [p] = await list();
  expect((await app.inject({ method: 'POST', url: `/api/proposals/${p.id}/apply` })).json()).toEqual({ path: 'docs/note.md' });
  expect(readFileSync(join(ws, 'docs', 'note.md'), 'utf8')).toBe('nouveau\n');
  expect(await list()).toEqual([]);
  expect((await app.inject({ method: 'POST', url: `/api/proposals/${p.id}/apply` })).statusCode).toBe(404);
});

test('apply is refused, and the proposal kept, when the file no longer exists', async () => {
  await propose({ path: 'docs/absent.md', content: 'x' });
  const [p] = await list();
  expect((await app.inject({ method: 'POST', url: `/api/proposals/${p.id}/apply` })).statusCode).toBe(409);
  expect(existsSync(join(ws, 'docs', 'absent.md'))).toBe(false);
  expect(await list()).toHaveLength(1);
});

test('reject deletes the proposal and leaves the file alone', async () => {
  await propose({ path: 'docs/note.md', content: 'refusé' });
  const [p] = await list();
  expect((await app.inject({ method: 'DELETE', url: `/api/proposals/${p.id}` })).statusCode).toBe(204);
  expect(await list()).toEqual([]);
  expect(readFileSync(join(ws, 'docs', 'note.md'), 'utf8')).toBe('# Note\nversion 1\n');
});

test('list can be filtered by file path', async () => {
  await propose({ path: 'docs/note.md', content: 'a' });
  await propose({ path: 'b.txt', content: 'b' });
  expect((await list('?path=docs/note.md')).map((p) => p.path)).toEqual(['docs/note.md']);
  expect((await list()).map((p) => p.path)).toEqual(['docs/note.md', 'b.txt']);
});

test('a CRLF file keeps CRLF on save and on apply, since the editor works in LF', async () => {
  writeFileSync(join(ws, 'docs', 'win.txt'), 'a\r\nb\r\n');
  await app.inject({ method: 'PUT', url: '/api/files/content', payload: { path: 'docs/win.txt', content: 'a\nc\n' } });
  expect(readFileSync(join(ws, 'docs', 'win.txt'), 'utf8')).toBe('a\r\nc\r\n');
  await propose({ path: 'docs/win.txt', content: 'x\ny\n' });
  const [p] = await list();
  await app.inject({ method: 'POST', url: `/api/proposals/${p.id}/apply` });
  expect(readFileSync(join(ws, 'docs', 'win.txt'), 'utf8')).toBe('x\r\ny\r\n');
});

test('proposals follow a renamed file and are dropped with a deleted one', async () => {
  await propose({ path: 'docs/note.md', content: 'v2' });
  await app.inject({ method: 'POST', url: '/api/files/rename', payload: { from: 'docs', to: 'dossier' } });
  expect((await list()).map((p) => p.path)).toEqual(['dossier/note.md']);
  await app.inject({ method: 'DELETE', url: '/api/files?path=dossier/note.md' });
  expect(await list()).toEqual([]);
});

test('PUT /api/files/content saves an existing workspace file only', async () => {
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/files/content', payload });
  expect((await put({ path: 'docs/note.md', content: 'édité\n' })).json()).toEqual({ path: 'docs/note.md' });
  expect(readFileSync(join(ws, 'docs', 'note.md'), 'utf8')).toBe('édité\n');
  expect((await put({ path: 'docs/absent.md', content: 'x' })).statusCode).toBe(404);
  expect((await put({ path: '../secret.txt', content: 'x' })).statusCode).toBe(404);
  expect((await put({ path: 'docs', content: 'x' })).statusCode).toBe(404);
  expect((await put({ path: 'docs/note.md', content: 42 })).statusCode).toBe(400);
  expect((await put({ path: 'docs/note.md', content: 'x'.repeat(200 * 1024 + 1) })).statusCode).toBe(400);
  expect(readFileSync(join(root, 'secret.txt'), 'utf8')).toBe('secret');
});
