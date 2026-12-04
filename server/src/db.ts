import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SETTINGS, type Settings } from './types.ts';

// Append-only: later tasks add entries, never edit existing ones.
export const MIGRATIONS: string[] = [
  `CREATE TABLE conversations (
    id TEXT PRIMARY KEY, title TEXT,
    kind TEXT CHECK(kind IN ('chat','job')) DEFAULT 'chat',
    model TEXT, created_at TEXT, updated_at TEXT);
  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    role TEXT CHECK(role IN ('user','assistant','tool')),
    content_json TEXT, tool_calls_json TEXT, tool_call_id TEXT, created_at TEXT);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT);
  CREATE TABLE usage (
    id INTEGER PRIMARY KEY, conversation_id TEXT, model TEXT,
    prompt_tokens INT, completion_tokens INT, cost REAL, created_at TEXT);`,
];

export function migrate(db: DatabaseSync): void {
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec('BEGIN');
    try {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }
}

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON');
  migrate(db);
  return db;
}

export function getSettings(db: DatabaseSync): Settings {
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as { key: string; value_json: string }[];
  const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value_json)]));
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function setSettings(db: DatabaseSync, patch: Partial<Settings>): Settings {
  const stmt = db.prepare('INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json');
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) stmt.run(k, JSON.stringify(v));
  return getSettings(db);
}

export function recordUsage(
  db: DatabaseSync,
  u: { conversationId: string | null; model: string; promptTokens: number; completionTokens: number; cost: number },
): void {
  db.prepare('INSERT INTO usage (conversation_id, model, prompt_tokens, completion_tokens, cost, created_at) VALUES (?,?,?,?,?,?)')
    .run(u.conversationId, u.model, u.promptTokens, u.completionTokens, u.cost, new Date().toISOString());
}

export function getCostSince(db: DatabaseSync, sinceIso: string): number {
  const r = db.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM usage WHERE created_at >= ?').get(sinceIso) as { c: number };
  return r.c;
}
