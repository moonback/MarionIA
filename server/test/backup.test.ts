import { afterEach, beforeEach, expect, test } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, getSettings, openDb, setSettings } from '../src/db.ts';
import { addMessage, createConversation, listConversations, searchConversations } from '../src/conversations.ts';
import { addMemory, searchMemories } from '../src/tools/memory.ts';
import { AUTO_EVERY_MS, KEEP_AUTO, createBackup, listBackups, restoreBackup, startAutoBackup, type BackupOpts } from '../src/backup.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let root: string, db: DatabaseSync, o: BackupOpts, clock: number;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marion-backup-'));
  mkdirSync(join(root, 'ws'));
  db = openDb(join(root, 'marion.db'));
  clock = Date.parse('2026-12-05T10:00:00Z');
  o = { dir: join(root, 'backups'), workspaceDir: join(root, 'ws'), now: () => new Date(clock) };
});
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
const tick = (ms = 1000) => { clock += ms; };

test('restore brings back data, search indexes and workspace, after a safety backup', () => {
  const c = createConversation(db, { kind: 'chat', model: 'm', title: 'Avant' });
  addMessage(db, { conversationId: c.id, role: 'user', content: 'licorne bleue' });
  addMemory(db, 'aime le jazz');
  setSettings(db, { temperature: 0.3 });
  writeFileSync(join(o.workspaceDir, 'note.txt'), 'v1');
  const b = createBackup(db, o, 'manuel');
  expect(listBackups(o.dir)).toEqual([b]);
  expect(b).toMatchObject({ kind: 'manuel', createdAt: '2026-12-05T10:00:00.000Z' });
  expect(b.size).toBeGreaterThan(0);

  // everything changes afterwards
  tick();
  createConversation(db, { kind: 'chat', model: 'm', title: 'Après' });
  addMessage(db, { conversationId: c.id, role: 'user', content: 'dragon rouge' });
  setSettings(db, { temperature: 1.5 });
  writeFileSync(join(o.workspaceDir, 'note.txt'), 'v2');
  writeFileSync(join(o.workspaceDir, 'nouveau.txt'), 'x');

  tick();
  const safety = restoreBackup(db, o, b.name);
  expect(safety.kind).toBe('avant-restauration');
  expect(listConversations(db).map((x) => x.title)).toEqual(['Avant']);
  expect(searchConversations(db, 'licorne')).toHaveLength(1);
  expect(searchConversations(db, 'dragon')).toEqual([]);
  expect(searchMemories(db, 'jazz')).toHaveLength(1);
  expect(getSettings(db).temperature).toBe(0.3);
  expect(readFileSync(join(o.workspaceDir, 'note.txt'), 'utf8')).toBe('v1');
  expect(existsSync(join(o.workspaceDir, 'nouveau.txt'))).toBe(false);

  // the safety backup undoes the restore
  tick();
  restoreBackup(db, o, safety.name);
  expect(listConversations(db).map((x) => x.title).sort()).toEqual(['Après', 'Avant']);
  expect(searchConversations(db, 'dragon')).toHaveLength(1);
  expect(readFileSync(join(o.workspaceDir, 'note.txt'), 'utf8')).toBe('v2');
});

test('a backup from an older version is migrated; one from a newer version is refused', () => {
  const name = '2026-01-01_00-00-00-000_manuel';
  mkdirSync(join(o.dir, name, 'workspace'), { recursive: true });
  const old = new DatabaseSync(join(o.dir, name, 'marion.db'));
  MIGRATIONS.slice(0, -2).forEach((m) => old.exec(m)); // before the search index and pinning
  old.exec(`PRAGMA user_version = ${MIGRATIONS.length - 2}`);
  old.exec(`INSERT INTO conversations (id, title, kind, model) VALUES ('c', 'Ancienne', 'chat', 'm');
    INSERT INTO messages (id, conversation_id, role, content_json) VALUES ('1', 'c', 'user', '"souvenir ancien"');`);
  old.close();
  restoreBackup(db, o, name);
  expect(listConversations(db).map((c) => c.title)).toEqual(['Ancienne']);
  expect(searchConversations(db, 'ancien')).toHaveLength(1); // index built by the migration + triggers

  const future = '2027-01-01_00-00-00-000_manuel';
  mkdirSync(join(o.dir, future), { recursive: true });
  const f = new DatabaseSync(join(o.dir, future, 'marion.db'));
  f.exec('PRAGMA user_version = 999');
  f.close();
  expect(() => restoreBackup(db, o, future)).toThrow('version plus récente');
  expect(listConversations(db).map((c) => c.title)).toEqual(['Ancienne']);
});

test(`automatic backups run daily and only the last ${KEEP_AUTO} are kept`, () => {
  startAutoBackup(db, o)();
  expect(listBackups(o.dir)).toHaveLength(1);
  tick(AUTO_EVERY_MS - 1000);
  startAutoBackup(db, o)();
  expect(listBackups(o.dir)).toHaveLength(1); // less than a day: nothing new
  createBackup(db, o, 'manuel');
  for (let i = 0; i < KEEP_AUTO + 2; i++) { tick(AUTO_EVERY_MS); startAutoBackup(db, o)(); }
  const all = listBackups(o.dir);
  expect(all.filter((b) => b.kind === 'auto')).toHaveLength(KEEP_AUTO);
  expect(all.filter((b) => b.kind === 'manuel')).toHaveLength(1); // manual ones are never pruned
});

test('API: create, list, restore, delete; unknown or crafted names are 404', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: o.workspaceDir, backupDir: o.dir, now: o.now });
  const created = await app.inject({ method: 'POST', url: '/api/backups' });
  expect(created.statusCode).toBe(201);
  const { name } = created.json();
  expect((await app.inject('/api/backups')).json().map((b: { name: string }) => b.name)).toEqual([name]);
  tick();
  const restored = await app.inject({ method: 'POST', url: `/api/backups/${name}/restore` });
  expect(restored.json()).toMatchObject({ restored: name, safety: { kind: 'avant-restauration' } });
  for (const bad of ['..%2F..%2Fetc', 'nope', '2026-12-05_10-00-00-000_manuel%2F..']) {
    expect((await app.inject({ method: 'POST', url: `/api/backups/${bad}/restore` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: `/api/backups/${bad}` })).statusCode).toBe(404);
  }
  expect((await app.inject({ method: 'DELETE', url: `/api/backups/${name}` })).statusCode).toBe(204);
  expect(existsSync(join(o.dir, name))).toBe(false);
});

test('backup routes are absent without a backup folder', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: o.workspaceDir });
  expect((await app.inject('/api/backups')).statusCode).toBe(404);
});
