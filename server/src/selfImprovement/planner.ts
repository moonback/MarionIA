import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings, getCostSince, recordUsage } from '../db.ts';
import { monthlyCapReached } from '../budget.ts';
import type { LlmClient } from '../types.ts';
import { getTeam } from '../agentOrchestration.ts';
import { appendImprovementAudit, getImprovementCycle, recordImprovementSpend } from './repository.ts';

export type ImprovementPlan = {
  title: string;
  hypothesis: string;
  kind: 'prompt' | 'configuration' | 'strategy' | 'code';
  steps: Array<{ title: string; description: string; validation: string }>;
  successCriteria: Array<{ metric: string; operator: 'less_than_or_equal' | 'greater_than_or_equal'; target: number; minSampleSize: number }>;
  risks: string[];
  requiresSandbox: boolean;
};

const parsePlan = (content: string): ImprovementPlan | string => {
  const raw = content.trim().replace(/^\x60{3}(?:json)?\s*/i, '').replace(/\s*\x60{3}$/i, '');
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return 'Le modèle n’a pas retourné un JSON valide.'; }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'Le plan doit être un objet JSON.';
  const p = value as Record<string, unknown>;
  if (typeof p.title !== 'string' || !p.title.trim() || p.title.length > 160 ||
      typeof p.hypothesis !== 'string' || !p.hypothesis.trim() || p.hypothesis.length > 1000 ||
      !['prompt','configuration','strategy','code'].includes(String(p.kind)) ||
      !Array.isArray(p.steps) || p.steps.length < 1 || p.steps.length > 6 ||
      !Array.isArray(p.successCriteria) || p.successCriteria.length < 1 || p.successCriteria.length > 5 ||
      !Array.isArray(p.risks) || p.risks.length > 8 || !p.risks.every(x => typeof x === 'string' && x.length <= 300)) {
    return 'Le plan ne respecte pas le schéma attendu.';
  }
  const steps = p.steps as unknown[];
  if (!steps.every(step => !!step && typeof step === 'object' && !Array.isArray(step) &&
    typeof (step as any).title === 'string' && (step as any).title.length > 0 && (step as any).title.length <= 120 &&
    typeof (step as any).description === 'string' && (step as any).description.length > 0 && (step as any).description.length <= 1000 &&
    typeof (step as any).validation === 'string' && (step as any).validation.length > 0 && (step as any).validation.length <= 500)) {
    return 'Une étape du plan est invalide.';
  }
  const criteria = p.successCriteria as unknown[];
  if (!criteria.every(c => !!c && typeof c === 'object' && !Array.isArray(c) &&
    typeof (c as any).metric === 'string' && (c as any).metric.length <= 120 &&
    ['less_than_or_equal','greater_than_or_equal'].includes((c as any).operator) &&
    typeof (c as any).target === 'number' && Number.isFinite((c as any).target) &&
    Number.isInteger((c as any).minSampleSize) && (c as any).minSampleSize >= 1 && (c as any).minSampleSize <= 10000)) {
    return 'Un critère de réussite est invalide.';
  }
  const kind = p.kind as ImprovementPlan['kind'];
  return {
    title: p.title.trim(), hypothesis: p.hypothesis.trim(), kind,
    steps: steps as ImprovementPlan['steps'], successCriteria: criteria as ImprovementPlan['successCriteria'],
    risks: p.risks as string[], requiresSandbox: kind === 'code',
  };
};

/**
 * Uses the existing team's roles as a planning panel. No tools are exposed and no agent run,
 * workspace write, deployment or external side effect is started in this phase.
 */
