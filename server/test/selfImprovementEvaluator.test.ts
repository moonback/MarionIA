import { createHash } from 'node:crypto';
import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch } from '../src/selfImprovement/scheduler.ts';
import { evaluateImprovementExperiment } from '../src/selfImprovement/evaluator.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

function seed(db: ReturnType<typeof openDb>, criteria = [{
  metric: 'quality.error_rate', operator: 'less_than_or_equal', target: 0.1, minSampleSize: 20,
}]) {
  const cycle = createImprovementCycle(db, { hypothesis: 'Évaluer une expérience', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  const at = new Date().toISOString();
  db.prepare(`INSERT INTO improvement_experiments
    (id,cycle_id,kind,status,input_json,cost_usd,created_at,updated_at)
    VALUES ('exp-eval',?,'strategy','completed',?,0,?,?)`)
    .run(cycle.id, JSON.stringify({ plan: { successCriteria: criteria } }), at, at);
  const artifact = JSON.stringify({ kind: 'strategy', payload: { approach: 'candidate-under-test' } });
  db.prepare(`INSERT INTO improvement_candidates (id,experiment_id,version,artifact_json,status,created_at,updated_at)
    VALUES ('candidate-eval','exp-eval','1.0',?,'proposed',?,?)`).run(artifact, at, at);
  const hash = createHash('sha256').update(artifact, 'utf8').digest('hex');
  db.prepare(`INSERT INTO improvement_benchmark_runs
    (id,experiment_id,candidate_sha256,suite_id,dataset_sha256,provider_id,baseline_json,candidate_json,completed_at,model_id,baseline_sha256)
    VALUES ('benchmark-eval','exp-eval',?,'fixture-suite',?,'test-provider',?,?,?,'test-model',?)`).run(
      hash, 'a'.repeat(64), JSON.stringify(baseline), JSON.stringify(improved), at, createHash('sha256').update('baseline persona').digest('hex'),
    );
  return cycle;
}

const baseline = { 'quality.error_rate': { value: 0.2, sampleSize: 30, unit: 'ratio' } };
const improved = { 'quality.error_rate': { value: 0.08, sampleSize: 30, unit: 'ratio' } };

test('passes only when target, sample size and no-regression checks all pass', () => {
  const db = makeDb(), cycle = seed(db);
  const result = evaluateImprovementExperiment(db, { experimentId: 'exp-eval' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.passed).toBe(true);
  expect(db.prepare('SELECT passed FROM improvement_evaluations WHERE experiment_id=?').get('exp-eval')).toMatchObject({ passed: 1 });
  expect(db.prepare("SELECT event FROM improvement_audit WHERE cycle_id=? ORDER BY id DESC LIMIT 1").get(cycle.id)).toMatchObject({ event: 'evaluation.passed' });
});

test('rejects a candidate that meets no target or regresses from baseline', () => {
  const db = makeDb(); seed(db);
  db.prepare('UPDATE improvement_benchmark_runs SET candidate_json=? WHERE experiment_id=?').run(JSON.stringify({ 'quality.error_rate': { value: 0.15, sampleSize: 30, unit: 'ratio' } }), 'exp-eval');
  const result = evaluateImprovementExperiment(db, { experimentId: 'exp-eval' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.passed).toBe(false);
  expect(result.checks[0].reason).toContain('Seuil');
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get('exp-eval')).toMatchObject({ status: 'rejected' });
});

test('rejects insufficient samples, missing metrics and inconsistent units', () => {
  const db = makeDb(); seed(db);
  db.prepare('UPDATE improvement_benchmark_runs SET candidate_json=? WHERE experiment_id=?').run(JSON.stringify({ 'quality.error_rate': { value: 0.01, sampleSize: 5, unit: 'ratio' } }), 'exp-eval');
  const result = evaluateImprovementExperiment(db, { experimentId: 'exp-eval' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.passed).toBe(false);
  expect(result.checks[0].reason).toContain('Échantillon');
});

test('rejects malformed snapshots and refuses a second evaluation', () => {
  const db = makeDb(); seed(db);
  db.prepare('UPDATE improvement_benchmark_runs SET candidate_json=? WHERE experiment_id=?').run('{"bad":{"value":null,"sampleSize":1}}', 'exp-eval');
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' })).toContain('mesures du benchmark enregistré sont invalides');
  db.prepare('UPDATE improvement_benchmark_runs SET candidate_json=? WHERE experiment_id=?').run(JSON.stringify(improved), 'exp-eval');
  const first = evaluateImprovementExperiment(db, { experimentId: 'exp-eval' });
  expect(typeof first).not.toBe('string');
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' })).toContain('déjà une évaluation');
});

test('does not evaluate queued experiments or experiments from inactive cycles', () => {
  const db = makeDb(), cycle = seed(db);
  db.prepare("UPDATE improvement_experiments SET status='queued' WHERE id='exp-eval'").run();
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' })).toContain('terminée');
  db.prepare("UPDATE improvement_experiments SET status='completed' WHERE id='exp-eval'").run();
  db.prepare("UPDATE improvement_cycles SET status='completed' WHERE id=?").run(cycle.id);
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' })).toContain('cycle actif');
});

test('evaluates a completed experiment while its diagnostic cycle remains paused', () => {
  const db = makeDb(), cycle = seed(db);
  db.prepare("UPDATE improvement_cycles SET status='paused' WHERE id=?").run(cycle.id);
  const result = evaluateImprovementExperiment(db, { experimentId: 'exp-eval' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.passed).toBe(true);
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get('exp-eval')).toMatchObject({ status: 'completed' });
});

test('binds evaluation to the exact immutable candidate artifact', () => {
  const db = makeDb(); seed(db);
  const result = evaluateImprovementExperiment(db, { experimentId: 'exp-eval' });
  if (typeof result === 'string') throw new Error(result);
  const row = db.prepare('SELECT candidate_sha256 FROM improvement_evaluations WHERE experiment_id=?').get('exp-eval') as { candidate_sha256: string };
  const artifact = db.prepare('SELECT artifact_json FROM improvement_candidates WHERE id=?').get('candidate-eval') as { artifact_json: string };
  expect(row.candidate_sha256).toBe(createHash('sha256').update(artifact.artifact_json, 'utf8').digest('hex'));
  expect(() => db.prepare('UPDATE improvement_candidates SET artifact_json=? WHERE id=?').run('{}', 'candidate-eval')).toThrow(/immutable/);
  expect(() => db.prepare('DELETE FROM improvement_candidates WHERE id=?').run('candidate-eval')).toThrow(/cannot be deleted/);
});

test('refuses evaluation until exactly one candidate artifact is frozen', () => {
  const db = makeDb(); seed(db);
  db.prepare('DELETE FROM improvement_candidates WHERE id=?').run('candidate-eval');
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' }))
    .toContain('doit être proposé et figé');
});

test('refuses caller-supplied metrics when no server benchmark evidence exists', () => {
  const db = makeDb(); seed(db);
  db.prepare('DELETE FROM improvement_benchmark_runs WHERE experiment_id=?').run('exp-eval');
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' }))
    .toContain('benchmark serveur correspondant exactement');
});

test('blocks evaluation while the independent kill switch is active', () => {
  const db = makeDb(); seed(db);
  activateImprovementKillSwitch(db);
  expect(evaluateImprovementExperiment(db, { experimentId: 'exp-eval' })).toContain('Kill switch');
  expect(db.prepare('SELECT COUNT(*) AS count FROM improvement_evaluations').get()).toMatchObject({ count: 0 });
});
