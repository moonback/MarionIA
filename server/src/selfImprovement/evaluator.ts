import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { appendImprovementAudit } from './repository.ts';
import { getImprovementSchedulerStatus } from './scheduler.ts';

export type EvaluationMetric = { value: number; sampleSize: number; unit?: string };
export type EvaluationSnapshot = Record<string, EvaluationMetric>;
export type ImprovementEvaluation = {
  evaluationId: string;
  experimentId: string;
  passed: boolean;
  checks: Array<{
    metric: string;
    passed: boolean;
    baseline: number;
    candidate: number;
    target: number;
    operator: 'less_than_or_equal' | 'greater_than_or_equal';
    sampleSize: number;
    minSampleSize: number;
    reason: string;
  }>;
  reason: string;
};

const validSnapshot = (snapshot: unknown): snapshot is EvaluationSnapshot => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  const entries = Object.entries(snapshot as Record<string, unknown>);
  return entries.length > 0 && entries.length <= 100 && entries.every(([name, raw]) =>
    name.length > 0 && name.length <= 120 && !!raw && typeof raw === 'object' && !Array.isArray(raw) &&
    typeof (raw as any).value === 'number' && Number.isFinite((raw as any).value) &&
    Number.isInteger((raw as any).sampleSize) && (raw as any).sampleSize >= 0 &&
    ((raw as any).unit === undefined || (typeof (raw as any).unit === 'string' && (raw as any).unit.length <= 32)));
};

const parseJson = (raw: string): any => { try { return JSON.parse(raw); } catch { return null; } };

/**
 * Evaluates only persisted measurements produced by the host-installed benchmark provider.
 * HTTP callers cannot submit metric snapshots. The evidence is bound to the exact frozen
 * candidate artifact and its dataset hash. No LLM, code execution or adoption occurs here.
 */
