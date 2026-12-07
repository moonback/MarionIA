import { afterEach, beforeEach, expect, test } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { getSettings, openDb, setSettings } from '../src/db.ts';
import { addMessage, createConversation, listConversations } from '../src/conversations.ts';
import { addMemory, searchMemories } from '../src/tools/memory.ts';
import { factoryReset, listBackups, restoreBackup, type BackupOpts } from '../src/backup.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';
import { DEFAULT_PERSONA, DEFAULT_VOICE_INSTRUCTIONS } from '../src/prompts.ts';

let root: string, db: DatabaseSync, o: BackupOpts, clock: number;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'marion-reset-'));
  mkdirSync(join(root, 'ws'));
  db = openDb(join(root, 'marion.db'));
  clock = Date.parse('2026-12-07T10:00:00Z');
  o = { dir: join(root, 'backups'), workspaceDir: join(root, 'ws'), now: () => new Date(clock) };
});
afterEach(() => { db.close(); rmSync(root, { recursive: true, force: true }); });

test('factory reset empties the data and settings, keeps a safety backup that restores everything', () => {
  const c = createConversation(db, { kind: 'chat', model: 'm', title: 'Avant' });
  addMessage(db, { conversationId: c.id, role: 'user', content: 'licorne bleue' });
  addMemory(db, 'aime le jazz');
  setSettings(db, { temperature: 0.3 });
  writeFileSync(join(o.workspaceDir, 'note.txt'), 'v1');

  const safety = factoryReset(db, o);

  expect(listConversations(db, 'chat')).toEqual([]);
  expect(searchMemories(db, 'jazz')).toEqual([]);
  expect(getSettings(db)).toEqual({ ...DEFAULT_SETTINGS, persona: DEFAULT_PERSONA, voiceInstructions: DEFAULT_VOICE_INSTRUCTIONS.join('\n') });
  expect(existsSync(join(o.workspaceDir, 'note.txt'))).toBe(false);
  expect(listBackups(o.dir)).toEqual([safety]);

  clock += 1000; // the restore takes its own safety backup: it needs a different instant
  restoreBackup(db, o, safety.name);
  expect(listConversations(db, 'chat')).toHaveLength(1);
  expect(getSettings(db).temperature).toBe(0.3);
  expect(existsSync(join(o.workspaceDir, 'note.txt'))).toBe(true);
});
