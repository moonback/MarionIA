import type { DatabaseSync } from 'node:sqlite';
import type { Conversation, Label, StoredMessage } from './types.ts';

const toConv = (r: any): Conversation => ({
  id: r.id, title: r.title, kind: r.kind, model: r.model, createdAt: r.created_at, updatedAt: r.updated_at,
  pinned: !!r.pinned, archived: !!r.archived, personaId: r.persona_id ?? null, channel: r.channel ?? 'web',
  folder: r.folder ?? null, label: r.label ?? null, summary: r.summary ?? null, projectId: r.project_id ?? null, jobId: r.job_id ?? null,
});

export function createConversation(db: DatabaseSync, o: { kind: 'chat' | 'job'; model: string; title?: string; jobId?: number; channel?: 'web' | 'telegram'; projectId?: string | null }): Conversation {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const channel = o.channel ?? 'web';
  db.prepare('INSERT INTO conversations (id, title, kind, model, created_at, updated_at, job_id, channel, project_id) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(id, o.title ?? null, o.kind, o.model, now, now, o.jobId ?? null, channel, o.projectId ?? null);
  return { id, title: o.title ?? null, kind: o.kind, model: o.model, createdAt: now, updatedAt: now, pinned: false, archived: false, personaId: null, channel, folder: null, label: null, summary: null, projectId: o.projectId ?? null };
}

/** Pinned first, then most recent; archived conversations only when asked for. */
export function listConversations(db: DatabaseSync, kind?: 'chat' | 'job', archived = false): Conversation[] {
  return db.prepare(`SELECT * FROM conversations WHERE archived = ? ${kind ? 'AND kind = ?' : ''} ORDER BY pinned DESC, updated_at DESC`)
    .all(...(kind ? [Number(archived), kind] : [Number(archived)])).map(toConv);
}

export function getConversation(db: DatabaseSync, id: string): Conversation | null {
  const r = db.prepare('SELECT * FROM conversations WHERE id = ?').get(id);
  return r ? toConv(r) : null;
}

export function renameConversation(db: DatabaseSync, id: string, title: string): void {
  db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(title, id);
}

export function setConversationSummary(db: DatabaseSync, id: string, summary: string, at: number): void {
  db.prepare('UPDATE conversations SET summary = ?, summary_at = ? WHERE id = ?').run(summary, at, id);
}

export function summaryState(db: DatabaseSync, id: string): { summary: string | null; at: number } {
  const r = db.prepare('SELECT summary, summary_at FROM conversations WHERE id = ?').get(id) as { summary: string | null; summary_at: number } | undefined;
  return { summary: r?.summary ?? null, at: r?.summary_at ?? 0 };
}

export function setConversationOrganization(db: DatabaseSync, id: string, o: { folder?: string | null; label?: Label | null }): void {
  if (o.folder !== undefined) db.prepare('UPDATE conversations SET folder = ? WHERE id = ?').run(o.folder, id);
  if (o.label !== undefined) db.prepare('UPDATE conversations SET label = ? WHERE id = ?').run(o.label, id);
}

export function setConversationFlags(db: DatabaseSync, id: string, f: { pinned?: boolean; archived?: boolean }): void {
  if (f.pinned !== undefined) db.prepare('UPDATE conversations SET pinned = ? WHERE id = ?').run(Number(f.pinned), id);
  if (f.archived !== undefined) db.prepare('UPDATE conversations SET archived = ? WHERE id = ?').run(Number(f.archived), id);
}

export type SearchHit = { conversation: Conversation; snippet: string };

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * Conversations whose title or messages contain every term (prefix match, accents ignored).
 * Snippets mark matches with \u0002…\u0003 so the client can highlight without rendering HTML.
 */
export function searchConversations(db: DatabaseSync, query: string, limit = 20): SearchHit[] {
  const terms = query.match(/[\p{L}\p{N}]+/gu);
  if (!terms) return [];
  const hits = new Map<string, SearchHit>();
  const folded = terms.map(fold);
  for (const c of [...listConversations(db), ...listConversations(db, undefined, true)]) { // archives are searchable too
    const title = fold(c.title ?? '');
    if (folded.every((t) => title.includes(t))) hits.set(c.id, { conversation: c, snippet: '' });
  }
  const rows = db.prepare(
    `SELECT c.*, snippet(messages_fts, 0, char(2), char(3), '…', 14) AS snip
     FROM messages_fts JOIN messages m ON m.id = messages_fts.message_id JOIN conversations c ON c.id = m.conversation_id
     WHERE messages_fts MATCH ? ORDER BY bm25(messages_fts) LIMIT 200`,
  ).all(terms.map((t) => `"${t}"*`).join(' ')) as any[];
  for (const r of rows) {
    const hit = hits.get(r.id);
    if (!hit) hits.set(r.id, { conversation: toConv(r), snippet: r.snip });
    else if (!hit.snippet) hit.snippet = r.snip;
  }
  return [...hits.values()].slice(0, limit);
}

/** Deletes the index-th user message (0-based) and every message after it. False if there is no such message. */
export function truncateAtUserMessage(db: DatabaseSync, conversationId: string, index: number): boolean {
  const target = db.prepare("SELECT rowid FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY rowid LIMIT 1 OFFSET ?")
    .get(conversationId, index) as { rowid: number } | undefined;
  if (!target) return false;
  db.prepare('DELETE FROM messages WHERE conversation_id = ? AND rowid >= ?').run(conversationId, target.rowid);
  return true;
}

/**
 * New chat holding a copy of the conversation up to the end of its turn-th exchange (0-based user message),
 * tool calls and results included. Null if there is no such conversation or message.
 */
export function branchConversation(db: DatabaseSync, id: string, turn: number): Conversation | null {
  const src = getConversation(db, id);
  if (!src) return null;
  const users = db.prepare("SELECT rowid FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY rowid LIMIT 2 OFFSET ?")
    .all(id, turn) as { rowid: number }[];
  if (!users.length) return null;
  const end = users[1]?.rowid ?? Number.MAX_SAFE_INTEGER; // the next user message starts the next exchange
  db.exec('BEGIN');
  try {
    const c = createConversation(db, { kind: 'chat', model: src.model, title: `${src.title ?? 'Conversation'} (branche)`, projectId: src.projectId });
    db.prepare('UPDATE conversations SET persona_id = ? WHERE id = ?').run(src.personaId, c.id);
    const insert = db.prepare('INSERT INTO messages (id, conversation_id, role, content_json, tool_calls_json, tool_call_id, created_at) VALUES (?,?,?,?,?,?,?)');
    for (const r of db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND rowid < ? ORDER BY rowid').all(id, end) as any[])
      insert.run(crypto.randomUUID(), c.id, r.role, r.content_json, r.tool_calls_json, r.tool_call_id, r.created_at);
    db.exec('COMMIT');
    return { ...c, personaId: src.personaId };
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export function deleteConversation(db: DatabaseSync, id: string): void {
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id); // messages cascade
}

export function addMessage(db: DatabaseSync, m: Omit<StoredMessage, 'id' | 'createdAt'>): StoredMessage {
  const msg: StoredMessage = { ...m, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
  db.prepare('INSERT INTO messages (id, conversation_id, role, content_json, tool_calls_json, tool_call_id, created_at) VALUES (?,?,?,?,?,?,?)')
    .run(msg.id, msg.conversationId, msg.role, JSON.stringify(msg.content),
      msg.toolCalls ? JSON.stringify(msg.toolCalls) : null, msg.toolCallId ?? null, msg.createdAt);
  db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(msg.createdAt, msg.conversationId);
  return msg;
}

export function getMessages(db: DatabaseSync, conversationId: string): StoredMessage[] {
  const rows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? ORDER BY rowid').all(conversationId) as any[];
  return rows.map((r) => ({
    id: r.id, conversationId: r.conversation_id, role: r.role, content: JSON.parse(r.content_json),
    ...(r.tool_calls_json != null ? { toolCalls: JSON.parse(r.tool_calls_json) } : {}),
    ...(r.tool_call_id != null ? { toolCallId: r.tool_call_id } : {}),
    createdAt: r.created_at,
  }));
}
