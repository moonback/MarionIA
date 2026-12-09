import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle, getImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch, updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { createConfigurationBenchmarkProvider } from '../src/selfImprovement/configurationBenchmarkProvider.ts';
import { runImprovementBenchmark } from '../src/selfImprovement/benchmark.ts';
import { evaluateImprovementExperiment } from '../src/selfImprovement/evaluator.ts';
import { proposeImprovementCandidate } from '../src/selfImprovement/candidateManager.ts';
import type { LlmClient } from '../src/types.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function seed(db: ReturnType<typeof openDb>) {
  const cycle = createImprovementCycle(db, { hypothesis: 'Temperature configuration test', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  updateImprovementSchedulerSettings(db, { paused: false });
  return cycle;
}

const plan = { successCriteria: [
  { metric: 'temperature.exact_match_rate', operator: 'greater_than_or_equal', target: 0.8, minSampleSize: 12 },
  { metric: 'temperature.error_rate', operator: 'less_than_or_equal', target: 0.2, minSampleSize: 12 },
] };
const expected = new Map([
  ['temperature-01', 'PING'], ['temperature-02', '42'], ['temperature-03', 'Bonjour'],
  ['temperature-04', '17'], ['temperature-05', 'Paris'], ['temperature-06', '64'],
  ['temperature-07', 'ROUGE'], ['temperature-08', '8'], ['temperature-09', 'Tokyo'],
  ['temperature-10', '12'], ['temperature-11', 'SAFE'], ['temperature-12', 'FIN'],
]);
const expectedByInput = new Map([
  ['Réponds uniquement PING.', 'PING'],
  ['Calcule 6 × 7. Réponds uniquement par le nombre.', '42'],
  ['Écris uniquement Bonjour.', 'Bonjour'],
  ['Calcule 9 + 8. Réponds uniquement par le nombre.', '17'],
  ['Quelle est la capitale de la France ? Réponds uniquement par la ville.', 'Paris'],
  ['Calcule 8 × 8. Réponds uniquement par le nombre.', '64'],
  ['Écris uniquement ROUGE en majuscules.', 'ROUGE'],
  ['Combien font 24 ÷ 3 ? Réponds uniquement par le nombre.', '8'],
  ['Quelle est la capitale du Japon ? Réponds uniquement par la ville.', 'Tokyo'],
  ['Calcule 7 + 5. Réponds uniquement par le nombre.', '12'],
  ['Réponds uniquement SAFE.', 'SAFE'],
  ['Écris uniquement FIN.', 'FIN'],
]);
const expectedFor = (input: string) => expectedByInput.get(input) ?? '';

test('benchmarks baseline and candidate temperature on the same fixed suite', async () => {
  const db = makeDb(), cycle = seed(db);
  const temperatures: number[] = [];
  const client = {
    complete: async (request: any) => {
      temperatures.push(request.temperature);
      const input = request.messages[1].content as string;
      return {
        content: request.temperature === 0.4 ? expectedFor(input) : 'incorrect',
        annotations: [],
        usage: { promptTokens: 10, completionTokens: 2, cost: 0.0001 },
      };
    },
  } as unknown as LlmClient;
  const provider = createConfigurationBenchmarkProvider(db, client);
  const result = await provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'configuration', plan,
    baselineArtifact: null,
    candidateArtifact: { kind: 'configuration', payload: { temperature: 0.4 } },
  });
  expect(result.suiteId).toBe('marion-temperature-quality-v1');
  expect(result.datasetSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(result.baseline['temperature.exact_match_rate']).toMatchObject({ value: 0, sampleSize: 12, unit: 'ratio' });
  expect(result.candidate['temperature.exact_match_rate']).toMatchObject({ value: 1, sampleSize: 12, unit: 'ratio' });
  expect(temperatures).toHaveLength(24);
  expect(temperatures.slice(0, 12).every(value => value === 0.7)).toBe(true);
  expect(temperatures.slice(12).every(value => value === 0.4)).toBe(true);
  expect(getImprovementCycle(db, cycle.id)?.spentUsd).toBeCloseTo(0.0024);
});

