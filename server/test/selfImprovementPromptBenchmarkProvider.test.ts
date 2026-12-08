import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle, getImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch, updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { createPromptBenchmarkProvider } from '../src/selfImprovement/promptBenchmarkProvider.ts';
import type { LlmClient } from '../src/types.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function seed(db: ReturnType<typeof openDb>) {
  const cycle = createImprovementCycle(db, { hypothesis: 'Prompt test', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  updateImprovementSchedulerSettings(db, { paused: false });
  return cycle;
}

const EXPECTED = ['PING','42','Bonjour','SAFE','17','81','Paris','3','ROUGE','2026','8','64','lundi','OUI','0','15','Tokyo','5','FIN','12'];
const expectedFor = (input: string) => EXPECTED[Number(input.match(/CAS (\d+)/)?.[1]) - 1];
const plan = { successCriteria: [{ metric: 'quality.exact_match_rate' }] };

test('runs the fixed prompt suite and computes exact-match metrics on the server', async () => {
  const db = makeDb(), cycle = seed(db);
  const calls: string[] = [];
  const client = {
    complete: async (request: any) => {
      const system = request.messages[0].content as string;
      const input = request.messages[1].content as string;
      calls.push(system);
      return {
        content: system === 'candidate' ? expectedFor(input) : 'incorrect',
        annotations: [],
        usage: { promptTokens: 10, completionTokens: 2, cost: 0.0001 },
      };
    },
  } as unknown as LlmClient;
  const provider = createPromptBenchmarkProvider(db, client);
  const result = await provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'prompt', plan,
    baselineArtifact: 'baseline',
    candidateArtifact: { kind: 'prompt', payload: { content: 'candidate' } },
  });
  expect(result.suiteId).toBe('marion-prompt-following-v1');
  expect(result.datasetSha256).toBe('0cdae03624dd03c21e7b0be3f261a4f691b231de030c1d2d86d28946ae279d26');
  expect(result.baseline['quality.exact_match_rate']).toMatchObject({ value: 0, sampleSize: 20, unit: 'ratio' });
  expect(result.candidate['quality.exact_match_rate']).toMatchObject({ value: 1, sampleSize: 20, unit: 'ratio' });
  expect(calls).toHaveLength(40);
  expect(getImprovementCycle(db, cycle.id)?.spentUsd).toBeCloseTo(0.004);
});

test('checks kill switch between model calls and stops the benchmark', async () => {
  const db = makeDb(), cycle = seed(db);
  let calls = 0;
  const client = {
    complete: async () => {
      calls++;
      if (calls === 1) activateImprovementKillSwitch(db);
      return { content: 'PING', annotations: [], usage: { promptTokens: 1, completionTokens: 1, cost: 0.0001 } };
    },
  } as unknown as LlmClient;
  const provider = createPromptBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'prompt', plan,
    baselineArtifact: 'baseline',
    candidateArtifact: { kind: 'prompt', payload: { content: 'candidate' } },
  })).rejects.toThrow('Scheduler paused');
  expect(calls).toBe(1);
});

test('rejects candidate prompt payloads without explicit content', async () => {
  const db = makeDb(), cycle = seed(db);
  const client = { complete: async () => { throw new Error('must not run'); } } as unknown as LlmClient;
  const provider = createPromptBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'prompt', plan,
    baselineArtifact: 'baseline',
    candidateArtifact: { kind: 'prompt', payload: { instructions: 'ambiguous' } },
  })).rejects.toThrow('payload.content or payload.prompt');
});

test('audits real model cost even when a single call exceeds the cycle remainder', async () => {
  const db = makeDb(), cycle = seed(db);
  const client = {
    complete: async () => ({
      content: 'PING', annotations: [],
      usage: { promptTokens: 10, completionTokens: 10, cost: 1.25 },
    }),
  } as unknown as LlmClient;
  const provider = createPromptBenchmarkProvider(db, client);
  await expect(provider.run({
    experimentId: 'exp', cycleId: cycle.id, kind: 'prompt', plan,
    baselineArtifact: 'baseline',
    candidateArtifact: { kind: 'prompt', payload: { content: 'candidate' } },
  })).rejects.toThrow('incurred cost was audited');
  const status = (await import('../src/selfImprovement/scheduler.ts')).getImprovementSchedulerStatus(db);
  expect(getImprovementCycle(db, cycle.id)?.spentUsd).toBeCloseTo(1.25);
  expect(status.dailySpentUsd).toBeCloseTo(1.25);
  expect(status.monthlySpentUsd).toBeCloseTo(1.25);
});
