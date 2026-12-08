import { expect, test } from 'vitest';
import { createStrategyBenchmarkProvider } from '../src/selfImprovement/strategyBenchmarkProvider.ts';

const provider = createStrategyBenchmarkProvider();
const input = (policy: unknown) => ({
  experimentId: 'strategy-replay-test',
  cycleId: 'cycle-test',
  kind: 'strategy' as const,
  plan: { successCriteria: [] },
  baselineArtifact: null,
  candidateArtifact: { kind: 'strategy', payload: { policy } },
});

test('replays a bounded strategy against the fixed orchestration scenarios', async () => {
  const result = await provider.run(input({
    maxMembers: 4,
    maxArbitrationRounds: 3,
    maxStepsPerAgent: 6,
  }));
  expect(result.suiteId).toBe('marion-orchestration-policy-replay-v1');
  expect(result.modelId).toBe('deterministic-no-model-v1');
  expect(result.datasetSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(result.baselineSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(result.baseline['orchestration.task_success_rate']).toMatchObject({ value: 1, sampleSize: 12, unit: 'ratio' });
  expect(result.candidate['orchestration.task_success_rate']).toMatchObject({ value: 1, sampleSize: 12, unit: 'ratio' });
  expect(result.candidate['orchestration.resource_capacity_units'].value)
    .toBeLessThan(result.baseline['orchestration.resource_capacity_units'].value);
  expect(result.candidate['orchestration.scenario_contract_validation_rate'])
    .toMatchObject({ value: 1, sampleSize: 12, unit: 'ratio' });
});

test('rejects attempts to weaken mandatory orchestration contracts or exceed host limits', async () => {
  await expect(provider.run(input({
    maxMembers: 4,
    maxArbitrationRounds: 3,
    maxStepsPerAgent: 6,
    contractValidation: false,
  }))).rejects.toThrow('maxMembers');
  await expect(provider.run(input({
    maxMembers: 9,
    maxArbitrationRounds: 3,
    maxStepsPerAgent: 6,
  }))).rejects.toThrow('maxMembers');
});

test('rejects strategy payload fields outside the bounded policy contract', async () => {
  await expect(provider.run({
    ...input({ maxMembers: 4, maxArbitrationRounds: 3, maxStepsPerAgent: 6 }),
    candidateArtifact: {
      kind: 'strategy',
      payload: { policy: { maxMembers: 4, maxArbitrationRounds: 3, maxStepsPerAgent: 6 }, override: true },
    },
  })).rejects.toThrow('only the bounded policy object');
});

test('rejects non-strategy artifacts before measuring anything', async () => {
  await expect(provider.run({
    ...input({ maxMembers: 4, maxArbitrationRounds: 3, maxStepsPerAgent: 6 }),
    kind: 'prompt',
  })).rejects.toThrow('strategy candidate');
});
