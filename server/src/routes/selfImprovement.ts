import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { createImprovementPlan } from '../selfImprovement/planner.ts';
import { runImprovementBenchmark } from '../selfImprovement/benchmark.ts';
import { evaluateImprovementExperiment } from '../selfImprovement/evaluator.ts';
import { listTeams } from '../agentOrchestration.ts';
import { createImprovementCycle, getImprovementCycle, listImprovementCycles, listImprovementAudit } from '../selfImprovement/repository.ts';
import { activateImprovementKillSwitch, getImprovementSchedulerStatus, resetImprovementKillSwitch, updateImprovementSchedulerSettings } from '../selfImprovement/scheduler.ts';
import { tickSelfImprovementQueue } from '../selfImprovement/engine.ts';
import { adoptImprovementCandidate, proposeImprovementCandidate, rollbackImprovementDeployment } from '../selfImprovement/candidateManager.ts';

export function register(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/self-improvement/overview', async () => {
    const cycles = listImprovementCycles(deps.db, 50);
    const experiments = deps.db.prepare(`SELECT id,cycle_id,objective_id,kind,status,cost_usd,created_at,updated_at
      FROM improvement_experiments ORDER BY created_at DESC LIMIT 100`).all();
    const benchmarks = deps.db.prepare(`SELECT id,experiment_id,suite_id,dataset_sha256,provider_id,model_id,baseline_sha256,completed_at
      FROM improvement_benchmark_runs ORDER BY completed_at DESC LIMIT 100`).all();
    const evaluations = deps.db.prepare(`SELECT id,experiment_id,passed,reason,created_at
      FROM improvement_evaluations ORDER BY created_at DESC LIMIT 100`).all();
    const objectives = deps.db.prepare(`SELECT id,cycle_id,title,description,success_criteria_json,status,created_at,updated_at FROM improvement_objectives ORDER BY created_at DESC LIMIT 100`).all();
    const candidates = deps.db.prepare(`SELECT c.id,c.experiment_id,c.version,c.status,c.created_at,c.updated_at,e.kind
      FROM improvement_candidates c JOIN improvement_experiments e ON e.id=c.experiment_id
      ORDER BY c.created_at DESC LIMIT 100`).all();
    const deployments = deps.db.prepare(`SELECT d.id,d.candidate_id,d.status,d.deployed_at,d.rolled_back_at,c.version,e.kind
      FROM improvement_deployments d JOIN improvement_candidates c ON c.id=d.candidate_id
      JOIN improvement_experiments e ON e.id=c.experiment_id
      ORDER BY d.deployed_at DESC LIMIT 100`).all();
    const metrics = deps.db.prepare(`SELECT name,AVG(value) AS value,unit,COUNT(*) AS samples,MAX(recorded_at) AS recordedAt
      FROM improvement_metrics GROUP BY name,unit ORDER BY name LIMIT 100`).all();
    return {
      scheduler: getImprovementSchedulerStatus(deps.db, deps.now?.() ?? new Date()),
      teams: listTeams(deps.db).map(team => ({ id: team.id, name: team.name, memberCount: team.members.length })),
      cycles, objectives, experiments, benchmarks, evaluations, candidates, deployments, metrics,
      audit: listImprovementAudit(deps.db, null, 100),
    };
  });

  app.post('/api/self-improvement/cycles', async (req, reply) => {
    const body = (req.body ?? {}) as { hypothesis?: unknown; budgetUsd?: unknown };
    if (typeof body.hypothesis !== 'string' || typeof body.budgetUsd !== 'number') {
      return reply.code(400).send({ error: 'hypothesis et budgetUsd sont obligatoires.' });
    }
    const result = createImprovementCycle(deps.db, { hypothesis: body.hypothesis, budgetUsd: body.budgetUsd }, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(201).send(result);
  });

  app.get('/api/self-improvement/scheduler', async () => getImprovementSchedulerStatus(deps.db, deps.now?.() ?? new Date()));

  app.patch('/api/self-improvement/scheduler', async (req, reply) => {
    const body = (req.body ?? {}) as { paused?: unknown; dailyBudgetUsd?: unknown; monthlyBudgetUsd?: unknown };
    if (Object.keys(body).some(key => !['paused','dailyBudgetUsd','monthlyBudgetUsd'].includes(key))) {
      return reply.code(400).send({ error: 'Champ de réglage inconnu.' });
    }
    const result = updateImprovementSchedulerSettings(deps.db, body, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(400).send({ error: result }) : reply.code(200).send(result);
  });

  app.post('/api/self-improvement/kill-switch', async () => activateImprovementKillSwitch(deps.db, deps.now?.() ?? new Date()));

  app.post('/api/self-improvement/kill-switch/reset', async () => resetImprovementKillSwitch(deps.db, deps.now?.() ?? new Date()));

  app.post('/api/self-improvement/scheduler/tick', async (req, reply) => {
    const result = tickSelfImprovementQueue(deps.db, deps.now?.() ?? new Date());
    return result.status === 'blocked' ? reply.code(409).send({ error: result.reason }) : reply.code(200).send(result);
  });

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

  app.post('/api/self-improvement/experiments/:id/benchmark', async (req, reply) => {
    const experimentId = (req.params as { id: string }).id;
    const result = await runImprovementBenchmark(
      deps.db, experimentId, deps.improvementBenchmarkProvider, deps.now?.() ?? new Date(),
    );
    return typeof result === 'string' ? reply.code(result.includes('installé') ? 503 : 409).send({ error: result }) : reply.code(201).send(result);
  });

  app.post('/api/self-improvement/experiments/:id/evaluate', async (req, reply) => {
    const experimentId = (req.params as { id: string }).id;
    const result = evaluateImprovementExperiment(deps.db, { experimentId }, deps.now?.() ?? new Date());
    return typeof result === 'string' ? reply.code(409).send({ error: result }) : reply.code(200).send(result);
  });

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
}
