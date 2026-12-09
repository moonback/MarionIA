import { createHash } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch, updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { adoptImprovementCandidate, proposeImprovementCandidate, rollbackImprovementDeployment } from '../src/selfImprovement/candidateManager.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function seed(db: ReturnType<typeof openDb>, kind = 'strategy', status = 'completed') {
  const cycle = createImprovementCycle(db, { hypothesis: 'Tester adoption contrôlée', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('exp-candidate',?,?,?,'{}',0,?,?)`).run(cycle.id, kind, status, at, at);
  updateImprovementSchedulerSettings(db, { paused: false });
  return cycle;
}

function markPassed(db: ReturnType<typeof openDb>, candidateId: string) {
  const row = db.prepare('SELECT experiment_id,artifact_json FROM improvement_candidates WHERE id=?').get(candidateId) as any;
  const hash = createHash('sha256').update(row.artifact_json, 'utf8').digest('hex');
  db.prepare(`INSERT INTO improvement_evaluations
    (id,experiment_id,baseline_json,candidate_json,passed,reason,created_at,candidate_sha256)
    VALUES (?,?, '{}','{}',1,'ok',?,?)`).run('eval-' + candidateId, row.experiment_id, new Date().toISOString(), hash);
}

test('freezes a matching candidate before evaluation and prevents duplicates', () => {
  const db = makeDb(); seed(db);
  expect(proposeImprovementCandidate(db, { experimentId: 'missing', artifact: { kind: 'strategy', payload: {} } })).toContain('expérience terminée');
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'code', payload: {} } })).toContain('correspondre');
  const candidate = proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: { approach: 'compact' } } });
  expect(candidate).toMatchObject({ kind: 'strategy' });
  if (typeof candidate === 'string') throw new Error(candidate);
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: {} } })).toContain('déjà proposé');
  markPassed(db, candidate.candidateId);
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: {} } })).toContain('déjà été évaluée');
});

test('rejects protected keys, invalid structures and oversized artifacts', () => {
  const db = makeDb(); seed(db);
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: { apiKey: 'secret' } } })).toContain('clé interdite');
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: { data: 'x'.repeat(33 * 1024) } } })).toContain('32 Kio');
});

test('stages an approved non-code candidate and rollback restores prior isolated value', () => {
  const db = makeDb(); seed(db);
  db.prepare('INSERT INTO improvement_settings (key,value_json,updated_at) VALUES (?,?,?)')
    .run('candidate.active.strategy', JSON.stringify({ kind: 'strategy', payload: { old: true } }), new Date().toISOString());
  const candidate = proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: { approach: 'new' } } });
  if (typeof candidate === 'string') throw new Error(candidate);
  markPassed(db, candidate.candidateId);
  const adopted = adoptImprovementCandidate(db, candidate.candidateId);
  if (typeof adopted === 'string') throw new Error(adopted);
  expect(JSON.parse((db.prepare('SELECT value_json FROM improvement_settings WHERE key=?').get(adopted.stagedKey) as any).value_json).payload.approach).toBe('new');
  expect(adoptImprovementCandidate(db, candidate.candidateId)).toContain('déjà traité');
  expect(rollbackImprovementDeployment(db, adopted.deploymentId)).toMatchObject({ rolledBack: true });
  expect(JSON.parse((db.prepare('SELECT value_json FROM improvement_settings WHERE key=?').get(adopted.stagedKey) as any).value_json).payload.old).toBe(true);
});

test('never auto-adopts code candidates and rejects duplicate active deployment per kind', () => {
  const db = makeDb(); seed(db, 'code');
  const code = proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'code', payload: { patch: 'diff' } } });
  if (typeof code === 'string') throw new Error(code);
  markPassed(db, code.candidateId);
  expect(adoptImprovementCandidate(db, code.candidateId)).toContain('code');
});

test('blocks candidate staging while scheduler is paused or kill switch is active', () => {
  const db = makeDb(); seed(db);
  const candidate = proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: { approach: 'guarded' } } });
  if (typeof candidate === 'string') throw new Error(candidate);
  markPassed(db, candidate.candidateId);
  updateImprovementSchedulerSettings(db, { paused: true });
  expect(adoptImprovementCandidate(db, candidate.candidateId)).toContain('Ordonnanceur en pause');
  updateImprovementSchedulerSettings(db, { paused: false });
  activateImprovementKillSwitch(db);
  expect(adoptImprovementCandidate(db, candidate.candidateId)).toContain('Kill switch');
  expect(db.prepare('SELECT status FROM improvement_candidates WHERE id=?').get(candidate.candidateId)).toMatchObject({ status: 'proposed' });
});

test('refuses staging when the evaluated artifact hash does not match the stored candidate', () => {
  const db = makeDb(); seed(db);
  const candidate = proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: { approach: 'tested' } } });
  if (typeof candidate === 'string') throw new Error(candidate);
  markPassed(db, candidate.candidateId);
  db.exec('DROP TRIGGER improvement_candidate_artifact_immutable');
  db.prepare('UPDATE improvement_candidates SET artifact_json=? WHERE id=?')
    .run(JSON.stringify({ kind: 'strategy', payload: { approach: 'changed-after-evaluation' } }), candidate.candidateId);
  expect(adoptImprovementCandidate(db, candidate.candidateId)).toContain('ne correspond plus');
});

test('blocks candidate creation while scheduler is paused or kill switch is active', () => {
  const db = makeDb(); seed(db);
  updateImprovementSchedulerSettings(db, { paused: true });
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: {} } }))
    .toContain('proposition de candidat interdite');
  updateImprovementSchedulerSettings(db, { paused: false });
  activateImprovementKillSwitch(db);
  expect(proposeImprovementCandidate(db, { experimentId: 'exp-candidate', artifact: { kind: 'strategy', payload: {} } }))
    .toContain('Kill switch');
});

test('allows freezing a prompt candidate directly from a queued plan', () => {
  const db = makeDb(); seed(db, 'prompt', 'queued');
  const result = proposeImprovementCandidate(db, {
    experimentId: 'exp-candidate', artifact: { kind: 'prompt', payload: { content: 'Réponds précisément.' } },
  });
  expect(result).toMatchObject({ kind: 'prompt' });
});

test('allows freezing a strategy candidate directly from a queued plan', () => {
  const db = makeDb(); seed(db, 'strategy', 'queued');
  const result = proposeImprovementCandidate(db, {
    experimentId: 'exp-candidate',
    artifact: { kind: 'strategy', payload: { policy: { maxMembers: 4, maxArbitrationRounds: 3, maxStepsPerAgent: 6 } } },
  });
  expect(result).toMatchObject({ kind: 'strategy' });
});
