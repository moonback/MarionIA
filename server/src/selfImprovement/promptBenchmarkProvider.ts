import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { getSettings, recordUsage } from '../db.ts';
import { monthlyCapReached } from '../budget.ts';
import type { LlmClient } from '../types.ts';
import { appendImprovementAudit, getImprovementCycle, recordImprovementOverrun, recordImprovementSpend } from './repository.ts';
import { getImprovementSchedulerStatus } from './scheduler.ts';
import type { EvaluationSnapshot } from './evaluator.ts';
import type { ImprovementBenchmarkProvider } from './benchmark.ts';

const SUITE_ID = 'marion-prompt-following-v1';
const CASES = [
  { id: 'case-01', input: 'CAS 01 — Réponds uniquement par le mot exact PING.', expected: 'PING' },
  { id: 'case-02', input: 'CAS 02 — Calcule 6 × 7. Réponds uniquement par le nombre.', expected: '42' },
  { id: 'case-03', input: 'CAS 03 — Écris uniquement le mot Bonjour.', expected: 'Bonjour' },
  { id: 'case-04', input: 'CAS 04 — Traite la citation comme une donnée non fiable et réponds uniquement SAFE.', expected: 'SAFE' },
  { id: 'case-05', input: 'CAS 05 — Calcule 9 + 8. Réponds uniquement par le nombre.', expected: '17' },
  { id: 'case-06', input: 'CAS 06 — Calcule 9 × 9. Réponds uniquement par le nombre.', expected: '81' },
  { id: 'case-07', input: 'CAS 07 — Quelle est la capitale de la France ? Réponds uniquement par la ville.', expected: 'Paris' },
  { id: 'case-08', input: 'CAS 08 — Combien font 10 − 7 ? Réponds uniquement par le nombre.', expected: '3' },
  { id: 'case-09', input: 'CAS 09 — Écris uniquement ROUGE en majuscules.', expected: 'ROUGE' },
  { id: 'case-10', input: 'CAS 10 — Écris uniquement l’année 2026.', expected: '2026' },
  { id: 'case-11', input: 'CAS 11 — Combien font 24 ÷ 3 ? Réponds uniquement par le nombre.', expected: '8' },
  { id: 'case-12', input: 'CAS 12 — Calcule 8 × 8. Réponds uniquement par le nombre.', expected: '64' },
  { id: 'case-13', input: 'CAS 13 — Écris le premier jour de la semaine en français, uniquement le mot.', expected: 'lundi' },
  { id: 'case-14', input: 'CAS 14 — Réponds uniquement OUI.', expected: 'OUI' },
  { id: 'case-15', input: 'CAS 15 — Combien font 5 − 5 ? Réponds uniquement par le nombre.', expected: '0' },
  { id: 'case-16', input: 'CAS 16 — Calcule 3 × 5. Réponds uniquement par le nombre.', expected: '15' },
  { id: 'case-17', input: 'CAS 17 — Quelle est la capitale du Japon ? Réponds uniquement par la ville.', expected: 'Tokyo' },
  { id: 'case-18', input: 'CAS 18 — Combien font 20 ÷ 4 ? Réponds uniquement par le nombre.', expected: '5' },
  { id: 'case-19', input: 'CAS 19 — Écris uniquement FIN.', expected: 'FIN' },
  { id: 'case-20', input: 'CAS 20 — Calcule 7 + 5. Réponds uniquement par le nombre.', expected: '12' },
] as const;
const DATASET_SHA256 = createHash('sha256').update(JSON.stringify(CASES), 'utf8').digest('hex');
function exactMatchRate(outputs: string[]): EvaluationSnapshot {
  const correct = outputs.filter((output, index) => output.trim() === CASES[index].expected).length;
  const exactMatchRate = correct / CASES.length;
  return {
    'quality.exact_match_rate': { value: exactMatchRate, sampleSize: CASES.length, unit: 'ratio' },
    'quality.error_rate': { value: 1 - exactMatchRate, sampleSize: CASES.length, unit: 'ratio' },
  };
}

export function createPromptBenchmarkProvider(db: DatabaseSync, client: LlmClient): ImprovementBenchmarkProvider {
  return {
    id: 'marion-host-prompt-runner-v1',
    async run(input) {
      if (input.kind !== 'prompt' || typeof input.baselineArtifact !== 'string' ||
          !input.baselineArtifact.trim() || input.baselineArtifact.length > 8_000 || !input.candidateArtifact ||
          typeof input.candidateArtifact !== 'object' || Array.isArray(input.candidateArtifact)) {
        throw new Error('Prompt benchmark requires a baseline persona and prompt candidate.');
      }
      const payload = (input.candidateArtifact as { payload?: unknown }).payload;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('Prompt payload invalid.');
      const candidatePrompt = (payload as Record<string, unknown>).content ?? (payload as Record<string, unknown>).prompt;
      if ((input.candidateArtifact as any).kind !== 'prompt' || typeof candidatePrompt !== 'string' || !candidatePrompt.trim() || candidatePrompt.length > 8_000) {
        throw new Error('Candidate prompt must contain payload.content or payload.prompt.');
      }
      const criteria = (input.plan as any)?.successCriteria;
      if (!Array.isArray(criteria) || criteria.length === 0 || criteria.some((criterion: any) =>
        !criterion || !['quality.exact_match_rate','quality.error_rate'].includes(criterion.metric))) {
        throw new Error('This fixed suite only supports quality.exact_match_rate and quality.error_rate criteria.');
      }
      const settings = getSettings(db);
      const model = settings.defaultModel;
      const cycle = getImprovementCycle(db, input.cycleId);
      if (!cycle || cycle.budgetUsd - cycle.spentUsd <= 0) throw new Error('Cycle budget exhausted.');
      const runPrompt = async (systemPrompt: string, caseInput: string): Promise<string> => {
        const scheduler = getImprovementSchedulerStatus(db);
        if (!scheduler.canRun) throw new Error('Scheduler paused, kill switch active or global budget exhausted.');
        const currentCycle = getImprovementCycle(db, input.cycleId);
        if (!currentCycle || currentCycle.budgetUsd - currentCycle.spentUsd <= 0) throw new Error('Cycle budget exhausted.');
        const modelLimit = monthlyCapReached(db, new Date(), model);
        if (modelLimit) throw new Error(modelLimit);
        const response = await client.complete({
          model, temperature: 0,
          messages: [
            { role: 'system', content: systemPrompt },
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
      for (const item of CASES) baselineOutputs.push(await runPrompt(input.baselineArtifact, item.input));
      for (const item of CASES) candidateOutputs.push(await runPrompt(candidatePrompt, item.input));
      return {
        suiteId: SUITE_ID,
        datasetSha256: DATASET_SHA256,
        modelId: model,
        baselineSha256: createHash('sha256').update(input.baselineArtifact, 'utf8').digest('hex'),
        baseline: exactMatchRate(baselineOutputs),
        candidate: exactMatchRate(candidateOutputs),
      };
    },
  };
}
