import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { createImprovementCycle } from '../src/selfImprovement/repository.ts';
import { activateImprovementKillSwitch, updateImprovementSchedulerSettings } from '../src/selfImprovement/scheduler.ts';
import { createImprovementPlan } from '../src/selfImprovement/planner.ts';
import type { LlmClient } from '../src/types.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb = () => { const db = openDb(':memory:'); dbs.push(db); return db; };
afterEach(() => { for (const db of dbs.splice(0)) db.close(); });

const plan = {
  title: 'Réduire les erreurs de stratégie',
  hypothesis: 'Une consigne plus stricte réduit les erreurs.',
  kind: 'strategy',
  steps: [{ title: 'Établir la baseline', description: 'Mesurer sur le jeu de tests fixe.', validation: 'La baseline contient les 12 scénarios versionnés.' }],
  successCriteria: [
    { metric: 'orchestration.task_success_rate', operator: 'less_than_or_equal', target: 0, minSampleSize: 1 },
    { metric: 'orchestration.resource_capacity_units', operator: 'greater_than_or_equal', target: 9999, minSampleSize: 1 },
    { metric: 'orchestration.scenario_contract_validation_rate', operator: 'less_than_or_equal', target: 0, minSampleSize: 1 },
    { metric: 'orchestration.order_stability_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 3 },
  ],
  risks: ['Régression sur les cas rares'],
};
const fakeClient = (content = JSON.stringify(plan), cost = 0.01) => ({
  complete: async () => ({ content, annotations: [], usage: { promptTokens: 100, completionTokens: 100, cost } }),
}) as unknown as LlmClient;

function seed(db: ReturnType<typeof openDb>) {
  const cycle = createImprovementCycle(db, { hypothesis: 'Améliorer la qualité', budgetUsd: 1 });
  if (typeof cycle === 'string') throw new Error(cycle);
  db.prepare(`INSERT INTO improvement_objectives
    (id,cycle_id,title,description,success_criteria_json,status,created_at,updated_at)
    VALUES ('obj-1',?,'Réduire les erreurs','Objectif de test','[{"metric":"activity.error_rate","target":0.1}]','proposed',?,?)`)
    .run(cycle.id, new Date().toISOString(), new Date().toISOString());
  db.prepare(`INSERT INTO agent_teams (id,name,description,members_json,allowed_tools_json,created_at,updated_at)
    VALUES ('team-1','Équipe qualité','Analyse qualité',?,'[]',?,?)`)
    .run(JSON.stringify([
      { id:'m1',name:'Analyste',role:'Analyse',instructions:'Analyse les métriques.',model:null,tools:[],inputContractId:null,outputContractId:null },
      { id:'m2',name:'Critique',role:'Contre-analyse',instructions:'Cherche les risques.',model:null,tools:[],inputContractId:null,outputContractId:null },
    ]), new Date().toISOString(), new Date().toISOString());
  updateImprovementSchedulerSettings(db, { paused: false });
  return cycle;
}

test('creates a structured plan using existing team roles without running agents or tools', async () => {
  const db = makeDb(), cycle = seed(db);
  const result = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.plan.title).toBe(plan.title);
  expect(result.plan.requiresSandbox).toBe(false);
  expect(result.plan.successCriteria).toEqual([
    { metric: 'orchestration.task_success_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 18 },
    { metric: 'orchestration.resource_capacity_units', operator: 'less_than_or_equal', target: 104, minSampleSize: 18 },
    { metric: 'orchestration.scenario_contract_validation_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 18 },
    { metric: 'orchestration.order_stability_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 3 },
  ]);
  expect(db.prepare('SELECT status,kind FROM improvement_experiments WHERE id=?').get(result.experimentId)).toMatchObject({ status: 'queued', kind: 'strategy' });
  expect(db.prepare('SELECT spent_usd FROM improvement_cycles WHERE id=?').get(cycle.id)).toMatchObject({ spent_usd: 0.01 });
  expect(db.prepare("SELECT event FROM improvement_audit WHERE cycle_id=? ORDER BY id DESC LIMIT 1").get(cycle.id)).toMatchObject({ event: 'plan.created' });
  expect(db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get()).toMatchObject({ n: 0 });
});

test('configuration plans receive only the host-owned temperature quality criteria', async () => {
  const db = makeDb(), cycle = seed(db);
  const configurationPlan = {
    ...plan,
    title: 'Évaluer la température',
    hypothesis: 'Une température adaptée améliore le suivi des consignes.',
    kind: 'configuration',
    successCriteria: [
      { metric: 'temperature.exact_match_rate', operator: 'less_than_or_equal', target: 0, minSampleSize: 1 },
      { metric: 'temperature.error_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 1 },
    ],
  };
  const result = await createImprovementPlan(db, fakeClient(JSON.stringify(configurationPlan)), {
    cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1',
  });
  if (typeof result === 'string') throw new Error(result);
  expect(result.plan.kind).toBe('configuration');
  expect(result.plan.successCriteria).toEqual([
    { metric: 'temperature.exact_match_rate', operator: 'greater_than_or_equal', target: 0.8, minSampleSize: 12 },
    { metric: 'temperature.error_rate', operator: 'less_than_or_equal', target: 0.2, minSampleSize: 12 },
  ]);
  expect(db.prepare('SELECT status,kind FROM improvement_experiments WHERE id=?').get(result.experimentId))
    .toMatchObject({ status: 'queued', kind: 'configuration' });
});

test('rejects invalid model output and never stores an experiment', async () => {
  const db = makeDb(), cycle = seed(db);
  const result = await createImprovementPlan(db, fakeClient('not json'), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof result).toBe('string');
  if (typeof result !== 'string') throw new Error('Un plan invalide ne doit pas être accepté.');
  expect(result).toContain('JSON valide');
  expect(db.prepare('SELECT COUNT(*) AS n FROM improvement_experiments').get()).toMatchObject({ n: 0 });
});

test('rejects code plans from execution and marks sandbox requirement', async () => {
  const db = makeDb(), cycle = seed(db);
  const codePlan = { ...plan, kind: 'code', successCriteria: [{ metric: 'activity.error_rate', operator: 'less_than_or_equal', target: 0.1, minSampleSize: 20 }] };
  const result = await createImprovementPlan(db, fakeClient(JSON.stringify(codePlan)), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.plan.requiresSandbox).toBe(true);
  expect(db.prepare('SELECT COUNT(*) AS n FROM agent_runs').get()).toMatchObject({ n: 0 });
});

test('rejects planning when cycle is missing, inactive or objective/team are unknown', async () => {
  const db = makeDb(), cycle = seed(db);
  const missing = await createImprovementPlan(db, fakeClient(), { cycleId: 'missing', objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof missing).toBe('string');
  if (typeof missing !== 'string') throw new Error('Cycle absent accepté.');
  expect(missing).toContain('Cycle absent');
  db.prepare("UPDATE improvement_cycles SET status='completed' WHERE id=?").run(cycle.id);
  const inactive = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof inactive).toBe('string');
  if (typeof inactive !== 'string') throw new Error('Cycle inactif accepté.');
  expect(inactive).toContain('Cycle absent');
});

test('rejects model-supplied metrics outside the fixed strategy replay suite', async () => {
  const db = makeDb(), cycle = seed(db);
  const tampered = { ...plan, successCriteria: [{ metric: 'invented.metric', operator: 'less_than_or_equal', target: 999, minSampleSize: 1 }] };
  const result = await createImprovementPlan(db, fakeClient(JSON.stringify(tampered)), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof result).toBe('string');
  expect(db.prepare('SELECT COUNT(*) AS n FROM improvement_experiments').get()).toMatchObject({ n: 0 });
});

test('rejects a plan whose model cost exceeds the remaining cycle budget', async () => {
  const db = makeDb(), cycle = seed(db);
  const result = await createImprovementPlan(db, fakeClient(JSON.stringify(plan), 2), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof result).toBe('string');
  expect(db.prepare('SELECT COUNT(*) AS n FROM improvement_experiments').get()).toMatchObject({ n: 0 });
  expect(db.prepare('SELECT spent_usd FROM improvement_cycles WHERE id=?').get(cycle.id)).toMatchObject({ spent_usd: 0 });
});

test('allows planning from a diagnosed paused cycle', async () => {
  const db = makeDb(), cycle = seed(db);
  db.prepare("UPDATE improvement_cycles SET status='paused' WHERE id=?").run(cycle.id);
  const result = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  if (typeof result === 'string') throw new Error(result);
  expect(result.plan.title).toBe(plan.title);
  expect(db.prepare('SELECT status FROM improvement_experiments WHERE id=?').get(result.experimentId)).toMatchObject({ status: 'queued' });
});

test('prevents duplicate pending plans for the same objective without extra model spend', async () => {
  const db = makeDb(), cycle = seed(db);
  const first = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  if (typeof first === 'string') throw new Error(first);
  const second = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof second).toBe('string');
  if (typeof second !== 'string') throw new Error('Un second plan en attente ne doit pas être créé.');
  expect(second).toContain('déjà en attente');
  expect(db.prepare('SELECT COUNT(*) AS n FROM improvement_experiments').get()).toMatchObject({ n: 1 });
  expect(db.prepare('SELECT spent_usd FROM improvement_cycles WHERE id=?').get(cycle.id)).toMatchObject({ spent_usd: 0.01 });
});

test('scheduler pause and kill switch block objective planning before model invocation', async () => {
  const db = makeDb(), cycle = seed(db);
  updateImprovementSchedulerSettings(db, { paused: true });
  const paused = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof paused).toBe('string');
  if (typeof paused !== 'string') throw new Error('La planification ne doit pas passer lorsque l’ordonnanceur est en pause.');
  expect(paused).toContain('Ordonnanceur en pause');
  updateImprovementSchedulerSettings(db, { paused: false });
  activateImprovementKillSwitch(db);
  const killed = await createImprovementPlan(db, fakeClient(), { cycleId: cycle.id, objectiveId: 'obj-1', teamId: 'team-1' });
  expect(typeof killed).toBe('string');
  if (typeof killed !== 'string') throw new Error('La planification ne doit pas passer avec le kill switch.');
  expect(killed).toContain('Kill switch');
  expect(db.prepare('SELECT COUNT(*) AS n FROM improvement_experiments').get()).toMatchObject({ n: 0 });
});
