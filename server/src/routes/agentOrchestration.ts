import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { buildToolset } from '../tools/index.ts';
import {
  approveRun, cancelRun, createContract, executePersonaPanel, getContract, getRun, getTeam, listContracts, listRuns, listTeams,
  simulateRun, validateSchemaDefinition, validateTeamInput, saveTeam,
} from '../agentOrchestration.ts';

const duplicate = (e: unknown) => e instanceof Error && /UNIQUE/.test(e.message);

export function register(app: FastifyInstance, deps: AppDeps): void {\n  const { db } = deps;
  app.get('/api/agent-tools', async () => buildToolset('autonomous').map(({ name, description }) => ({ name, description })));
  app.get('/api/agent-teams', async () => listTeams(db));

  app.post('/api/agent-teams', async (req, reply) => {
    const team = validateTeamInput(req.body);
    if (typeof team === 'string') return reply.code(400).send({ error: team });
    for (const member of team.members) for (const contractId of [member.inputContractId, member.outputContractId]) {
      if (contractId && !getContract(db, contractId)) return reply.code(400).send({ error: `Contrat introuvable : ${contractId}` });
    }
    try { return reply.code(201).send(saveTeam(db, team)); }
    catch (e) { if (duplicate(e)) return reply.code(409).send({ error: 'Une équipe porte déjà ce nom.' }); throw e; }
  });

  app.put('/api/agent-teams/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!getTeam(db, id)) return reply.code(404).send({ error: 'Équipe introuvable.' });
    const team = validateTeamInput(req.body);
    if (typeof team === 'string') return reply.code(400).send({ error: team });
    for (const member of team.members) for (const contractId of [member.inputContractId, member.outputContractId]) {
      if (contractId && !getContract(db, contractId)) return reply.code(400).send({ error: `Contrat introuvable : ${contractId}` });
    }
    try { return saveTeam(db, { ...team, id }); }
    catch (e) { if (duplicate(e)) return reply.code(409).send({ error: 'Une équipe porte déjà ce nom.' }); throw e; }
  });

  app.delete('/api/agent-teams/:id', async (req, reply) => {
    const id = (req.params as { id: string }).id;
    const history = db.prepare('SELECT 1 FROM agent_runs WHERE team_id=? LIMIT 1').get(id);
    if (history) return reply.code(409).send({ error: 'Cette équipe possède un historique de missions ; sa suppression est bloquée pour préserver la traçabilité.' });
    const r = db.prepare('DELETE FROM agent_teams WHERE id=?').run(id);
    return r.changes ? reply.code(204).send() : reply.code(404).send({ error: 'Équipe introuvable.' });
  });

  app.get('/api/agent-contracts', async () => listContracts(db));
  app.post('/api/agent-contracts', async (req, reply) => {
    const body = (req.body ?? {}) as { name?: unknown; schema?: unknown };
    if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80) return reply.code(400).send({ error: 'name : 1 à 80 caractères.' });
    const error = validateSchemaDefinition(body.schema);
    if (error) return reply.code(400).send({ error });
    return reply.code(201).send(createContract(db, body.name.trim(), body.schema as Record<string, unknown>));
  });

  // Panel éphémère : les personas sont lancés simultanément sans créer d'équipe d'agents.
  app.post('/api/persona-brainstorm', async (req, reply) => {
    const body = (req.body ?? {}) as { task?: unknown; personaIds?: unknown };
    const result = await executePersonaPanel(deps, { task: body.task as string, personaIds: body.personaIds as number[] });
    return typeof result === 'string' ? reply.code(400).send({ error: result }) : reply.send(result);
  });

  app.post('/api/agent-runs/simulate', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const run = simulateRun(db, { teamId: String(body.teamId ?? ''), task: body.task as string,
      priority: body.priority === undefined ? 1 : Number(body.priority), rounds: body.rounds === undefined ? 1 : Number(body.rounds) });
    return typeof run === 'string' ? reply.code(400).send({ error: run }) : reply.code(201).send(run);
  });

  app.post('/api/agent-runs/:id/execute', async (req, reply) => {
    const { approvalHash } = (req.body ?? {}) as { approvalHash?: unknown };
    const result = approveRun(db, (req.params as { id: string }).id, approvalHash as string);
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(202).send(result);
  });

  app.post('/api/agent-runs/:id/cancel', async (req, reply) => {
    const result = cancelRun(db, (req.params as { id: string }).id);
    return result ? reply.send(result) : reply.code(404).send({ error: 'Exécution introuvable.' });
  });

  app.get('/api/agent-runs', async (req) => {
    const limit = Number((req.query as { limit?: string }).limit ?? 50);
    return listRuns(db, Number.isFinite(limit) ? limit : 50);
  });

  app.get('/api/agent-runs/:id', async (req, reply) => {
    const run = getRun(db, (req.params as { id: string }).id);
    if (!run) return reply.code(404).send({ error: 'Exécution introuvable.' });
    const members = db.prepare('SELECT id,member_id AS memberId,member_name AS memberName,role,conversation_id AS conversationId,output,critique,contract_valid AS contractValid,error FROM agent_run_members WHERE run_id=? ORDER BY id')
      .all(run.id);
    return { ...run, members };
  });
}