export function evaluateImprovementExperiment(
  db: DatabaseSync,
  input: { experimentId: string },
  now = new Date(),
): ImprovementEvaluation | string {
  if (getImprovementSchedulerStatus(db, now).killSwitch) return 'Kill switch actif : évaluation autonome interdite.';
  const experiment = db.prepare(`SELECT e.id,e.cycle_id,e.status,e.input_json,c.status AS cycle_status,
      candidate.id AS candidate_id,candidate.artifact_json
    FROM improvement_experiments e JOIN improvement_cycles c ON c.id=e.cycle_id
    LEFT JOIN improvement_candidates candidate ON candidate.experiment_id=e.id AND candidate.status='proposed'
    WHERE e.id=?`).get(input.experimentId) as any;
  if (!experiment || experiment.status !== 'completed' || !['queued','running','paused'].includes(experiment.cycle_status)) {
    return 'Expérience terminée et cycle actif (queued, running ou paused) requis pour l’évaluation.';
  }
  if (db.prepare('SELECT 1 FROM improvement_evaluations WHERE experiment_id=?').get(input.experimentId)) {
    return 'Cette expérience possède déjà une évaluation ; les résultats sont immuables.';
  }
  if (!experiment.candidate_id || typeof experiment.artifact_json !== 'string') {
    return 'Un candidat doit être proposé et figé avant toute évaluation.';
  }
  const candidateCount = db.prepare("SELECT COUNT(*) AS count FROM improvement_candidates WHERE experiment_id=? AND status='proposed'")
    .get(input.experimentId) as { count: number };
  if (candidateCount.count !== 1) return 'L’expérience doit avoir exactement un candidat proposé.';
  const candidateSha256 = createHash('sha256').update(experiment.artifact_json, 'utf8').digest('hex');
  const benchmark = db.prepare('SELECT candidate_sha256,baseline_json,candidate_json,suite_id,dataset_sha256,provider_id,model_id,baseline_sha256 FROM improvement_benchmark_runs WHERE experiment_id=?')
    .get(input.experimentId) as any;
  if (!benchmark || benchmark.candidate_sha256 !== candidateSha256 ||
      typeof benchmark.suite_id !== 'string' || !benchmark.suite_id.trim() ||
      typeof benchmark.provider_id !== 'string' || !benchmark.provider_id.trim() ||
      typeof benchmark.model_id !== 'string' || !benchmark.model_id.trim() ||
      !/^[a-f0-9]{64}$/i.test(benchmark.dataset_sha256) ||
      !/^[a-f0-9]{64}$/i.test(benchmark.baseline_sha256)) {
    return 'Un benchmark serveur correspondant exactement au candidat est obligatoire avant évaluation.';
  }
  const baseline = parseJson(benchmark.baseline_json), candidate = parseJson(benchmark.candidate_json);
  if (!validSnapshot(baseline) || !validSnapshot(candidate)) return 'Les mesures du benchmark enregistré sont invalides.';
  const payload = parseJson(experiment.input_json);
  const criteria = payload?.plan?.successCriteria;
  if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > 5) {
    return 'Les critères de réussite enregistrés sont absents ou invalides.';
  }
  const checks: ImprovementEvaluation['checks'] = [];
  for (const criterion of criteria) {
    if (!criterion || typeof criterion.metric !== 'string' ||
        !['less_than_or_equal','greater_than_or_equal'].includes(criterion.operator) ||
        typeof criterion.target !== 'number' || !Number.isFinite(criterion.target) ||
        !Number.isInteger(criterion.minSampleSize) || criterion.minSampleSize < 1) {
      return 'Un critère enregistré est invalide ; évaluation interrompue.';
    }
    const before = baseline[criterion.metric], after = candidate[criterion.metric];
    if (!before || !after || (before.unit ?? '') !== (after.unit ?? '')) {
      checks.push({
        metric: criterion.metric, passed: false, baseline: before?.value ?? NaN,
        candidate: after?.value ?? NaN, target: criterion.target, operator: criterion.operator,
        sampleSize: after?.sampleSize ?? 0, minSampleSize: criterion.minSampleSize,
        reason: 'Mesure absente ou unité incohérente.',
      });
      continue;
    }
    const enoughSamples = before.sampleSize >= criterion.minSampleSize && after.sampleSize >= criterion.minSampleSize;
    const targetMet = criterion.operator === 'less_than_or_equal'
      ? after.value <= criterion.target : after.value >= criterion.target;
    const noRegression = criterion.operator === 'less_than_or_equal'
      ? after.value <= before.value : after.value >= before.value;
    const passed = enoughSamples && targetMet && noRegression;
    const reason = !enoughSamples ? 'Échantillon insuffisant.'
      : !targetMet ? 'Seuil de l’objectif non atteint.'
      : !noRegression ? 'Régression détectée par rapport à la baseline.'
      : 'Seuil atteint sans régression.';
    checks.push({
      metric: criterion.metric, passed, baseline: before.value, candidate: after.value,
      target: criterion.target, operator: criterion.operator, sampleSize: after.sampleSize,
      minSampleSize: criterion.minSampleSize, reason,
    });
  }
  const passed = checks.length === criteria.length && checks.every(check => check.passed);
  const reason = passed
    ? 'Tous les critères mesurables sont satisfaits sans régression.'
    : checks.filter(check => !check.passed).map(check => `${check.metric}: ${check.reason}`).join(' ');
  const at = now.toISOString();
  const evaluationId = randomUUID();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO improvement_evaluations
      (id,experiment_id,baseline_json,candidate_json,passed,reason,created_at,candidate_sha256)
      VALUES (?,?,?,?,?,?,?,?)`).run(
        evaluationId, input.experimentId, JSON.stringify(baseline),
        JSON.stringify(candidate), passed ? 1 : 0, reason, at, candidateSha256,
      );
    db.prepare('UPDATE improvement_experiments SET status=?,updated_at=? WHERE id=? AND status=\'completed\'')
      .run(passed ? 'completed' : 'rejected', at, input.experimentId);
    appendImprovementAudit(db, experiment.cycle_id, passed ? 'evaluation.passed' : 'evaluation.rejected', {
      experimentId: input.experimentId, evaluationId, candidateSha256, checks: checks.map(({ metric, passed: ok, reason: why }) => ({ metric, passed: ok, reason: why })),
    }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { evaluationId, experimentId: input.experimentId, passed, checks, reason };
}
