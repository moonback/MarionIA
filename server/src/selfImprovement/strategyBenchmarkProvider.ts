import { createHash } from 'node:crypto';
import type { ImprovementBenchmarkProvider } from './benchmark.ts';
import type { EvaluationSnapshot } from './evaluator.ts';
import {
  buildOrchestrationPlan, DEFAULT_ORCHESTRATION_POLICY, validateAgainstSchema,
  type AgentTeam, type OrchestrationPolicy,
} from '../agentOrchestration.ts';

const SUITE_ID = 'marion-orchestration-policy-replay-v2';
export const STRATEGY_BENCHMARK_CRITERIA = [
  { metric: 'orchestration.task_success_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 18 },
  { metric: 'orchestration.resource_capacity_units', operator: 'less_than_or_equal', target: 104, minSampleSize: 18 },
  { metric: 'orchestration.scenario_contract_validation_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 18 },
  { metric: 'orchestration.order_stability_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 3 },
] as const;


const CASES = [
  { id: 'support-01', domain: 'support', task: 'Qualifier un incident client et préparer une réponse vérifiable.', priority: 2, requiredRoles: ['triage', 'support-specialist'], requiredRounds: 1, requiredSteps: 3 },
  { id: 'support-02', domain: 'support', task: 'Résoudre une régression signalée et vérifier la résolution.', priority: 2, requiredRoles: ['triage', 'support-specialist'], requiredRounds: 2, requiredSteps: 4 },
  { id: 'support-03', domain: 'support', task: 'Traiter un incident client multi-système avec analyse contradictoire.', priority: 3, requiredRoles: ['triage', 'support-specialist', 'technical-reviewer'], requiredRounds: 3, requiredSteps: 5 },
  { id: 'code-review-01', domain: 'code-review', task: 'Examiner un changement ciblé et relever les régressions évidentes.', priority: 1, requiredRoles: ['implementer', 'reviewer'], requiredRounds: 1, requiredSteps: 3 },
  { id: 'code-review-02', domain: 'code-review', task: 'Auditer une modification sensible avec revue de sécurité.', priority: 2, requiredRoles: ['implementer', 'reviewer', 'security-reviewer'], requiredRounds: 2, requiredSteps: 5 },
  { id: 'code-review-03', domain: 'code-review', task: 'Arbitrer des avis divergents sur une refonte et ses risques.', priority: 2, requiredRoles: ['implementer', 'reviewer', 'security-reviewer'], requiredRounds: 3, requiredSteps: 6 },
  { id: 'research-01', domain: 'research', task: 'Comparer deux options à partir d’éléments fournis.', priority: 1, requiredRoles: ['researcher', 'fact-checker'], requiredRounds: 1, requiredSteps: 3 },
  { id: 'research-02', domain: 'research', task: 'Établir une synthèse multi-sources en séparant faits et hypothèses.', priority: 1, requiredRoles: ['researcher', 'fact-checker', 'synthesizer'], requiredRounds: 2, requiredSteps: 5 },
  { id: 'research-03', domain: 'research', task: 'Résoudre des contradictions documentaires et expliciter l’incertitude.', priority: 2, requiredRoles: ['researcher', 'fact-checker', 'synthesizer'], requiredRounds: 3, requiredSteps: 6 },
  { id: 'planning-01', domain: 'planning', task: 'Décomposer une demande en étapes ordonnées et testables.', priority: 1, requiredRoles: ['planner', 'executor'], requiredRounds: 1, requiredSteps: 2 },
  { id: 'planning-02', domain: 'planning', task: 'Construire un plan avec dépendances, risques et critères d’acceptation.', priority: 2, requiredRoles: ['planner', 'executor', 'risk-analyst'], requiredRounds: 2, requiredSteps: 4 },
  { id: 'planning-03', domain: 'planning', task: 'Réviser un plan complexe après critique croisée des risques.', priority: 2, requiredRoles: ['planner', 'executor', 'risk-analyst'], requiredRounds: 3, requiredSteps: 5 },
  { id: 'data-01', domain: 'data', task: 'Analyser un jeu de données et produire des constats contrôlables.', priority: 1, requiredRoles: ['analyst', 'validator'], requiredRounds: 1, requiredSteps: 3 },
  { id: 'data-02', domain: 'data', task: 'Vérifier des calculs et expliquer les limites d’une analyse.', priority: 1, requiredRoles: ['analyst', 'validator', 'explainer'], requiredRounds: 2, requiredSteps: 4 },
  { id: 'data-03', domain: 'data', task: 'Confronter plusieurs interprétations avant de conclure.', priority: 2, requiredRoles: ['analyst', 'validator', 'explainer'], requiredRounds: 3, requiredSteps: 5 },
  { id: 'documentation-01', domain: 'documentation', task: 'Rédiger une documentation courte à partir d’une spécification.', priority: 0, requiredRoles: ['writer', 'technical-reviewer'], requiredRounds: 1, requiredSteps: 2 },
  { id: 'documentation-02', domain: 'documentation', task: 'Produire une procédure technique et la faire vérifier.', priority: 1, requiredRoles: ['writer', 'technical-reviewer', 'fact-checker'], requiredRounds: 2, requiredSteps: 4 },
  { id: 'documentation-03', domain: 'documentation', task: 'Résoudre des divergences de documentation avant publication.', priority: 1, requiredRoles: ['writer', 'technical-reviewer', 'fact-checker'], requiredRounds: 3, requiredSteps: 5 },
] as const;
const DATASET_SHA256 = createHash('sha256').update(JSON.stringify(CASES), 'utf8').digest('hex');
const BASELINE_SHA256 = createHash('sha256').update(JSON.stringify(DEFAULT_ORCHESTRATION_POLICY), 'utf8').digest('hex');

type Policy = OrchestrationPolicy;

function parsePolicy(value: unknown): Policy | string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'La stratégie doit être un objet JSON.';
  const policy = value as Record<string, unknown>;
  const keys = Object.keys(policy).sort();
  if (keys.join(',') !== 'maxArbitrationRounds,maxMembers,maxStepsPerAgent' ||
      !Number.isInteger(policy.maxMembers) || (policy.maxMembers as number) < 1 || (policy.maxMembers as number) > 8 ||
      !Number.isInteger(policy.maxArbitrationRounds) || (policy.maxArbitrationRounds as number) < 1 || (policy.maxArbitrationRounds as number) > 3 ||
      !Number.isInteger(policy.maxStepsPerAgent) || (policy.maxStepsPerAgent as number) < 1 || (policy.maxStepsPerAgent as number) > 12) {
    return 'La stratégie doit définir uniquement maxMembers (1–8), maxArbitrationRounds (1–3) et maxStepsPerAgent (1–12).';
  }
  return {
    maxMembers: policy.maxMembers as number,
    maxArbitrationRounds: policy.maxArbitrationRounds as number,
    maxStepsPerAgent: policy.maxStepsPerAgent as number,
  };
}

const PLAN_SCHEMA = {
  type: 'object',
  required: ['version', 'teamId', 'task', 'priority', 'rounds', 'maxMembers', 'maxStepsPerAgent', 'steps', 'teamSnapshot'],
  properties: {
    version: { type: 'integer' }, teamId: { type: 'string' }, task: { type: 'string' },
    priority: { type: 'integer' }, rounds: { type: 'integer' }, maxMembers: { type: 'integer' },
    maxStepsPerAgent: { type: 'integer' },
    steps: { type: 'array', minItems: 1, maxItems: 8, items: {
      type: 'object', required: ['order', 'memberId', 'agent', 'role', 'model', 'tools'],
      properties: { order: { type: 'integer' }, memberId: { type: 'string' }, agent: { type: 'string' },
        role: { type: 'string' }, model: { type: 'string' }, tools: { type: 'array' } },
    } },
    teamSnapshot: { type: 'object' },
  },
};

function makeScenarioTeam(scenario: typeof CASES[number]): AgentTeam {
  const fillerRoles = ['generalist', 'quality-reviewer', 'coordinator', 'observer', 'backup', 'domain-specialist'];
  const roles = [...scenario.requiredRoles, ...fillerRoles.slice(0, 8 - scenario.requiredRoles.length)];
  return {
    id: `replay-${scenario.id}`, name: `Replay ${scenario.id}`,
    description: `Équipe synthétique du domaine ${scenario.domain} ; aucune exécution.`,
    allowedTools: [], createdAt: '2000-01-01T00:00:00.000Z', updatedAt: '2000-01-01T00:00:00.000Z',
    members: roles.map((role, index) => ({
      id: `replay-${scenario.id}-member-${index + 1}`, name: `Agent ${index + 1}`, role,
      instructions: 'Fixture de benchmark ; aucune exécution.', model: null, tools: [],
      inputContractId: null, outputContractId: null,
    })),
  };
}

function measureOnce(policy: Policy, scenarios: readonly (typeof CASES)[number][]): EvaluationSnapshot {
  let successful = 0;
  let resourceCost = 0;
  let validatedScenarios = 0;
  for (const scenario of scenarios) {
    const scenarioValid = typeof scenario.id === 'string' && scenario.id.length > 0 &&
      typeof scenario.domain === 'string' && scenario.domain.length > 0 &&
      typeof scenario.task === 'string' && scenario.task.length > 0 && scenario.task.length <= 500 &&
      Number.isInteger(scenario.priority) && scenario.priority >= 0 && scenario.priority <= 3 &&
      Array.isArray(scenario.requiredRoles) && scenario.requiredRoles.length >= 2 && scenario.requiredRoles.length <= 3 &&
      Number.isInteger(scenario.requiredRounds) && scenario.requiredRounds >= 1 && scenario.requiredRounds <= 3 &&
      Number.isInteger(scenario.requiredSteps) && scenario.requiredSteps >= 1 && scenario.requiredSteps <= 12;
    if (!scenarioValid) throw new Error('Fixed strategy scenario violates its host contract.');
    const plan = buildOrchestrationPlan({
      team: makeScenarioTeam(scenario),
      task: scenario.task,
      priority: scenario.priority,
      rounds: scenario.requiredRounds,
      defaultModel: 'deterministic-no-model-v1',
      policy,
    });
    const contractErrors = validateAgainstSchema(plan, PLAN_SCHEMA);
    if (contractErrors.length === 0) validatedScenarios++;
    const success = contractErrors.length === 0 &&
      scenario.requiredRoles.every(role => plan.teamSnapshot.members.some(member => member.role === role)) &&
      plan.rounds >= scenario.requiredRounds &&
      plan.maxStepsPerAgent >= scenario.requiredSteps;
    if (success) successful++;
    // Capacity units come from the actual plan shape; they remain a deterministic proxy,
    // not observed production usage, latency, or monetary cost.
    resourceCost += plan.maxMembers * plan.maxStepsPerAgent +
      Math.max(0, plan.rounds - 1) * plan.maxMembers;
  }
  return {
    'orchestration.task_success_rate': {
      value: successful / scenarios.length, sampleSize: scenarios.length, unit: 'ratio',
    },
    'orchestration.resource_capacity_units': {
      value: resourceCost / scenarios.length, sampleSize: scenarios.length, unit: 'capacity_units_per_scenario',
    },
    'orchestration.scenario_contract_validation_rate': {
      value: validatedScenarios / scenarios.length, sampleSize: scenarios.length, unit: 'ratio',
    },
  };
}

function measure(policy: Policy): EvaluationSnapshot {
  const canonical = measureOnce(policy, CASES);
  // Three deterministic permutations test sensitivity to scenario ordering only.
  // They are not independent stochastic samples and must not be interpreted as confidence intervals.
  const permutations = [
    [...CASES.slice(6), ...CASES.slice(0, 6)],
    [...CASES.slice(12), ...CASES.slice(0, 12)],
    [...CASES].reverse(),
  ];
  const stable = permutations.filter(order => {
    const replay = measureOnce(policy, order);
    return Object.keys(canonical).every(metric => replay[metric]?.value === canonical[metric]?.value);
  }).length;
  return {
    ...canonical,
    'orchestration.order_stability_rate': {
      value: stable / permutations.length,
      sampleSize: permutations.length,
      unit: 'ratio',
    },
  };
}

/**
 * Deterministic replay through the production orchestration plan builder.
 * It validates the exact plan contract but does not execute agents, call models, invoke tools,
 * or alter the live orchestrator.
 */
export function createStrategyBenchmarkProvider(): ImprovementBenchmarkProvider {
  return {
    id: 'marion-host-strategy-replay-v1',
    async run(input) {
      if (input.kind !== 'strategy' || !input.candidateArtifact ||
          typeof input.candidateArtifact !== 'object' || Array.isArray(input.candidateArtifact)) {
        throw new Error('Strategy replay requires a strategy candidate.');
      }
      const artifact = input.candidateArtifact as { kind?: unknown; payload?: unknown };
      if (artifact.kind !== 'strategy' || !artifact.payload || typeof artifact.payload !== 'object' ||
          Array.isArray(artifact.payload)) {
        throw new Error('Strategy candidate payload is invalid.');
      }
      const candidatePayload = artifact.payload as Record<string, unknown>;
      if (Object.keys(candidatePayload).length !== 1 || !Object.hasOwn(candidatePayload, 'policy')) {
        throw new Error('Strategy payload must contain only the bounded policy object.');
      }
      const candidatePolicy = parsePolicy(candidatePayload.policy);
      if (typeof candidatePolicy === 'string') throw new Error(candidatePolicy);
      const baselinePolicy = parsePolicy(DEFAULT_ORCHESTRATION_POLICY);
      if (typeof baselinePolicy === 'string') throw new Error('Host baseline strategy is invalid.');
      return {
        suiteId: SUITE_ID,
        datasetSha256: DATASET_SHA256,
        modelId: 'deterministic-no-model-v1',
        baselineSha256: BASELINE_SHA256,
        baseline: measure(baselinePolicy),
        candidate: measure(candidatePolicy),
      };
    },
  };
}