export async function createImprovementPlan(
  db: DatabaseSync,
  client: LlmClient,
  input: { cycleId: string; objectiveId: string; teamId: string },
  now = new Date(),
): Promise<{ experimentId: string; plan: ImprovementPlan; teamId: string } | string> {
  const cycle = getImprovementCycle(db, input.cycleId);
  if (!cycle || !['queued','running'].includes(cycle.status)) return 'Cycle absent ou inactif.';
  const objective = db.prepare("SELECT id,title,description,success_criteria_json,status FROM improvement_objectives WHERE id=? AND cycle_id=?")
    .get(input.objectiveId, input.cycleId) as any;
  if (!objective || !['proposed','accepted'].includes(objective.status)) return 'Objectif introuvable ou non planifiable.';
  const team = getTeam(db, input.teamId);
  if (!team) return 'Équipe d’agents introuvable.';
  if (cycle.budgetUsd - cycle.spentUsd <= 0) return 'Budget du cycle épuisé.';

  const settings = getSettings(db);
  const midnight = new Date(now); midnight.setHours(0,0,0,0);
  if (getCostSince(db, midnight.toISOString()) >= settings.dailyCostCap) return 'Plafond journalier atteint : planification suspendue.';
  const model = settings.defaultModel;
  const monthlyLimit = monthlyCapReached(db, now, model);
  if (monthlyLimit) return monthlyLimit;

  const criteria = (() => { try { return JSON.parse(objective.success_criteria_json); } catch { return []; } })();
  const response = await client.complete({ model, temperature: 0.2, messages: [
    { role: 'system', content: [
      'Tu es le planificateur du laboratoire d’auto-amélioration de MarionIA.',
      'Produis uniquement un objet JSON valide conforme au schéma demandé.',
      'Tu ne dois jamais demander ni proposer une action réelle, un appel d’outil, une commande shell, un accès réseau, une écriture de fichier ou un déploiement.',
      'Le plan décrit uniquement une expérience future et ses validations. Les étapes doivent être testables et réversibles.',
      'N’invente aucune mesure. Chaque critère doit reprendre un indicateur fourni ou proposer un indicateur directement mesurable.',
      'Si kind vaut code, décris les changements attendus sans inclure de code exécutable ; requiresSandbox sera imposé par le serveur.',
      'Schéma : {"title":string,"hypothesis":string,"kind":"prompt"|"configuration"|"strategy"|"code","steps":[{"title":string,"description":string,"validation":string}],"successCriteria":[{"metric":string,"operator":"less_than_or_equal"|"greater_than_or_equal","target":number,"minSampleSize":integer}],"risks":string[]}.',
      'Entre 1 et 6 étapes, 1 à 5 critères, au maximum 8 risques.',
    ].join('\n') },
    { role: 'user', content: JSON.stringify({
      objective: { title: objective.title, description: objective.description, successCriteria: criteria },
      cycleHypothesis: cycle.hypothesis,
      availableBudgetUsd: Math.max(0, cycle.budgetUsd - cycle.spentUsd),
      existingTeam: { name: team.name, description: team.description,
        members: team.members.map(({ name, role, instructions }) => ({ name, role, instructions })) },
      constraints: ['aucun outil', 'aucune action externe', 'aucune modification de code ou de configuration dans cette phase',
        'proposer un plan expérimental réversible', 'respecter les critères et les budgets'],
    }) },
  ] });
  recordUsage(db, { conversationId: null, model, ...response.usage });
  if (!recordImprovementSpend(db, input.cycleId, response.usage.cost, now)) {
    appendImprovementAudit(db, input.cycleId, 'plan.rejected_budget', { model, costUsd: response.usage.cost }, now);
    return 'Le coût de la planification dépasse le budget restant du cycle ; aucun plan n’a été enregistré.';
  }
  const plan = parsePlan(response.content);
  if (typeof plan === 'string') {
    appendImprovementAudit(db, input.cycleId, 'plan.invalid', { reason: plan, model, costUsd: response.usage.cost }, now);
    return plan;
  }
  const experimentId = randomUUID(), at = now.toISOString();
  db.exec('BEGIN');
  try {
    db.prepare(`INSERT INTO improvement_experiments
      (id,cycle_id,objective_id,kind,status,input_json,result_json,cost_usd,created_at,updated_at)
      VALUES (?,?,?,?,'queued',?,NULL,?,?,?)`).run(
        experimentId, input.cycleId, input.objectiveId, plan.kind,
        JSON.stringify({ plan, teamId: team.id, teamName: team.name, plannerModel: model, executionAllowed: false }),
        response.usage.cost, at, at,
      );
    appendImprovementAudit(db, input.cycleId, 'plan.created', {
      experimentId, objectiveId: input.objectiveId, teamId: team.id, kind: plan.kind,
      steps: plan.steps.length, successCriteria: plan.successCriteria.length, requiresSandbox: plan.requiresSandbox,
    }, now);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return { experimentId, plan, teamId: team.id };
}
