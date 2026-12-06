import type { DatabaseSync } from 'node:sqlite';

// Journal complet de ce que Marion fait : chaque appel de modèle et chaque outil, avec ses arguments et son résultat.
// Lecture seule pour l'utilisatrice ; les entrées ne sont jamais modifiées ni supprimées par Marion.

const MAX_TEXT = 8_000;

export type ActivityEntry = {
  conversationId: string | null;
  kind: 'model' | 'tool';
  name: string | null;
  status: 'ok' | 'error' | 'refused';
  durationMs?: number | null;
  input?: unknown;
  output?: unknown;
  /** Canal explicite (ex. « voix ») ; sinon déduit de la conversation. */
  source?: string;
};

const clip = (value: unknown): string | null => {
  if (value === undefined) return null;
  const text = typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null');
  return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + ' … [tronqué]' : text;
};

/** Where an action came from: a tâche planifiée, Telegram, le chat web, or the explicit channel. */
function sourceOf(db: DatabaseSync, conversationId: string | null, explicit?: string): string {
  if (explicit) return explicit;
  if (!conversationId) return 'système';
  const row = db.prepare('SELECT kind, channel FROM conversations WHERE id = ?').get(conversationId) as { kind: string; channel: string } | undefined;
  if (!row) return 'système';
  if (row.kind === 'job') return 'tâche planifiée';
  return row.channel;
}

export function logActivity(db: DatabaseSync, e: ActivityEntry): void {
  db.prepare('INSERT INTO activity (created_at, source, kind, conversation_id, name, status, duration_ms, input_json, output_json) VALUES (?,?,?,?,?,?,?,?,?)')
    .run(new Date().toISOString(), sourceOf(db, e.conversationId, e.source), e.kind, e.conversationId, e.name, e.status, e.durationMs ?? null, clip(e.input), clip(e.output));
}

export type ActivityRow = {
  id: number; createdAt: string; source: string; kind: string; conversationId: string | null; conversationTitle: string | null;
  name: string | null; status: string; durationMs: number | null; input: string | null; output: string | null;
};

export function listActivity(db: DatabaseSync, o: { limit: number; before?: number; source?: string; kind?: string }): ActivityRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (o.before !== undefined) { where.push('a.id < ?'); params.push(o.before); }
  if (o.source) { where.push('a.source = ?'); params.push(o.source); }
  if (o.kind) { where.push('a.kind = ?'); params.push(o.kind); }
  const rows = db.prepare(`SELECT a.id, a.created_at, a.source, a.kind, a.conversation_id, c.title AS conversation_title, a.name, a.status, a.duration_ms, a.input_json, a.output_json
    FROM activity a LEFT JOIN conversations c ON c.id = a.conversation_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ?`).all(...params, o.limit) as {
    id: number; created_at: string; source: string; kind: string; conversation_id: string | null; conversation_title: string | null;
    name: string | null; status: string; duration_ms: number | null; input_json: string | null; output_json: string | null;
  }[];
  return rows.map((r) => ({
    id: r.id, createdAt: r.created_at, source: r.source, kind: r.kind, conversationId: r.conversation_id, conversationTitle: r.conversation_title,
    name: r.name, status: r.status, durationMs: r.duration_ms, input: r.input_json, output: r.output_json,
  }));
}
