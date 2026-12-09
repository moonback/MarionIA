import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { appendImprovementAudit } from './repository.ts';
import { getSettings } from '../db.ts';
import { getImprovementSchedulerStatus } from './scheduler.ts';
import type { EvaluationSnapshot } from './evaluator.ts';

export type ImprovementBenchmarkProvider = {
  id: string;
  run(input: {
    experimentId: string;
    cycleId: string;
    baselineArtifact: unknown;
    kind: 'prompt' | 'configuration' | 'strategy';
    plan: unknown;
    candidateArtifact: unknown;
  }): Promise<{
    suiteId: string;
    datasetSha256: string;
    modelId: string;
    baselineSha256: string;
    baseline: EvaluationSnapshot;
    candidate: EvaluationSnapshot;
  }>;
};

const activeBenchmarkIds = new Set<string>();

const validSnapshot = (value: unknown): value is EvaluationSnapshot => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.length > 0 && entries.length <= 100 && entries.every(([name, metric]) =>
    name.length > 0 && name.length <= 120 && !!metric && typeof metric === 'object' && !Array.isArray(metric) &&
    typeof (metric as any).value === 'number' && Number.isFinite((metric as any).value) &&
    Number.isInteger((metric as any).sampleSize) && (metric as any).sampleSize >= 0 &&
    ((metric as any).unit === undefined || (typeof (metric as any).unit === 'string' && (metric as any).unit.length <= 32)));
};

