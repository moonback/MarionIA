import type { DatabaseSync } from 'node:sqlite';

// Variants of the latest answer (everything after the last user message). The shown one lives in `messages`;
// the others are kept as raw rows in answer_variants, numbered n = 1, 2, … in creation order.
// The shown variant's number is the one missing from the stored ones.

export type Variants = { index: number; count: number };

function anchor(db: DatabaseSync, conversationId: string): { id: string; rowid: number } | undefined {
  return db.prepare("SELECT id, rowid FROM messages WHERE conversation_id = ? AND role = 'user' ORDER BY rowid DESC LIMIT 1")
    .get(conversationId) as { id: string; rowid: number } | undefined;
}

const stored = (db: DatabaseSync, a: string) =>
  (db.prepare('SELECT n FROM answer_variants WHERE anchor_id = ? ORDER BY n').all(a) as { n: number }[]).map((r) => r.n);

function shownNumber(ns: number[]): number {
  let n = 1;
  while (ns.includes(n)) n++;
  return n;
}

export function variantInfo(db: DatabaseSync, conversationId: string): Variants {
  const a = anchor(db, conversationId);
  if (!a) return { index: 1, count: 1 };
  const ns = stored(db, a.id);
  return { index: shownNumber(ns), count: ns.length + 1 };
}

/** Moves the shown answer into answer_variants; returns false when there is no user message to answer. */
function stash(db: DatabaseSync, conversationId: string): boolean {
  const a = anchor(db, conversationId);
  if (!a) return false;
  const rows = db.prepare('SELECT * FROM messages WHERE conversation_id = ? AND rowid > ? ORDER BY rowid').all(conversationId, a.rowid);
  if (rows.length) {
    db.prepare('INSERT INTO answer_variants (conversation_id, anchor_id, n, messages_json, created_at) VALUES (?,?,?,?,?)')
      .run(conversationId, a.id, shownNumber(stored(db, a.id)), JSON.stringify(rows), new Date().toISOString());
    db.prepare('DELETE FROM messages WHERE conversation_id = ? AND rowid > ?').run(conversationId, a.rowid);
  }
  return true;
}

function tx<T>(db: DatabaseSync, f: () => T): T {
  db.exec('BEGIN');
  try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

/** Before a regeneration: keeps the current answer as a variant. */
export const stashAnswer = (db: DatabaseSync, conversationId: string): boolean => tx(db, () => stash(db, conversationId));

/** Shows variant n of the latest answer; false if it does not exist. */
export function showVariant(db: DatabaseSync, conversationId: string, n: number): boolean {
  return tx(db, () => {
    const a = anchor(db, conversationId);
    if (!a) return false;
    if (n === shownNumber(stored(db, a.id))) return true;
    const v = db.prepare('SELECT id, messages_json FROM answer_variants WHERE anchor_id = ? AND n = ?').get(a.id, n) as { id: number; messages_json: string } | undefined;
    if (!v) return false;
    stash(db, conversationId);
    db.prepare('DELETE FROM answer_variants WHERE id = ?').run(v.id);
    const ins = db.prepare('INSERT INTO messages (id, conversation_id, role, content_json, tool_calls_json, tool_call_id, created_at) VALUES (?,?,?,?,?,?,?)');
    for (const r of JSON.parse(v.messages_json)) ins.run(r.id, r.conversation_id, r.role, r.content_json, r.tool_calls_json, r.tool_call_id, r.created_at);
    return true;
  });
}

/** A new or edited user message starts a new turn: the old variants can no longer be shown. */
export function clearVariants(db: DatabaseSync, conversationId: string): void {
  db.prepare('DELETE FROM answer_variants WHERE conversation_id = ?').run(conversationId);
}


/** One-click text transformations; these never enter conversation history. */
export type RewriteAction = 'shorter' | 'formal' | 'translate-en' | 'clearer';

export function rewriteInstruction(action: RewriteAction): string {
  switch (action) {
    case 'shorter': return 'Réécris le texte de façon plus concise. Garde les informations importantes et n’ajoute aucun fait.';
    case 'formal': return 'Réécris le texte dans un ton plus formel et professionnel, sans changer son sens ni ajouter de faits.';
    case 'translate-en': return 'Traduis fidèlement le texte en anglais naturel. Conserve le sens, le ton et la mise en forme utile.';
    case 'clearer': return 'Réécris le texte pour le rendre plus clair et facile à comprendre, sans perdre d’information ni ajouter de faits.';
  }
}