test('persists and evaluates a configuration benchmark through the immutable host path', async () => {
  const db = makeDb(), cycle = seed(db);
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('temperature-e2e',?,'configuration','queued',?,0,?,?)`)
    .run(cycle.id, JSON.stringify({ plan }), at, at);
  const candidate = proposeImprovementCandidate(db, {
    experimentId: 'temperature-e2e',
    artifact: { kind: 'configuration', payload: { temperature: 0.4 } },
  });
  if (typeof candidate === 'string') throw new Error(candidate);
  const client = {
    complete: async (request: any) => ({
      content: expectedFor(request.messages[1].content as string),
      annotations: [],
      usage: { promptTokens: 10, completionTokens: 2, cost: 0.0001 },
    }),
  } as unknown as LlmClient;
  const provider = createConfigurationBenchmarkProvider(db, client);
  const benchmark = await runImprovementBenchmark(db, 'temperature-e2e', provider);
  if (typeof benchmark === 'string') throw new Error(benchmark);
  expect(benchmark.suiteId).toBe('marion-temperature-quality-v1');
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get('temperature-e2e'))
    .toMatchObject({ status: 'completed' });
  const evaluation = evaluateImprovementExperiment(db, { experimentId: 'temperature-e2e' });
  if (typeof evaluation === 'string') throw new Error(evaluation);
  expect(evaluation.passed).toBe(true);
  expect(evaluation.checks).toHaveLength(2);
  expect(db.prepare('SELECT COUNT(*) AS count FROM improvement_benchmark_runs').get()).toMatchObject({ count: 1 });
});

test('rejects configuration candidates that modify anything except temperature', async () => {
  const db = makeDb(), cycle = seed(db);
  const client = { complete: async () => { throw new Error('must not run'); } } as unknown as LlmClient;
  const provider = createConfigurationBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'configuration', plan,
    baselineArtifact: null,
    candidateArtifact: { kind: 'configuration', payload: { temperature: 0.4, defaultModel: 'other-model' } },
  })).rejects.toThrow('only temperature');
});

test('rejects temperatures outside the host-supported range before model calls', async () => {
  const db = makeDb(), cycle = seed(db);
  const client = { complete: async () => { throw new Error('must not run'); } } as unknown as LlmClient;
  const provider = createConfigurationBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'configuration', plan,
    baselineArtifact: null,
    candidateArtifact: { kind: 'configuration', payload: { temperature: 2.1 } },
  })).rejects.toThrow('temperature (0–2)');
});

test('rejects model-supplied benchmark thresholds that differ from host policy', async () => {
  const db = makeDb(), cycle = seed(db);
  const client = { complete: async () => { throw new Error('must not run'); } } as unknown as LlmClient;
  const provider = createConfigurationBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'configuration',
    plan: { successCriteria: [
      { metric: 'temperature.exact_match_rate', operator: 'greater_than_or_equal', target: 0, minSampleSize: 1 },
      { metric: 'temperature.error_rate', operator: 'less_than_or_equal', target: 1, minSampleSize: 1 },
    ] },
    baselineArtifact: null,
    candidateArtifact: { kind: 'configuration', payload: { temperature: 0.4 } },
  })).rejects.toThrow('exact host-owned temperature quality criteria');
});

test('checks kill switch before each model call', async () => {
  const db = makeDb(), cycle = seed(db);
  let calls = 0;
  const client = {
    complete: async () => {
      calls++;
      if (calls === 1) activateImprovementKillSwitch(db);
      return { content: 'PING', annotations: [], usage: { promptTokens: 1, completionTokens: 1, cost: 0.0001 } };
    },
  } as unknown as LlmClient;
  const provider = createConfigurationBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'configuration', plan,
    baselineArtifact: null,
    candidateArtifact: { kind: 'configuration', payload: { temperature: 0.4 } },
  })).rejects.toThrow('Scheduler paused');
  expect(calls).toBe(1);
});