export async function runImprovementBenchmark(
  db: DatabaseSync,
  experimentId: string,
  provider?: ImprovementBenchmarkProvider,
  now = new Date(),
): Promise<{ benchmarkId: string; experimentId: string; suiteId: string; datasetSha256: string } | string> {
  const scheduler = getImprovementSchedulerStatus(db, now);
  if (!scheduler.canRun) return scheduler.killSwitch ? 'Kill switch actif : benchmark interdit.' : scheduler.paused ? 'Ordonnanceur en pause : benchmark interdit.' : 'Budget global épuisé : benchmark interdit.';
  if (!provider || typeof provider.id !== 'string' || !provider.id.trim() || provider.id.length > 120 ||
      typeof provider.run !== 'function') {
    return 'Aucun fournisseur de benchmark audité n’est installé ; exécution refusée.';
  }
  const experiment = db.prepare(`SELECT e.id,e.cycle_id,e.kind,e.status,e.input_json,
      c.status AS cycle_status, candidate.artifact_json,candidate.id AS candidate_id
    FROM improvement_experiments e JOIN improvement_cycles c ON c.id=e.cycle_id
    JOIN improvement_candidates candidate ON candidate.experiment_id=e.id AND candidate.status='proposed'
    WHERE e.id=?`).get(experimentId) as any;
  if (!experiment || (experiment.status !== 'completed' && !(['prompt','strategy','configuration'].includes(experiment.kind) && experiment.status === 'queued')) ||
      !['queued','running','paused'].includes(experiment.cycle_status)) {
    return 'Expérience terminée, ou plan prompt/stratégie/configuration en attente, cycle non terminal et candidat proposé obligatoires.';
  }
  if (!['prompt','configuration','strategy'].includes(experiment.kind)) {
    return 'Le benchmark automatique est limité aux expériences non-code.';
  }
  if (db.prepare('SELECT 1 FROM improvement_benchmark_runs WHERE experiment_id=?').get(experimentId)) {
    return 'Un benchmark immuable existe déjà pour cette expérience.';
  }
  const candidateCount = db.prepare("SELECT COUNT(*) AS count FROM improvement_candidates WHERE experiment_id=? AND status='proposed'")
    .get(experimentId) as { count: number };
  if (candidateCount.count !== 1) return 'Un seul candidat proposé est requis.';
  let plan: unknown;
  try { plan = JSON.parse(experiment.input_json)?.plan; } catch { return 'Plan expérimental invalide.'; }
  if (!plan) return 'Plan expérimental absent.';
  const candidateSha256 = createHash('sha256').update(experiment.artifact_json, 'utf8').digest('hex');
  if (activeBenchmarkIds.has(experimentId)) return 'Un benchmark est déjà en cours pour cette expérience.';
  activeBenchmarkIds.add(experimentId);
  const releaseBenchmark = () => activeBenchmarkIds.delete(experimentId);
  let result: Awaited<ReturnType<ImprovementBenchmarkProvider['run']>>;
  try {
    result = await provider.run({
      experimentId, cycleId: experiment.cycle_id, kind: experiment.kind, plan,
      baselineArtifact: experiment.kind === 'prompt' ? getSettings(db).persona : null,
      candidateArtifact: JSON.parse(experiment.artifact_json),
    });
  } catch {
    appendImprovementAudit(db, experiment.cycle_id, 'benchmark.failed', { experimentId, providerId: provider.id }, now);
    releaseBenchmark();
    return 'Le fournisseur de benchmark a échoué ; aucune mesure n’a été enregistrée.';
  }
  if (!result || typeof result.suiteId !== 'string' || !result.suiteId.trim() || result.suiteId.length > 120 ||
      !/^[a-f0-9]{64}$/i.test(result.datasetSha256) ||
      typeof result.modelId !== 'string' || !result.modelId.trim() || result.modelId.length > 160 ||
      !/^[a-f0-9]{64}$/i.test(result.baselineSha256) ||
      !validSnapshot(result.baseline) || !validSnapshot(result.candidate)) {
    appendImprovementAudit(db, experiment.cycle_id, 'benchmark.invalid_result', { experimentId, providerId: provider.id }, now);
    releaseBenchmark();
    return 'Résultat du benchmark invalide ; aucune mesure n’a été enregistrée.';
  }
  const afterRunScheduler = getImprovementSchedulerStatus(db, now);
  if (!afterRunScheduler.canRun) { releaseBenchmark(); return afterRunScheduler.killSwitch ? 'Kill switch activé pendant le benchmark ; résultat non enregistré.' : afterRunScheduler.paused ? 'Ordonnanceur mis en pause pendant le benchmark ; résultat non enregistré.' : 'Budget global épuisé pendant le benchmark ; résultat non enregistré.'; }
  const current = db.prepare("SELECT artifact_json,status FROM improvement_candidates WHERE id=?").get(experiment.candidate_id) as any;
  if (!current || current.status !== 'proposed' || createHash('sha256').update(current.artifact_json, 'utf8').digest('hex') !== candidateSha256) {
    releaseBenchmark();
    return 'Le candidat a changé pendant le benchmark ; résultat rejeté.';
  }
  const benchmarkId = randomUUID(), at = now.toISOString();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO improvement_benchmark_runs
      (id,experiment_id,candidate_sha256,suite_id,dataset_sha256,provider_id,baseline_json,candidate_json,completed_at,model_id,baseline_sha256)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        benchmarkId, experimentId, candidateSha256, result.suiteId, result.datasetSha256.toLowerCase(),
        provider.id, JSON.stringify(result.baseline), JSON.stringify(result.candidate), at,
        result.modelId, result.baselineSha256,
      );
    db.prepare("UPDATE improvement_experiments SET status='completed',updated_at=? WHERE id=? AND status='queued'").run(at, experimentId);
    appendImprovementAudit(db, experiment.cycle_id, 'benchmark.completed', {
      experimentId, benchmarkId, suiteId: result.suiteId, datasetSha256: result.datasetSha256.toLowerCase(),
      providerId: provider.id, candidateSha256, modelId: result.modelId,
      baselineSha256: result.baselineSha256,
    }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    releaseBenchmark();
    if (String(error).includes('UNIQUE constraint failed')) return 'Un benchmark a déjà été enregistré pour cette expérience.';
    throw error;
  }
  releaseBenchmark();
  return { benchmarkId, experimentId, suiteId: result.suiteId, datasetSha256: result.datasetSha256.toLowerCase() };
}
