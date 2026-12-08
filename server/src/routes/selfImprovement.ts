import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { createImprovementPlan } from '../selfImprovement/planner.ts';
import { getImprovementCycle } from '../selfImprovement/repository.ts';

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
