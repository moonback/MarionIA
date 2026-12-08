import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { appendImprovementAudit, getImprovementCycle } from './repository.ts';
import { collectImprovementObservations, persistImprovementObservations, type ImprovementObservations } from './analyzer.ts';

export type ImprovementFinding = {
  metric: string;
  severity: 'warning' | 'critical';
  current: number;
  previous: number | null;
  threshold: number;
  sampleSize: number;
  hypothesis: string;
  objectiveTitle: string;
  target: number;
};

export type ImprovementDiagnostic = {
  cycleId: string;
  window: { since: string; until: string };
  previousWindow: { since: string; until: string };
  observations: ImprovementObservations;
  previous: ImprovementObservations;
  findings: ImprovementFinding[];
  objectivesCreated: number;
};

const ratio = (numerator: number, denominator: number) => denominator > 0 ? numerator / denominator : 0;
const round = (value: number) => Math.round(value * 10000) / 10000;

/**
 * Compares two equal aggregate-only windows and persists measurable objectives.
 * It never reads conversations, prompts, tool payloads, memory or agent outputs.
 */
export function diagnoseImprovementCycle(
  db: DatabaseSync,
  cycleId: string,
  since: Date,
  until = new Date(),
): ImprovementDiagnostic | string {
  const cycle = getImprovementCycle(db, cycleId);
  if (!cycle) return 'Cycle introuvable.';
  if (!['queued', 'running'].includes(cycle.status)) return 'Le diagnostic exige un cycle en attente ou en cours.';
  if (!Number.isFinite(since.getTime()) || !Number.isFinite(until.getTime()) || since >= until) {
    return 'Fenêtre de diagnostic invalide.';
  }

  const durationMs = until.getTime() - since.getTime();
  const previousSince = new Date(since.getTime() - durationMs);
  const previousUntil = new Date(since.getTime() - 1);
  const current = collectImprovementObservations(db, since, until);
  const previous = collectImprovementObservations(db, previousSince, previousUntil);
  const findings: ImprovementFinding[] = [];

  const add = (finding: ImprovementFinding) => findings.push({ ...finding, current: round(finding.current),
    previous: finding.previous === null ? null : round(finding.previous), threshold: round(finding.threshold), target: round(finding.target) });

  // Error rate: at least 20 events, and either a materially high rate or a clear deterioration.
  if (current.activity.total >= 20) {
    const currentRate = current.activity.errorRate;
    const previousRate = previous.activity.total >= 20 ? previous.activity.errorRate : null;
    if (currentRate >= 0.05 && (previousRate === null || currentRate - previousRate >= 0.02 || currentRate >= 0.1)) {
      add({ metric: 'activity.error_rate', severity: currentRate >= 0.15 ? 'critical' : 'warning',
        current: currentRate, previous: previousRate, threshold: 0.05, sampleSize: current.activity.total,
        hypothesis: 'Le taux d’erreur opérationnelle est élevé ; examiner les catégories d’opérations en environnement contrôlé.',
        objectiveTitle: 'Réduire le taux d’erreur opérationnelle',
        target: Math.max(0, currentRate * 0.8) });
    }
  }

  // Agent orchestration failures: require a meaningful number of runs.
  if (current.orchestration.total >= 5) {
    const failureRate = ratio(current.orchestration.failed, current.orchestration.total);
    const previousFailureRate = previous.orchestration.total >= 5
      ? ratio(previous.orchestration.failed, previous.orchestration.total) : null;
    if (failureRate >= 0.15 && (previousFailureRate === null || failureRate - previousFailureRate >= 0.05 || failureRate >= 0.3)) {
      add({ metric: 'orchestration.failure_rate', severity: failureRate >= 0.3 ? 'critical' : 'warning',
        current: failureRate, previous: previousFailureRate, threshold: 0.15, sampleSize: current.orchestration.total,
        hypothesis: 'Les exécutions d’équipes échouent fréquemment ; vérifier les étapes, contrats et limites d’exécution sans exposer leurs contenus.',
        objectiveTitle: 'Améliorer le taux de réussite des équipes d’agents',
        target: Math.max(0, failureRate * 0.75) });
    }
  }

  // Latency: the activity table contains aggregate durations only.
  if (current.activity.total >= 10 && current.activity.averageDurationMs !== null && current.activity.averageDurationMs >= 15000) {
    add({ metric: 'activity.average_duration_ms', severity: current.activity.averageDurationMs >= 30000 ? 'critical' : 'warning',
      current: current.activity.averageDurationMs, previous: previous.activity.averageDurationMs,
      threshold: 15000, sampleSize: current.activity.total,
      hypothesis: 'La durée moyenne des opérations est élevée ; rechercher les étapes coûteuses avec des mesures agrégées.',
      objectiveTitle: 'Réduire la durée moyenne des opérations',
      target: current.activity.averageDurationMs * 0.8 });
  }

  // Compare cost per model call rather than total spend, to avoid confusing volume with efficiency.
  if (current.usage.calls >= 10 && previous.usage.calls >= 10) {
    const currentCostPerCall = current.usage.costUsd / current.usage.calls;
    const previousCostPerCall = previous.usage.costUsd / previous.usage.calls;
    if (previousCostPerCall > 0 && currentCostPerCall >= previousCostPerCall * 1.25) {
      add({ metric: 'usage.cost_per_call_usd', severity: currentCostPerCall >= previousCostPerCall * 1.5 ? 'critical' : 'warning',
        current: currentCostPerCall, previous: previousCostPerCall, threshold: previousCostPerCall * 1.25,
        sampleSize: current.usage.calls,
        hypothesis: 'Le coût moyen par appel modèle a augmenté ; comparer les stratégies et modèles sur un benchmark identique.',
        objectiveTitle: 'Réduire le coût moyen par appel modèle',
        target: previousCostPerCall * 1.1 });
    }
  }

  persistImprovementObservations(db, cycleId, current);
  const insertObjective = db.prepare(`INSERT INTO improvement_objectives
    (id,cycle_id,title,description,success_criteria_json,status,created_at,updated_at)
    VALUES (?,?,?,?,?,'proposed',?,?)`);
  let objectivesCreated = 0;
  const at = until.toISOString();
  db.exec('BEGIN');
  try {
    for (const finding of findings) {
      const exists = db.prepare("SELECT id FROM improvement_objectives WHERE cycle_id=? AND title=? AND status IN ('proposed','accepted') LIMIT 1")
        .get(cycleId, finding.objectiveTitle);
      if (exists) continue;
      const criteria = [{
        metric: finding.metric,
        operator: 'less_than_or_equal',
        target: finding.target,
        baseline: finding.current,
        sampleSize: finding.sampleSize,
        minSampleSize: finding.metric === 'orchestration.failure_rate' ? 5 : finding.metric === 'usage.cost_per_call_usd' ? 10 : finding.metric === 'activity.average_duration_ms' ? 10 : 20,
        window: { since: current.window.since, until: current.window.until },
      }];
      insertObjective.run(randomUUID(), cycleId, finding.objectiveTitle, finding.hypothesis, JSON.stringify(criteria), at, at);
      objectivesCreated++;
    }
    appendImprovementAudit(db, cycleId, 'diagnostic.completed', {
      window: current.window, previousWindow: previous.window,
      findingCount: findings.length, objectivesCreated,
      findings: findings.map(({ metric, severity, current: value, previous: prior, sampleSize }) =>
        ({ metric, severity, current: value, previous: prior, sampleSize })),
    }, until);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  return {
    cycleId, window: current.window, previousWindow: previous.window,
    observations: current, previous, findings, objectivesCreated,
  };
}
