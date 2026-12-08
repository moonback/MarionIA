import type { DatabaseSync } from 'node:sqlite';

export type ImprovementObservations = {
  window: { since: string; until: string };
  activity: { total: number; errors: number; refused: number; errorRate: number; averageDurationMs: number | null };
  usage: { calls: number; promptTokens: number; completionTokens: number; costUsd: number; byModel: Array<{ model: string; calls: number; costUsd: number }> };
  orchestration: { total: number; completed: number; failed: number; cancelled: number };
};

/**
 * Collects aggregate operational signals only. It deliberately never reads message bodies,
 * prompts, tool arguments, tool results, memory contents, or conversation titles.
 */
export function collectImprovementObservations(db: DatabaseSync, since: Date, until = new Date()): ImprovementObservations {
  if (!Number.isFinite(since.getTime()) || !Number.isFinite(until.getTime()) || since > until) {
    throw new Error('Fenêtre d’observation invalide.');
  }
  const from = since.toISOString(), to = until.toISOString();
  const activity = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='error' THEN 1 ELSE 0 END) AS errors,
      SUM(CASE WHEN status='refused' THEN 1 ELSE 0 END) AS refused,
      AVG(duration_ms) AS average_duration_ms
    FROM activity WHERE created_at>=? AND created_at<=?
  `).get(from, to) as { total: number; errors: number | null; refused: number | null; average_duration_ms: number | null };
  const usage = db.prepare(`
    SELECT COUNT(*) AS calls, COALESCE(SUM(prompt_tokens),0) AS prompt_tokens,
      COALESCE(SUM(completion_tokens),0) AS completion_tokens, COALESCE(SUM(cost),0) AS cost_usd
    FROM usage WHERE created_at>=? AND created_at<=?
  `).get(from, to) as { calls: number; prompt_tokens: number; completion_tokens: number; cost_usd: number };
  const byModel = db.prepare(`
    SELECT model, COUNT(*) AS calls, COALESCE(SUM(cost),0) AS cost_usd
    FROM usage WHERE created_at>=? AND created_at<=? GROUP BY model ORDER BY cost_usd DESC, model ASC
  `).all(from, to) as Array<{ model: string; calls: number; cost_usd: number }>;
  const orchestration = db.prepare(`
    SELECT COUNT(*) AS total,
      SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN status='cancelled' THEN 1 ELSE 0 END) AS cancelled
    FROM agent_runs WHERE created_at>=? AND created_at<=?
  `).get(from, to) as { total: number; completed: number | null; failed: number | null; cancelled: number | null };
  const total = Number(activity.total ?? 0), errors = Number(activity.errors ?? 0), refused = Number(activity.refused ?? 0);
  return {
    window: { since: from, until: to },
    activity: {
      total, errors, refused, errorRate: total ? errors / total : 0,
      averageDurationMs: activity.average_duration_ms === null ? null : Number(activity.average_duration_ms),
    },
    usage: {
      calls: Number(usage.calls), promptTokens: Number(usage.prompt_tokens), completionTokens: Number(usage.completion_tokens),
      costUsd: Number(usage.cost_usd),
      byModel: byModel.map(row => ({ model: row.model, calls: Number(row.calls), costUsd: Number(row.cost_usd) })),
    },
    orchestration: {
      total: Number(orchestration.total), completed: Number(orchestration.completed ?? 0),
      failed: Number(orchestration.failed ?? 0), cancelled: Number(orchestration.cancelled ?? 0),
    },
  };
}

/** Persist aggregate metrics against a known cycle, without storing user content. */
export function persistImprovementObservations(db: DatabaseSync, cycleId: string, observations: ImprovementObservations): void {
  const values: Array<[string, number, string]> = [
    ['activity.total', observations.activity.total, 'count'],
    ['activity.errors', observations.activity.errors, 'count'],
    ['activity.refused', observations.activity.refused, 'count'],
    ['activity.error_rate', observations.activity.errorRate, 'ratio'],
    ['activity.average_duration_ms', observations.activity.averageDurationMs ?? 0, 'ms'],
    ['usage.calls', observations.usage.calls, 'count'],
    ['usage.prompt_tokens', observations.usage.promptTokens, 'tokens'],
    ['usage.completion_tokens', observations.usage.completionTokens, 'tokens'],
    ['usage.cost_usd', observations.usage.costUsd, 'USD'],
    ['orchestration.total', observations.orchestration.total, 'count'],
    ['orchestration.completed', observations.orchestration.completed, 'count'],
    ['orchestration.failed', observations.orchestration.failed, 'count'],
    ['orchestration.cancelled', observations.orchestration.cancelled, 'count'],
  ];
  const insert = db.prepare('INSERT INTO improvement_metrics (cycle_id,name,value,unit,recorded_at) VALUES (?,?,?,?,?)');
  const at = observations.window.until;
  db.exec('BEGIN');
  try {
    for (const [name, value, unit] of values) insert.run(cycleId, name, value, unit, at);
    for (const model of observations.usage.byModel) {
      insert.run(cycleId, `usage.model.${model.model}.calls`, model.calls, 'count', at);
      insert.run(cycleId, `usage.model.${model.model}.cost_usd`, model.costUsd, 'USD', at);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
