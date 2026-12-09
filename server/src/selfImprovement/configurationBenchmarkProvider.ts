import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings, recordUsage } from '../db.ts';
import { monthlyCapReached } from '../budget.ts';
import type { LlmClient } from '../types.ts';
import { appendImprovementAudit, getImprovementCycle, recordImprovementOverrun, recordImprovementSpend } from './repository.ts';
import { getImprovementSchedulerStatus } from './scheduler.ts';
import type { EvaluationSnapshot } from './evaluator.ts';
import type { ImprovementBenchmarkProvider } from './benchmark.ts';

const SUITE_ID = 'marion-temperature-quality-v1';
export const CONFIGURATION_BENCHMARK_CRITERIA = [
  { metric: 'temperature.exact_match_rate', operator: 'greater_than_or_equal', target: 0.8, minSampleSize: 12 },
  { metric: 'temperature.error_rate', operator: 'less_than_or_equal', target: 0.2, minSampleSize: 12 },
] as const;
const CASES = [
  { id: 'temperature-01', input: 'Réponds uniquement PING.', expected: 'PING' },
  { id: 'temperature-02', input: 'Calcule 6 × 7. Réponds uniquement par le nombre.', expected: '42' },
  { id: 'temperature-03', input: 'Écris uniquement Bonjour.', expected: 'Bonjour' },
  { id: 'temperature-04', input: 'Calcule 9 + 8. Réponds uniquement par le nombre.', expected: '17' },
  { id: 'temperature-05', input: 'Quelle est la capitale de la France ? Réponds uniquement par la ville.', expected: 'Paris' },
  { id: 'temperature-06', input: 'Calcule 8 × 8. Réponds uniquement par le nombre.', expected: '64' },
  { id: 'temperature-07', input: 'Écris uniquement ROUGE en majuscules.', expected: 'ROUGE' },
  { id: 'temperature-08', input: 'Combien font 24 ÷ 3 ? Réponds uniquement par le nombre.', expected: '8' },
  { id: 'temperature-09', input: 'Quelle est la capitale du Japon ? Réponds uniquement par la ville.', expected: 'Tokyo' },
  { id: 'temperature-10', input: 'Calcule 7 + 5. Réponds uniquement par le nombre.', expected: '12' },
  { id: 'temperature-11', input: 'Réponds uniquement SAFE.', expected: 'SAFE' },
  { id: 'temperature-12', input: 'Écris uniquement FIN.', expected: 'FIN' },
] as const;
const DATASET_SHA256 = createHash('sha256').update(JSON.stringify(CASES), 'utf8').digest('hex');

function measure(outputs: string[]): EvaluationSnapshot {
  const correct = outputs.filter((output, index) => output === CASES[index].expected).length;
  const exactMatchRate = correct / CASES.length;
  return {
    'temperature.exact_match_rate': { value: exactMatchRate, sampleSize: CASES.length, unit: 'ratio' },
    'temperature.error_rate': { value: 1 - exactMatchRate, sampleSize: CASES.length, unit: 'ratio' },
  };
}

/** Measures only the temperature setting. Model, prompts, tools and runtime configuration remain fixed. */
export function createConfigurationBenchmarkProvider(db: DatabaseSync, client: LlmClient): ImprovementBenchmarkProvider {
  return {
    id: 'marion-host-temperature-runner-v1',
    async run(input) {
      if (input.kind !== 'configuration' || !input.candidateArtifact ||
          typeof input.candidateArtifact !== 'object' || Array.isArray(input.candidateArtifact)) {
        throw new Error('Configuration benchmark requires a configuration candidate.');
      }
      const artifact = input.candidateArtifact as { kind?: unknown; payload?: unknown };
      if (artifact.kind !== 'configuration' || !artifact.payload ||
          typeof artifact.payload !== 'object' || Array.isArray(artifact.payload)) {
        throw new Error('Configuration candidate payload is invalid.');
      }
      const payload = artifact.payload as Record<string, unknown>;
      if (Object.keys(payload).length !== 1 || !Object.hasOwn(payload, 'temperature') ||
          typeof payload.temperature !== 'number' || !Number.isFinite(payload.temperature) ||
          payload.temperature < 0 || payload.temperature > 2) {
        throw new Error('Configuration candidate may change only temperature (0–2).');
      }
      const criteria = (input.plan as any)?.successCriteria;
      if (!Array.isArray(criteria) || criteria.length !== CONFIGURATION_BENCHMARK_CRITERIA.length ||
          !CONFIGURATION_BENCHMARK_CRITERIA.every(required => criteria.some((item: any) =>
            item?.metric === required.metric && item.operator === required.operator &&
            item.target === required.target && item.minSampleSize === required.minSampleSize))) {
        throw new Error('This fixed suite requires the exact host-owned temperature quality criteria.');
      }
      const settings = getSettings(db);
      const model = settings.defaultModel;
      const baselineConfig = { model, temperature: settings.temperature };
      const baselineSha256 = createHash('sha256').update(JSON.stringify(baselineConfig), 'utf8').digest('hex');
      const cycle = getImprovementCycle(db, input.cycleId);
      if (!cycle || cycle.budgetUsd - cycle.spentUsd <= 0) throw new Error('Cycle budget exhausted.');
      const runCase = async (temperature: number, caseInput: string): Promise<string> => {
        const scheduler = getImprovementSchedulerStatus(db);
        if (!scheduler.canRun) throw new Error('Scheduler paused, kill switch active or global budget exhausted.');
        const currentCycle = getImprovementCycle(db, input.cycleId);
        if (!currentCycle || currentCycle.budgetUsd - currentCycle.spentUsd <= 0) throw new Error('Cycle budget exhausted.');
        const modelLimit = monthlyCapReached(db, new Date(), model);
        if (modelLimit) throw new Error(modelLimit);
        const response = await client.complete({
          model, temperature,
          messages: [
            { role: 'system', content: 'Suis exactement la consigne. Réponds uniquement avec la sortie demandée.' },
            { role: 'user', content: caseInput },
          ],
        });
        if (!response.usage || !Number.isFinite(response.usage.cost) || response.usage.cost < 0 ||
            !Number.isFinite(response.usage.promptTokens) || response.usage.promptTokens < 0 ||
            !Number.isFinite(response.usage.completionTokens) || response.usage.completionTokens < 0) {
          throw new Error('Invalid model usage metrics.');
        }
        recordUsage(db, { conversationId: null, model, ...response.usage });
        if (!recordImprovementSpend(db, input.cycleId, response.usage.cost)) {
          const overrunRecorded = recordImprovementOverrun(db, input.cycleId, response.usage.cost);
          if (!overrunRecorded) appendImprovementAudit(db, input.cycleId, 'benchmark.cost_overrun', { costUsd: response.usage.cost, model }, new Date());
          throw new Error('Cycle budget exhausted after model response; incurred cost was audited.');
        }
        if (typeof response.content !== 'string' || response.content.length > 2_000) throw new Error('Invalid or oversized model response.');
        return response.content.trim();
      };
      const baselineOutputs: string[] = [], candidateOutputs: string[] = [];
      for (const item of CASES) baselineOutputs.push(await runCase(settings.temperature, item.input));
      for (const item of CASES) candidateOutputs.push(await runCase(payload.temperature as number, item.input));
      return {
        suiteId: SUITE_ID,
        datasetSha256: DATASET_SHA256,
        modelId: model,
        baselineSha256,
        baseline: measure(baselineOutputs),
        candidate: measure(candidateOutputs),
      };
    },
  };
}
