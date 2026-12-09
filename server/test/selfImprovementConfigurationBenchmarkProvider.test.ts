import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle, getImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch, updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { createConfigurationBenchmarkProvider } from '../src/selfImprovement/configurationBenchmarkProvider.ts';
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
const expectedFor = (input: string) => expected.get(input.match(/temperature-\d+/)?.[0] ?? '') ?? '';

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
