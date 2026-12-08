import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';
import { executeCodeExperiment } from '../src/selfImprovement/experimentRunner.ts';
import {
  DEFAULT_SANDBOX_LIMITS, inspectSandboxProvider, validateSandboxLimits, validateSandboxSource,
  type SandboxProvider,
} from '../src/selfImprovement/sandbox.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function seed(db: ReturnType<typeof openDb>) {
  const cycle = createImprovementCycle(db, { hypothesis: 'Tester le laboratoire', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('exp-code',?,'code','queued','{}',0,?,?)`).run(cycle.id, at, at);
  return cycle;
}

test('fails closed without an OS sandbox provider and records an audit event', async () => {
  const db = makeDb(), cycle = seed(db);
  const result = await executeCodeExperiment(db, { experimentId: 'exp-code', cycleId: cycle.id, source: 'process.exit(0)' });
  expect(result).toMatchObject({ ok: false, status: 503 });
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get('exp-code')).toMatchObject({ status: 'queued' });
  expect(db.prepare("SELECT event FROM improvement_audit WHERE cycle_id=? ORDER BY id DESC LIMIT 1").get(cycle.id))
    .toMatchObject({ event: 'experiment.execution_blocked' });
});

test('rejects invalid source and oversized limits', () => {
  expect(validateSandboxSource('')).not.toBeNull();
  expect(validateSandboxSource('x'.repeat(256 * 1024 + 1))).not.toBeNull();
  expect(validateSandboxSource('console.log("ok")')).toBeNull();
  expect(validateSandboxLimits({ ...DEFAULT_SANDBOX_LIMITS, timeoutMs: 30_001 })).not.toBeNull();
  expect(validateSandboxLimits({ ...DEFAULT_SANDBOX_LIMITS, memoryMb: 4096 })).not.toBeNull();
});

test('rejects providers that do not declare every isolation capability', () => {
  const incomplete = { capabilities: { isolatedProcess: true } } as unknown as SandboxProvider;
  expect(inspectSandboxProvider(incomplete)).toMatchObject({ available: false });
  expect(inspectSandboxProvider()).toMatchObject({ available: false });
});
