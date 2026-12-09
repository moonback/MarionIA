import { DatabaseSync } from 'node:sqlite';
import { DEFAULT_SETTINGS, type Settings } from './types.ts';
import { logActivity } from './activity.ts';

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
  `CREATE TABLE memories (id INTEGER PRIMARY KEY, content TEXT NOT NULL, tags TEXT DEFAULT '', created_at TEXT);
  CREATE VIRTUAL TABLE memories_fts USING fts5(content, tags, content='memories', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
    INSERT INTO memories_fts(rowid, content, tags) VALUES (new.id, new.content, new.tags);
  END;
  CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, content, tags) VALUES ('delete', old.id, old.content, old.tags);
  END;
  CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
    INSERT INTO memories_fts(memories_fts, rowid, content, tags) VALUES ('delete', old.id, old.content, old.tags);
    INSERT INTO memories_fts(rowid, content, tags) VALUES (new.id, new.content, new.tags);
  END;`,
  `CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, notes TEXT DEFAULT '', due_at TEXT, done INTEGER DEFAULT 0, created_at TEXT, done_at TEXT);`,
  `CREATE TABLE notifications (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, conversation_id TEXT, read INTEGER DEFAULT 0, created_at TEXT);`,
  `CREATE TABLE jobs (id INTEGER PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL, schedule_json TEXT NOT NULL, enabled INTEGER DEFAULT 1,
    next_run_at TEXT, last_run_at TEXT, last_status TEXT, last_conversation_id TEXT, running INTEGER DEFAULT 0, created_at TEXT);
  ALTER TABLE conversations ADD COLUMN job_id INTEGER;`,
  // Full-text index of user/assistant text. Keyed by message id (UNINDEXED), not rowid: VACUUM may renumber rowids.
  `CREATE VIRTUAL TABLE messages_fts USING fts5(text, message_id UNINDEXED, tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages WHEN new.role IN ('user','assistant') BEGIN
    INSERT INTO messages_fts(text, message_id) VALUES (${msgText('new.content_json')}, new.id);
  END;
  CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
    DELETE FROM messages_fts WHERE message_id = old.id;
  END;
  INSERT INTO messages_fts(text, message_id) SELECT ${msgText('content_json')}, id FROM messages WHERE role IN ('user','assistant');`,
  `ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;`,
  `CREATE TABLE answer_variants (id INTEGER PRIMARY KEY, conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
    anchor_id TEXT NOT NULL, n INTEGER NOT NULL, messages_json TEXT NOT NULL, created_at TEXT);
  CREATE INDEX answer_variants_anchor ON answer_variants(anchor_id);`,
  `CREATE TABLE prompts (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, content TEXT NOT NULL, created_at TEXT);`,
  `CREATE TABLE personas (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, instructions TEXT NOT NULL, model TEXT, tools_json TEXT, created_at TEXT);
  ALTER TABLE conversations ADD COLUMN persona_id INTEGER REFERENCES personas(id) ON DELETE SET NULL;`,
  `CREATE TABLE memory_vectors (memory_id INTEGER PRIMARY KEY REFERENCES memories(id) ON DELETE CASCADE, model TEXT NOT NULL, vector BLOB NOT NULL);
  CREATE TRIGGER memory_vectors_au AFTER UPDATE OF content, tags ON memories BEGIN DELETE FROM memory_vectors WHERE memory_id = old.id; END;`,
  `ALTER TABLE conversations ADD COLUMN channel TEXT NOT NULL DEFAULT 'web';
  CREATE TABLE telegram_links (chat_id INTEGER PRIMARY KEY, conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL, updated_at TEXT);
  CREATE TABLE telegram_state (key TEXT PRIMARY KEY, value TEXT);`,
  `CREATE TABLE kb_files (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, mtime REAL NOT NULL, size INTEGER NOT NULL);
  CREATE TABLE kb_chunks (id INTEGER PRIMARY KEY, file_id INTEGER NOT NULL REFERENCES kb_files(id) ON DELETE CASCADE, ord INTEGER NOT NULL, text TEXT NOT NULL);
  CREATE INDEX kb_chunks_file ON kb_chunks(file_id);
  CREATE TABLE kb_vectors (chunk_id INTEGER PRIMARY KEY REFERENCES kb_chunks(id) ON DELETE CASCADE, model TEXT NOT NULL, vector BLOB NOT NULL);
  CREATE VIRTUAL TABLE kb_fts USING fts5(text, content='kb_chunks', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
  CREATE TRIGGER kb_chunks_ai AFTER INSERT ON kb_chunks BEGIN INSERT INTO kb_fts(rowid, text) VALUES (new.id, new.text); END;
  CREATE TRIGGER kb_chunks_ad AFTER DELETE ON kb_chunks BEGIN INSERT INTO kb_fts(kb_fts, rowid, text) VALUES ('delete', old.id, old.text); END;
  CREATE TABLE kb_state (key TEXT PRIMARY KEY, value TEXT);`,
  // Changes Marion proposes on a workspace file; they reach the disk only when the user applies them in the editor.
  `CREATE TABLE file_proposals (id INTEGER PRIMARY KEY, path TEXT NOT NULL, content TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
    conversation_id TEXT, created_at TEXT NOT NULL);`,
  // Organisation of the conversation list: a free folder name and one colour label (see LABEL_KEYS).
  `ALTER TABLE conversations ADD COLUMN folder TEXT;
  ALTER TABLE conversations ADD COLUMN label TEXT;`,
  // One-sentence summary shown on hover; summary_at is the number of messages it was written for.
  `ALTER TABLE conversations ADD COLUMN summary TEXT;
  ALTER TABLE conversations ADD COLUMN summary_at INTEGER NOT NULL DEFAULT 0;`,
  // Per-persona memory: NULL = shared with every persona (and with no persona); otherwise private to that persona.
  // Deleting a persona deletes its private memories.
  `ALTER TABLE memories ADD COLUMN persona_id INTEGER REFERENCES personas(id) ON DELETE CASCADE;
  CREATE INDEX memories_persona ON memories(persona_id);`,
  // Budget alerts already sent, keyed "YYYY-MM:model-or-*:threshold", so each one is sent once a month.
  `CREATE TABLE budget_alerts (key TEXT PRIMARY KEY, created_at TEXT NOT NULL);
  CREATE INDEX usage_created ON usage(created_at);`,
  // New update_job tool: it asks for approval wherever schedule_job already does, saved settings included.
  `UPDATE settings SET value_json = json_insert(value_json, '$[#]', 'update_job')
    WHERE key = 'confirmTools'
      AND EXISTS (SELECT 1 FROM json_each(settings.value_json) WHERE value = 'schedule_job')
      AND NOT EXISTS (SELECT 1 FROM json_each(settings.value_json) WHERE value = 'update_job');`,
  `CREATE TABLE activity (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, source TEXT NOT NULL, kind TEXT NOT NULL,
    conversation_id TEXT, name TEXT, status TEXT NOT NULL, duration_ms INTEGER, input_json TEXT, output_json TEXT);
  CREATE INDEX activity_created ON activity(id);`,
  `CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, description TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '', model TEXT, allowed_tools_json TEXT NOT NULL DEFAULT '[]',
    archived INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  ALTER TABLE conversations ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
  ALTER TABLE tasks ADD COLUMN project_id TEXT REFERENCES projects(id) ON DELETE SET NULL;
  CREATE INDEX conversations_project ON conversations(project_id);
  CREATE INDEX tasks_project ON tasks(project_id);
  CREATE TABLE project_documents (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    file_id INTEGER NOT NULL REFERENCES kb_files(id) ON DELETE CASCADE, created_at TEXT NOT NULL, UNIQUE(project_id,file_id));
  CREATE TABLE project_decisions (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'proposed'
    CHECK(status IN ('proposed','accepted','replaced','cancelled')),
    source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL, source_document_id INTEGER REFERENCES kb_files(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE project_requirements (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', priority TEXT NOT NULL DEFAULT 'medium'
    CHECK(priority IN ('low','medium','high')), status TEXT NOT NULL DEFAULT 'proposed'
    CHECK(status IN ('proposed','in_progress','validated','blocked')), evidence TEXT NOT NULL DEFAULT '', evidence_type TEXT CHECK(evidence_type IS NULL OR evidence_type IN ('document','task','test')), evidence_ref TEXT,
    source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE project_events (id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, actor TEXT NOT NULL DEFAULT 'user', summary TEXT NOT NULL, entity_type TEXT, entity_id TEXT, created_at TEXT NOT NULL);
  CREATE INDEX project_events_recent ON project_events(project_id,id DESC);
  CREATE TRIGGER project_events_no_update BEFORE UPDATE ON project_events BEGIN SELECT RAISE(ABORT,'project events are immutable'); END;`,
  `CREATE TABLE agent_teams (
    id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, description TEXT NOT NULL DEFAULT '',
    members_json TEXT NOT NULL, allowed_tools_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE agent_contracts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, version INTEGER NOT NULL,
    schema_json TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(name,version));
  CREATE TABLE agent_runs (
    id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES agent_teams(id) ON DELETE CASCADE,
    task TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 1 CHECK(priority BETWEEN 0 AND 3),
    status TEXT NOT NULL CHECK(status IN ('simulated','queued','running','completed','failed','cancelled')),
    rounds INTEGER NOT NULL DEFAULT 1 CHECK(rounds BETWEEN 1 AND 3),
    plan_json TEXT NOT NULL, approval_hash TEXT NOT NULL, result_json TEXT,
    error TEXT, created_at TEXT NOT NULL, started_at TEXT, finished_at TEXT);
  CREATE INDEX agent_runs_queue ON agent_runs(status, priority DESC, created_at);
  CREATE TABLE agent_run_members (
    id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL, member_name TEXT NOT NULL, role TEXT NOT NULL,
    conversation_id TEXT, output TEXT, critique TEXT, contract_valid INTEGER, error TEXT);
  CREATE INDEX agent_run_members_run ON agent_run_members(run_id,id);`,
  `ALTER TABLE agent_runs ADD COLUMN category TEXT NOT NULL DEFAULT 'team' CHECK(category IN ('team','arbitration'));
  UPDATE agent_runs SET category='arbitration' WHERE rounds > 1;
  CREATE INDEX agent_runs_category_queue ON agent_runs(category,status,priority DESC,created_at);`,
  `CREATE TABLE autonomous_objectives (\n    id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL,\n    status TEXT NOT NULL CHECK(status IN ('draft','planned','queued','running','paused','completed','failed','cancelled')),\n    plan_json TEXT NOT NULL DEFAULT '[]', budget REAL NOT NULL DEFAULT 0.5,\n    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, finished_at TEXT, error TEXT);\n  CREATE INDEX autonomous_objectives_queue ON autonomous_objectives(status,created_at);\n  CREATE TABLE autonomous_objective_steps (\n    id TEXT PRIMARY KEY, objective_id TEXT NOT NULL REFERENCES autonomous_objectives(id) ON DELETE CASCADE,\n    position INTEGER NOT NULL, title TEXT NOT NULL, instructions TEXT NOT NULL, success_criteria TEXT NOT NULL,\n    status TEXT NOT NULL CHECK(status IN ('pending','running','completed','failed')),\n    attempts INTEGER NOT NULL DEFAULT 0, conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,\n    result TEXT, error TEXT, UNIQUE(objective_id,position));\n  CREATE INDEX autonomous_objective_steps_order ON autonomous_objective_steps(objective_id,position);`,

  // Recursive self-improvement: durable cycles, experiments, evaluations and immutable audit trail.
  `CREATE TABLE improvement_cycles (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK(status IN ('queued','running','paused','completed','failed','cancelled')),
    hypothesis TEXT NOT NULL,
    baseline_json TEXT NOT NULL DEFAULT '{}',
    budget_usd REAL NOT NULL CHECK(budget_usd > 0 AND budget_usd <= 100),
    spent_usd REAL NOT NULL DEFAULT 0 CHECK(spent_usd >= 0 AND spent_usd <= budget_usd),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    started_at TEXT, finished_at TEXT, error TEXT
  );
  CREATE UNIQUE INDEX improvement_one_active_cycle ON improvement_cycles((1))
    WHERE status IN ('queued','running');
  CREATE INDEX improvement_cycles_recent ON improvement_cycles(created_at DESC);
  CREATE TABLE improvement_objectives (
    id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES improvement_cycles(id) ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL, success_criteria_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL CHECK(status IN ('proposed','accepted','rejected','completed','failed')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX improvement_objectives_cycle ON improvement_objectives(cycle_id,created_at);
  CREATE TABLE improvement_experiments (
    id TEXT PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES improvement_cycles(id) ON DELETE CASCADE,
    objective_id TEXT REFERENCES improvement_objectives(id) ON DELETE SET NULL,
    kind TEXT NOT NULL CHECK(kind IN ('prompt','configuration','strategy','code')),
    status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed','rejected')),
    input_json TEXT NOT NULL DEFAULT '{}', result_json TEXT,
    cost_usd REAL NOT NULL DEFAULT 0 CHECK(cost_usd >= 0),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE INDEX improvement_experiments_cycle ON improvement_experiments(cycle_id,created_at);
  CREATE TABLE improvement_evaluations (
    id TEXT PRIMARY KEY, experiment_id TEXT NOT NULL REFERENCES improvement_experiments(id) ON DELETE CASCADE,
    baseline_json TEXT NOT NULL, candidate_json TEXT NOT NULL,
    passed INTEGER NOT NULL CHECK(passed IN (0,1)), reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE improvement_candidates (
    id TEXT PRIMARY KEY, experiment_id TEXT NOT NULL REFERENCES improvement_experiments(id) ON DELETE CASCADE,
    version TEXT NOT NULL, artifact_json TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('proposed','adopted','rejected','rolled_back')),
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE improvement_deployments (
    id TEXT PRIMARY KEY, candidate_id TEXT NOT NULL REFERENCES improvement_candidates(id) ON DELETE RESTRICT,
    status TEXT NOT NULL CHECK(status IN ('active','rolled_back','failed')),
    snapshot_json TEXT NOT NULL, deployed_at TEXT NOT NULL, rolled_back_at TEXT
  );
  CREATE TABLE improvement_metrics (
    id INTEGER PRIMARY KEY, cycle_id TEXT NOT NULL REFERENCES improvement_cycles(id) ON DELETE CASCADE,
    name TEXT NOT NULL, value REAL NOT NULL, unit TEXT NOT NULL DEFAULT '',
    recorded_at TEXT NOT NULL
  );
  CREATE INDEX improvement_metrics_cycle ON improvement_metrics(cycle_id,recorded_at);
  CREATE TABLE improvement_settings (
    key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE improvement_audit (
    id INTEGER PRIMARY KEY, cycle_id TEXT REFERENCES improvement_cycles(id) ON DELETE SET NULL,
    event TEXT NOT NULL, details_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
  );
  CREATE INDEX improvement_audit_cycle ON improvement_audit(cycle_id,id DESC);
  CREATE TRIGGER improvement_audit_no_update BEFORE UPDATE ON improvement_audit BEGIN
    SELECT RAISE(ABORT,'improvement audit is immutable');
  END;
  CREATE TRIGGER improvement_audit_no_delete BEFORE DELETE ON improvement_audit BEGIN
    SELECT RAISE(ABORT,'improvement audit is immutable');
  END;`,
  // Enforce one pending experiment per objective. Preserve historical duplicates as rejected rows.
  `WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY objective_id ORDER BY created_at,id) AS position
    FROM improvement_experiments
    WHERE objective_id IS NOT NULL AND status IN ('queued','running')
  )
  UPDATE improvement_experiments SET status='rejected',updated_at=CURRENT_TIMESTAMP
    WHERE id IN (SELECT id FROM ranked WHERE position>1);
  CREATE UNIQUE INDEX improvement_one_pending_experiment_per_objective
    ON improvement_experiments(objective_id)
    WHERE objective_id IS NOT NULL AND status IN ('queued','running');`,


  // Bind each evaluation to the exact candidate artifact that was measured.
  `ALTER TABLE improvement_evaluations ADD COLUMN candidate_sha256 TEXT;
  WITH ranked AS (
    SELECT id, ROW_NUMBER() OVER (PARTITION BY experiment_id ORDER BY created_at,id) AS position
    FROM improvement_candidates WHERE status='proposed'
  )
  UPDATE improvement_candidates SET status='rejected',updated_at=CURRENT_TIMESTAMP
    WHERE id IN (SELECT id FROM ranked WHERE position>1);
  CREATE UNIQUE INDEX improvement_one_proposed_candidate_per_experiment
    ON improvement_candidates(experiment_id) WHERE status='proposed';
  CREATE TRIGGER improvement_candidate_artifact_immutable
    BEFORE UPDATE OF artifact_json ON improvement_candidates
    WHEN EXISTS (SELECT 1 FROM improvement_evaluations WHERE experiment_id=OLD.experiment_id)
    BEGIN SELECT RAISE(ABORT,'evaluated candidate artifacts are immutable'); END;
  CREATE TRIGGER improvement_candidate_no_delete_after_evaluation
    BEFORE DELETE ON improvement_candidates
    WHEN EXISTS (SELECT 1 FROM improvement_evaluations WHERE experiment_id=OLD.experiment_id)
    BEGIN SELECT RAISE(ABORT,'evaluated candidate artifacts cannot be deleted'); END;`,


  // Server-hosted benchmark evidence; never accept metric snapshots from HTTP input.
  `CREATE TABLE improvement_benchmark_runs (
    id TEXT PRIMARY KEY,
    experiment_id TEXT NOT NULL REFERENCES improvement_experiments(id) ON DELETE CASCADE,
    candidate_sha256 TEXT NOT NULL,
    suite_id TEXT NOT NULL,
    dataset_sha256 TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    baseline_json TEXT NOT NULL,
    candidate_json TEXT NOT NULL,
    completed_at TEXT NOT NULL,
    UNIQUE(experiment_id)
  );
  CREATE INDEX improvement_benchmark_runs_candidate ON improvement_benchmark_runs(candidate_sha256);`,


  // Benchmark execution provenance: model and baseline identity are independent of suite data.
  `ALTER TABLE improvement_benchmark_runs ADD COLUMN model_id TEXT NOT NULL DEFAULT '';
   ALTER TABLE improvement_benchmark_runs ADD COLUMN baseline_sha256 TEXT NOT NULL DEFAULT '';`,


  // Benchmark evidence is append-only after the host runner has persisted it.
  `CREATE TRIGGER improvement_benchmark_no_update
     BEFORE UPDATE ON improvement_benchmark_runs
     BEGIN SELECT RAISE(ABORT,'benchmark evidence is immutable'); END;
   CREATE TRIGGER improvement_benchmark_no_delete
     BEFORE DELETE ON improvement_benchmark_runs
     BEGIN SELECT RAISE(ABORT,'benchmark evidence cannot be deleted'); END;`,


  // Track real provider overruns separately so the configured cycle budget remains immutable.
  `ALTER TABLE improvement_cycles ADD COLUMN overrun_usd REAL NOT NULL DEFAULT 0 CHECK(overrun_usd >= 0);`,

];

/** SQL for the plain text of a stored message: a JSON string, or the text parts of a JSON array. */
function msgText(col: string): string {
  return `CASE json_type(${col}) WHEN 'text' THEN json_extract(${col}, '$')
    ELSE (SELECT group_concat(json_extract(value, '$.text'), ' ') FROM json_each(${col}) WHERE json_extract(value, '$.type') = 'text') END`;
}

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
  // Every model call, including background ones (memory, embeddings, web), appears in the activity journal.
  logActivity(db, { conversationId: u.conversationId, kind: 'model', name: u.model, status: 'ok', output: { promptTokens: u.promptTokens, completionTokens: u.completionTokens, cost: u.cost } });
}

export function getCostSince(db: DatabaseSync, sinceIso: string): number {
  const r = db.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM usage WHERE created_at >= ?').get(sinceIso) as { c: number };
  return r.c;
}
