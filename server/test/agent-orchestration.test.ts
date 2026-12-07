import { expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import {
  approveRun, createContract, getRun, saveTeam, simulateRun, startAgentQueue,
  validateAgainstSchema, validateSchemaDefinition, validateTeamInput,
} from '../src/agentOrchestration.ts';
import type { LlmClient } from '../src/types.ts';

const member = { id: 'planner', name: 'Planificateur', role: 'Planification', instructions: 'Décompose la mission en étapes.', model: null,
  tools: [], inputContractId: null, outputContractId: null };

function team(db: ReturnType<typeof openDb>) {
  return saveTeam(db, { id: '', name: 'Équipe test', description: 'Équipe de test', allowedTools: [], members: [member] });
}

test('AI team proposals are normalized and constrained to valid team definitions', () => {
  const proposal = validateTeamInput({
    name: 'Équipe produit', description: 'Conçoit et livre une application.',
    allowedTools: [],
    members: [
      { name: 'Coordinateur', role: 'Pilotage', instructions: 'Répartit le travail et consolide les livrables.', tools: [], model: null, inputContractId: null, outputContractId: null },
      { name: 'Développeur', role: 'Développement', instructions: 'Conçoit et implémente les composants demandés.', tools: [], model: null, inputContractId: null, outputContractId: null },
    ],
  });
  expect(typeof proposal).not.toBe('string');
  if (typeof proposal === 'string') throw new Error(proposal);
  expect(proposal.members).toHaveLength(2);
  expect(proposal.members.every((member) => Boolean(member.id))).toBe(true);
  expect(proposal.allowedTools).toEqual([]);
});

test('AI team proposals cannot contain fewer than two agents or unknown tools', () => {
  const base = { name: 'Équipe invalide', description: '', allowedTools: [], members: [
    { name: 'Agent', role: 'Rôle', instructions: 'Consignes', tools: [], model: null },
  ] };
  expect(validateTeamInput(base)).toContain('members');
  expect(validateTeamInput({ ...base, members: [
    ...base.members,
    { name: 'Second', role: 'Rôle', instructions: 'Consignes', tools: ['outil-inexistant'], model: null },
  ], allowedTools: ['outil-inexistant'] })).toContain('allowedTools');
});

test('JSON contracts validate schema definitions and values', () => {
  const schema = { type: 'object', properties: { task: { type: 'string', minLength: 1 }, count: { type: 'integer', minimum: 1 } },
    required: ['task'], additionalProperties: false };
  expect(validateSchemaDefinition(schema)).toBeNull();
  expect(validateSchemaDefinition({ type: 'function' })).toContain('Type');
  expect(validateAgainstSchema({ task: 'mission', count: 2 }, schema)).toEqual([]);
  expect(validateAgainstSchema({ count: 0, extra: true }, schema)).toHaveLength(3);
});

test('simulation requires an explicit matching approval before queueing', () => {
  const db = openDb(':memory:');
  const t = team(db);
  const run = simulateRun(db, { teamId: t.id, task: 'Analyser le projet', priority: 2, rounds: 2 });
  expect(typeof run).not.toBe('string');
  if (typeof run === 'string') throw new Error(run);
  expect(run.status).toBe('simulated');
  expect(approveRun(db, run.id, 'bad-hash')).toContain('plan a changé');
  expect(getRun(db, run.id)?.status).toBe('simulated');
  const queued = approveRun(db, run.id, run.approvalHash);
  expect(typeof queued).not.toBe('string');
  expect(getRun(db, run.id)?.status).toBe('queued');
});

test('input contracts are checked before a simulation is created', () => {
  const db = openDb(':memory:');
  const contract = createContract(db, 'Mission', { type: 'object', properties: { task: { type: 'string', minLength: 5 } }, required: ['task'] });
  const t = saveTeam(db, { id: '', name: 'Équipe avec contrat', description: '', allowedTools: [],
    members: [{ ...member, inputContractId: contract.id }] });
  expect(simulateRun(db, { teamId: t.id, task: 'abc', priority: 1, rounds: 1 })).toContain('Contrat d’entrée');
  expect(simulateRun(db, { teamId: t.id, task: 'mission complète', priority: 1, rounds: 1 })).not.toBeTypeOf('string');
});

test('confirmed queue work is executed and persisted', async () => {
  const db = openDb(':memory:');
  const t = team(db);
  const simulated = simulateRun(db, { teamId: t.id, task: 'Préparer un plan', priority: 1, rounds: 1 });
  if (typeof simulated === 'string') throw new Error(simulated);
  approveRun(db, simulated.id, simulated.approvalHash);
  const client: LlmClient = {
    async streamTurn() { return { content: 'Plan en trois étapes.', toolCalls: [], finishReason: 'stop', usage: { promptTokens: 2, completionTokens: 3, cost: 0 } }; },
    async complete() { return { content: 'Synthèse validée.', annotations: [], usage: { promptTokens: 2, completionTokens: 3, cost: 0 } }; },
    async listModels() { return []; },
  };
  const stop = startAgentQueue({ db, client, bus: new EventBus(), workspaceDir: '/tmp' });
  try {
    for (let i = 0; i < 100 && getRun(db, simulated.id)?.status !== 'completed'; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getRun(db, simulated.id)).toMatchObject({ status: 'completed', result: { synthesis: 'Synthèse validée.' } });
    const memberRows = db.prepare('SELECT output FROM agent_run_members WHERE run_id=?').all(simulated.id) as { output: string }[];
    expect(memberRows).toEqual([{ output: 'Plan en trois étapes.' }]);
  } finally { stop(); db.close(); }
});
