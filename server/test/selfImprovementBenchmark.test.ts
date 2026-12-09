import { createHash } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch, updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { runImprovementBenchmark } from '../src/selfImprovement/benchmark.ts';
import { evaluateImprovementExperiment } from '../src/selfImprovement/evaluator.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function seed(db: ReturnType<typeof openDb>) {
  const cycle = createImprovementCycle(db, { hypothesis: 'Benchmark reproductible', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  updateImprovementSchedulerSettings(db, { paused: false });
  const at = new Date().toISOString();
  const plan = { successCriteria: [{ metric: 'quality.error_rate', operator: 'less_than_or_equal', target: 0.1, minSampleSize: 10 }] };
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('exp-benchmark',?,'strategy','completed',?,0,?,?)`).run(cycle.id, JSON.stringify({ plan }), at, at);
  const artifact = JSON.stringify({ kind: 'strategy', payload: { approach: 'candidate' } });
  db.prepare(`INSERT INTO improvement_candidates
    (id,experiment_id,version,artifact_json,status,created_at,updated_at)
    VALUES ('candidate-benchmark','exp-benchmark','1.0',?,'proposed',?,?)`).run(artifact, at, at);
  return { cycle, artifact };
}

const metrics = {
  baseline: { 'quality.error_rate': { value: 0.2, sampleSize: 20, unit: 'ratio' } },
  candidate: { 'quality.error_rate': { value: 0.08, sampleSize: 20, unit: 'ratio' } },
};

test('fails closed without an audited host benchmark provider', async () => {
  const db = makeDb(); seed(db);
  expect(await runImprovementBenchmark(db, 'exp-benchmark')).toContain('Aucun fournisseur');
  expect(db.prepare('SELECT COUNT(*) AS count FROM improvement_benchmark_runs').get()).toMatchObject({ count: 0 });
});

test('persists same-suite evidence bound to the exact candidate hash', async () => {
  const db = makeDb(); const { artifact } = seed(db);
  const provider = {
    id: 'audited-fixture-provider',
    run: async () => ({
      suiteId: 'fixed-suite-v1', datasetSha256: 'b'.repeat(64), modelId: 'test-model', baselineSha256: 'c'.repeat(64),
      baseline: metrics.baseline, candidate: metrics.candidate,
    }),
  };
  const result = await runImprovementBenchmark(db, 'exp-benchmark', provider);
  if (typeof result === 'string') throw new Error(result);
  expect(result.suiteId).toBe('fixed-suite-v1');
  const row = db.prepare('SELECT candidate_sha256,dataset_sha256,provider_id FROM improvement_benchmark_runs WHERE experiment_id=?')
    .get('exp-benchmark') as any;
  expect(row).toMatchObject({
    candidate_sha256: createHash('sha256').update(artifact, 'utf8').digest('hex'),
    dataset_sha256: 'b'.repeat(64), provider_id: 'audited-fixture-provider',
  });
  expect(() => db.prepare('UPDATE improvement_benchmark_runs SET suite_id=? WHERE experiment_id=?').run('tampered','exp-benchmark')).toThrow(/immutable/);
  expect(() => db.prepare('DELETE FROM improvement_benchmark_runs WHERE experiment_id=?').run('exp-benchmark')).toThrow(/cannot be deleted/);
  expect(await runImprovementBenchmark(db, 'exp-benchmark', provider)).toContain('immuable');
});

test('rejects invalid provider output and refuses while scheduler is paused', async () => {
  const db = makeDb(); seed(db);
  const provider = {
    id: 'bad-provider',
    run: async () => ({ suiteId: 'suite', datasetSha256: 'not-a-hash', baseline: {}, candidate: {} }),
  };
  expect(await runImprovementBenchmark(db, 'exp-benchmark', provider)).toContain('Résultat du benchmark invalide');
  updateImprovementSchedulerSettings(db, { paused: true });
  expect(await runImprovementBenchmark(db, 'exp-benchmark', provider)).toContain('Ordonnanceur en pause');
});

test('does not persist results if kill switch activates while provider is running', async () => {
  const db = makeDb(); seed(db);
  const provider = {
    id: 'slow-provider',
    run: async () => {
      activateImprovementKillSwitch(db);
      return {
        suiteId: 'fixed-suite-v1', datasetSha256: 'c'.repeat(64), modelId: 'test-model', baselineSha256: 'e'.repeat(64),
        baseline: metrics.baseline, candidate: metrics.candidate,
      };
    },
  };
  expect(await runImprovementBenchmark(db, 'exp-benchmark', provider)).toContain('Kill switch');
  expect(db.prepare('SELECT COUNT(*) AS count FROM improvement_benchmark_runs').get()).toMatchObject({ count: 0 });
});

test('prevents duplicate concurrent benchmark executions for one experiment', async () => {
  const db = makeDb(); seed(db);
  let release!: (value: any) => void;
  const pending = new Promise<any>(resolve => { release = resolve; });
  const provider = { id: 'slow-provider', run: async () => pending };
  const first = runImprovementBenchmark(db, 'exp-benchmark', provider);
  await Promise.resolve();
  expect(await runImprovementBenchmark(db, 'exp-benchmark', provider)).toContain('déjà en cours');
  release({
    suiteId: 'fixed-suite-v1', datasetSha256: 'd'.repeat(64), modelId: 'test-model', baselineSha256: 'e'.repeat(64),
    baseline: metrics.baseline, candidate: metrics.candidate,
  });
  const result = await first;
  expect(typeof result).not.toBe('string');
});

test('runs a queued prompt plan through benchmark and evaluation', async () => {
  const db = makeDb();
  const cycle = createImprovementCycle(db, { hypothesis: 'Prompt benchmark end-to-end', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  updateImprovementSchedulerSettings(db, { paused: false });
  const at = new Date().toISOString();
  const plan = { successCriteria: [{ metric: 'quality.error_rate', operator: 'less_than_or_equal', target: 0.1, minSampleSize: 10 }] };
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('queued-prompt',?,'prompt','queued',?,0,?,?)`).run(cycle.id, JSON.stringify({ plan }), at, at);
  const artifact = JSON.stringify({ kind: 'prompt', payload: { content: 'Réponds précisément.' } });
  db.prepare(`INSERT INTO improvement_candidates
    (id,experiment_id,version,artifact_json,status,created_at,updated_at)
    VALUES ('queued-prompt-candidate','queued-prompt','1.0',?,'proposed',?,?)`).run(artifact, at, at);
  const provider = {
    id: 'prompt-fixture-provider',
    run: async () => ({
      suiteId: 'marion-prompt-following-v1', datasetSha256: 'a'.repeat(64),
      modelId: 'fixture-model', baselineSha256: 'b'.repeat(64),
      baseline: { 'quality.error_rate': { value: 0.2, sampleSize: 20, unit: 'ratio' } },
      candidate: { 'quality.error_rate': { value: 0.08, sampleSize: 20, unit: 'ratio' } },
    }),
  };
  const benchmark = await runImprovementBenchmark(db, 'queued-prompt', provider);
  expect(typeof benchmark).not.toBe('string');
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get('queued-prompt')).toMatchObject({ status: 'completed' });
  const evaluation = evaluateImprovementExperiment(db, { experimentId: 'queued-prompt' });
  expect(typeof evaluation).not.toBe('string');
  if (typeof evaluation !== 'string') expect(evaluation.passed).toBe(true);
});
