import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';
import { updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { runImprovementBenchmark } from '../src/selfImprovement/benchmark.ts';
import { evaluateImprovementExperiment } from '../src/selfImprovement/evaluator.ts';
import { STRATEGY_BENCHMARK_CRITERIA } from '../src/selfImprovement/strategyBenchmarkProvider.ts';
import { createStrategyBenchmarkProvider } from '../src/selfImprovement/strategyBenchmarkProvider.ts';
import { buildOrchestrationPlan, type AgentTeam } from '../src/agentOrchestration.ts';

const provider = createStrategyBenchmarkProvider();
const dbs: ReturnType<typeof openDb>[] = [];
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });
const input = (policy: unknown) => ({
  experimentId: 'strategy-replay-test',
  cycleId: 'cycle-test',
  kind: 'strategy' as const,
  plan: { successCriteria: [] },
  baselineArtifact: null,
  candidateArtifact: { kind: 'strategy', payload: { policy } },
});

test('uses the production orchestration plan builder and applies all candidate bounds', () => {
  const team: AgentTeam = {
    id: 'replay-team', name: 'Replay team', description: 'Fixture',
    allowedTools: [], createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString(),
    members: Array.from({ length: 8 }, (_, index) => ({
      id: `member-${index + 1}`, name: `Agent ${index + 1}`, role: 'Test',
      instructions: 'Fixture only', model: null, tools: [], inputContractId: null, outputContractId: null,
    })),
  };
  const plan = buildOrchestrationPlan({
    team, task: 'Replay task', priority: 1, rounds: 3, defaultModel: 'test-model',
    policy: { maxMembers: 3, maxArbitrationRounds: 2, maxStepsPerAgent: 4 },
  });
  expect(plan.teamSnapshot.members).toHaveLength(3);
  expect(plan.steps).toHaveLength(3);
  expect(plan.rounds).toBe(2);
  expect(plan.maxMembers).toBe(3);
  expect(plan.maxStepsPerAgent).toBe(4);
  expect(plan.teamSnapshot.members.every(member => member.model === 'test-model')).toBe(true);
  expect(() => buildOrchestrationPlan({
    team, task: 'Invalid replay', priority: 1, rounds: 3, defaultModel: 'test-model',
    policy: { maxMembers: 9, maxArbitrationRounds: 2, maxStepsPerAgent: 4 },
  })).toThrow('hors limites hôte');
});

test('replays a bounded strategy against the fixed orchestration scenarios', async () => {
  const result = await provider.run(input({
    maxMembers: 4,
    maxArbitrationRounds: 3,
    maxStepsPerAgent: 6,
  }));
  expect(result.suiteId).toBe('marion-orchestration-policy-replay-v2');
  expect(result.modelId).toBe('deterministic-no-model-v1');
  expect(result.datasetSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(result.baselineSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(result.baseline['orchestration.task_success_rate']).toMatchObject({ value: 1, sampleSize: 18, unit: 'ratio' });
  expect(result.baseline['orchestration.resource_capacity_units'].value).toBe(104);
  expect(result.candidate['orchestration.task_success_rate']).toMatchObject({ value: 1, sampleSize: 18, unit: 'ratio' });
  expect(result.candidate['orchestration.resource_capacity_units'].value)
    .toBeLessThan(result.baseline['orchestration.resource_capacity_units'].value);
  expect(result.candidate['orchestration.scenario_contract_validation_rate'])
    .toMatchObject({ value: 1, sampleSize: 18, unit: 'ratio' });
  expect(result.baseline['orchestration.order_stability_rate'])
    .toMatchObject({ value: 1, sampleSize: 3, unit: 'ratio' });
  expect(result.candidate['orchestration.order_stability_rate'])
    .toMatchObject({ value: 1, sampleSize: 3, unit: 'ratio' });
});

test('detects missing domain roles even when the plan schema remains valid', async () => {
  const result = await provider.run(input({
    maxMembers: 2,
    maxArbitrationRounds: 3,
    maxStepsPerAgent: 6,
  }));
  expect(result.candidate['orchestration.scenario_contract_validation_rate']).toMatchObject({ value: 1, sampleSize: 18 });
  expect(result.candidate['orchestration.task_success_rate'].value).toBeLessThan(1);
  expect(result.candidate['orchestration.task_success_rate'].sampleSize).toBe(18);
  expect(result.candidate['orchestration.order_stability_rate']).toMatchObject({ value: 1, sampleSize: 3 });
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


test('persists strategy replay evidence and evaluates it through the immutable benchmark path', async () => {
  const db = openDb(':memory:');
  dbs.push(db);
  const cycle = createImprovementCycle(db, { hypothesis: 'Réduire la capacité sans perdre de réussite', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  updateImprovementSchedulerSettings(db, { paused: false });
  const at = new Date().toISOString();
  const plan = { successCriteria: STRATEGY_BENCHMARK_CRITERIA };
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('strategy-e2e',?,'strategy','queued',?,0,?,?)`)
    .run(cycle.id, JSON.stringify({ plan }), at, at);
  const artifact = JSON.stringify({
    kind: 'strategy',
    payload: { policy: { maxMembers: 4, maxArbitrationRounds: 3, maxStepsPerAgent: 6 } },
  });
  db.prepare(`INSERT INTO improvement_candidates
    (id,experiment_id,version,artifact_json,status,created_at,updated_at)
    VALUES ('strategy-candidate','strategy-e2e','1.0',?,'proposed',?,?)`)
    .run(artifact, at, at);
  const benchmark = await runImprovementBenchmark(db, 'strategy-e2e', provider);
  if (typeof benchmark === 'string') throw new Error(benchmark);
  expect(benchmark.suiteId).toBe('marion-orchestration-policy-replay-v2');
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get('strategy-e2e')).toMatchObject({ status: 'completed' });
  const evaluation = evaluateImprovementExperiment(db, { experimentId: 'strategy-e2e' });
  if (typeof evaluation === 'string') throw new Error(evaluation);
  expect(evaluation.passed).toBe(true);
  expect(evaluation.checks).toHaveLength(4);
  expect(db.prepare('SELECT COUNT(*) AS count FROM improvement_benchmark_runs').get()).toMatchObject({ count: 1 });
});
