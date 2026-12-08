import { afterEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { approveObjective, createObjective, getObjective, listObjectives, planObjective, resumeObjective } from '../src/autonomousObjectives.ts';
import { fakeClient } from './fakes.ts';

const dbs: ReturnType<typeof openDb>[] = [];
const makeDb=()=>{const db=openDb(':memory:');dbs.push(db);return db;};
afterEach(()=>{for(const db of dbs.splice(0))db.close();});

test('creates and lists a persistent objective with a per-mission budget',()=>{
  const db=makeDb();
  const created=createObjective(db,{title:'Préparer la livraison',goal:'Analyser le dépôt et préparer un rapport.',budget:2});
  expect(typeof created).not.toBe('string');
  if(typeof created==='string')return;
  expect(created).toMatchObject({title:'Préparer la livraison',status:'draft',budget:2,steps:[]});
  expect(listObjectives(db)).toHaveLength(1);
  expect(getObjective(db,created.id)?.goal).toContain('préparer un rapport');
});

test('plans, requires explicit approval, then resumes from persisted checkpoints',async()=>{
  const db=makeDb();
  const created=createObjective(db,{title:'Audit',goal:'Faire un audit technique.',budget:1});
  if(typeof created==='string')throw new Error(created);
  const plan=JSON.stringify({steps:[
    {title:'Lire le code',instructions:'Lire les modules.',successCriteria:'Les modules clés sont recensés.'},
    {title:'Rédiger la synthèse',instructions:'Rédiger les constats.',successCriteria:'La synthèse contient les risques.'}
  ]});
  const client=fakeClient([],{complete:plan});
  const deps={db,client,bus:new EventBus(),workspaceDir:'.',now:()=>new Date('2026-12-08T10:00:00Z')};
  const planned=await planObjective(deps,created.id);
  expect(typeof planned).not.toBe('string');
  if(typeof planned==='string')return;
  expect(planned.status).toBe('planned');
  expect(planned.steps).toHaveLength(2);
  const queued=approveObjective(db,created.id);
  expect(typeof queued).not.toBe('string');
  db.prepare("UPDATE autonomous_objectives SET status='paused' WHERE id=?").run(created.id);
  db.prepare("UPDATE autonomous_objective_steps SET status='completed',result='preuve' WHERE objective_id=? AND position=1").run(created.id);
  db.prepare("UPDATE autonomous_objective_steps SET status='failed',attempts=2,error='interruption' WHERE objective_id=? AND position=2").run(created.id);
  const resumed=resumeObjective(db,created.id);
  expect(typeof resumed).not.toBe('string');
  if(typeof resumed==='string')return;
  expect(resumed.status).toBe('queued');
  expect(resumed.steps?.[0].status).toBe('completed');
  expect(resumed.steps?.[1]).toMatchObject({status:'pending',attempts:0,error:null});
});

test('rejects invalid objective budgets and malformed plans',async()=>{
  const db=makeDb();
  expect(createObjective(db,{title:'x',goal:'y',budget:0})).toContain('budget');
  const created=createObjective(db,{title:'x',goal:'y'});
  if(typeof created==='string')throw new Error(created);
  const client=fakeClient([],{complete:'not-json'});
  const result=await planObjective({db,client,bus:new EventBus(),workspaceDir:'.',now:()=>new Date()},created.id);
  expect(result).toContain('JSON invalide');
});
