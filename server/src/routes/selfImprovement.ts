import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { createImprovementPlan } from '../selfImprovement/planner.ts';
import { getImprovementCycle } from '../selfImprovement/repository.ts';
import { adoptImprovementCandidate, proposeImprovementCandidate, rollbackImprovementDeployment } from '../selfImprovement/candidateManager.ts';


export function register(app: FastifyInstance, deps: AppDeps): void {
  app.post('/api/self-improvement/objectives/:id/plan', async (req, reply) => {
    const body = (req.body ?? {}) as { cycleId?: unknown; teamId?: unknown };
    const objectiveId = (req.params as { id: string }).id;
    if (typeof body.cycleId !== 'string' || !body.cycleId.trim() ||
        typeof body.teamId !== 'string' || !body.teamId.trim()) {
      return reply.code(400).send({ error: 'cycleId et teamId sont obligatoires.' });
    }
    const cycle = getImprovementCycle(deps.db, body.cycleId);
    if (!cycle) return reply.code(404).send({ error: 'Cycle introuvable.' });
    const result = await createImprovementPlan(deps.db, deps.client, {
      cycleId: body.cycleId, objectiveId, teamId: body.teamId,
    }, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(201).send(result);
  });
}

  app.post('/api/self-improvement/experiments/:id/candidates', async (req, reply) => {
    const body = (req.body ?? {}) as { artifact?: unknown };
    const experimentId = (req.params as { id: string }).id;
    const result = proposeImprovementCandidate(deps.db, { experimentId, artifact: body.artifact }, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(201).send(result);
  });

  app.post('/api/self-improvement/candidates/:id/adopt', async (req, reply) => {
    const candidateId = (req.params as { id: string }).id;
    const result = adoptImprovementCandidate(deps.db, candidateId, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(200).send(result);
  });

  app.post('/api/self-improvement/deployments/:id/rollback', async (req, reply) => {
    const deploymentId = (req.params as { id: string }).id;
    const result = rollbackImprovementDeployment(deps.db, deploymentId, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(200).send(result);
  });
