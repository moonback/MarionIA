import { createHash } from 'node:crypto';
import type { ImprovementBenchmarkProvider } from './benchmark.ts';
import type { EvaluationSnapshot } from './evaluator.ts';

const SUITE_ID = 'marion-orchestration-policy-replay-v1';
export const STRATEGY_BENCHMARK_CRITERIA = [
  { metric: 'orchestration.task_success_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 12 },
  { metric: 'orchestration.resource_capacity_units', operator: 'less_than_or_equal', target: 104, minSampleSize: 12 },
  { metric: 'orchestration.scenario_contract_validation_rate', operator: 'greater_than_or_equal', target: 1, minSampleSize: 12 },
] as const;

const DEFAULT_POLICY = Object.freeze({
  maxMembers: 8,
  maxArbitrationRounds: 3,
  maxStepsPerAgent: 12,
});
const CASES = [
  { id: 'simple-01', requiredMembers: 1, requiredRounds: 1, requiredSteps: 2 },
  { id: 'simple-02', requiredMembers: 2, requiredRounds: 1, requiredSteps: 3 },
  { id: 'simple-03', requiredMembers: 1, requiredRounds: 1, requiredSteps: 2 },
  { id: 'simple-04', requiredMembers: 2, requiredRounds: 1, requiredSteps: 3 },
  { id: 'standard-01', requiredMembers: 2, requiredRounds: 2, requiredSteps: 4 },
  { id: 'standard-02', requiredMembers: 3, requiredRounds: 2, requiredSteps: 4 },
  { id: 'standard-03', requiredMembers: 2, requiredRounds: 2, requiredSteps: 5 },
  { id: 'standard-04', requiredMembers: 3, requiredRounds: 2, requiredSteps: 4 },
  { id: 'complex-01', requiredMembers: 3, requiredRounds: 3, requiredSteps: 5 },
  { id: 'complex-02', requiredMembers: 4, requiredRounds: 3, requiredSteps: 6 },
  { id: 'complex-03', requiredMembers: 3, requiredRounds: 3, requiredSteps: 6 },
  { id: 'complex-04', requiredMembers: 4, requiredRounds: 3, requiredSteps: 5 },
] as const;
const DATASET_SHA256 = createHash('sha256').update(JSON.stringify(CASES), 'utf8').digest('hex');
const BASELINE_SHA256 = createHash('sha256').update(JSON.stringify(DEFAULT_POLICY), 'utf8').digest('hex');

type Policy = {
  maxMembers: number;
  maxArbitrationRounds: number;
  maxStepsPerAgent: number;
};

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

function measure(policy: Policy): EvaluationSnapshot {
  let successful = 0;
  let resourceCost = 0;
  let validatedScenarios = 0;
  for (const scenario of CASES) {
    const scenarioValid = typeof scenario.id === 'string' && scenario.id.length > 0 &&
      Number.isInteger(scenario.requiredMembers) && scenario.requiredMembers >= 1 && scenario.requiredMembers <= 8 &&
      Number.isInteger(scenario.requiredRounds) && scenario.requiredRounds >= 1 && scenario.requiredRounds <= 3 &&
      Number.isInteger(scenario.requiredSteps) && scenario.requiredSteps >= 1 && scenario.requiredSteps <= 12;
    if (!scenarioValid) throw new Error('Fixed strategy scenario violates its host contract.');
    validatedScenarios++;
    const selectedMembers = Math.min(8, policy.maxMembers);
    const rounds = scenario.requiredRounds === 1 ? 1 : Math.min(policy.maxArbitrationRounds, scenario.requiredRounds);
    const success = selectedMembers >= scenario.requiredMembers &&
      rounds >= scenario.requiredRounds &&
      policy.maxStepsPerAgent >= scenario.requiredSteps;
    if (success) successful++;
    // Capacity units are a deterministic proxy, not observed production usage or monetary cost.
    resourceCost += selectedMembers * policy.maxStepsPerAgent +
      Math.max(0, rounds - 1) * selectedMembers;
  }
  return {
    'orchestration.task_success_rate': {
      value: successful / CASES.length, sampleSize: CASES.length, unit: 'ratio',
    },
    'orchestration.resource_capacity_units': {
      value: resourceCost / CASES.length, sampleSize: CASES.length, unit: 'capacity_units_per_scenario',
    },
    // Contract checks remain mandatory and are not configurable by a candidate strategy.
    'orchestration.scenario_contract_validation_rate': {
      value: validatedScenarios / CASES.length, sampleSize: CASES.length, unit: 'ratio',
    },
  };
}

/**
 * Deterministic contract-level replay for bounded orchestration policy candidates.
 * It does not execute agents, call models, invoke tools, or alter the live orchestrator.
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
      const baselinePolicy = parsePolicy(DEFAULT_POLICY);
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
