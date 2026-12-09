import type { DatabaseSync } from 'node:sqlite';
import type { LlmClient } from '../types.ts';
import type { ImprovementBenchmarkProvider } from './benchmark.ts';
import { createPromptBenchmarkProvider } from './promptBenchmarkProvider.ts';
import { createStrategyBenchmarkProvider } from './strategyBenchmarkProvider.ts';
import { createConfigurationBenchmarkProvider } from './configurationBenchmarkProvider.ts';

/** Host-owned dispatcher. The HTTP layer can select an experiment, never a provider. */
export function createHostBenchmarkProvider(db: DatabaseSync, client: LlmClient): ImprovementBenchmarkProvider {
  const prompt = createPromptBenchmarkProvider(db, client);
  const strategy = createStrategyBenchmarkProvider();
  const configuration = createConfigurationBenchmarkProvider(db, client);
  return {
    id: 'marion-host-benchmark-suite-v1',
    run(input) {
      if (input.kind === 'prompt') return prompt.run(input);
      if (input.kind === 'strategy') return strategy.run(input);
      if (input.kind === 'configuration') return configuration.run(input);
      throw new Error('No audited host benchmark suite is installed for this experiment kind.');
    },
  };
}
