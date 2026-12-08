import type { DatabaseSync } from 'node:sqlite';
import { appendImprovementAudit } from './repository.ts';
import {
  DEFAULT_SANDBOX_LIMITS, inspectSandboxProvider, validateSandboxLimits, validateSandboxSource,
  type SandboxProvider,
} from './sandbox.ts';

export type ExperimentExecutionResult =
  | { ok: true; result: { exitCode: number; stdout: string; stderr: string; durationMs: number } }
  | { ok: false; status: 409 | 503; error: string };

/**
 * Code execution is deliberately fail-closed. Until a trusted OS-level provider is
 * installed by the host, no source is evaluated and no child process is spawned.
 */
export async function executeCodeExperiment(
  db: DatabaseSync,
  input: { experimentId: string; cycleId: string; source: string },
  provider?: SandboxProvider,
  now = new Date(),
): Promise<ExperimentExecutionResult> {
  const experiment = db.prepare('SELECT id,cycle_id,kind,status FROM improvement_experiments WHERE id=? AND cycle_id=?')
    .get(input.experimentId, input.cycleId) as { id: string; cycle_id: string; kind: string; status: string } | undefined;
  if (!experiment || experiment.kind !== 'code' || experiment.status !== 'queued') {
    return { ok: false, status: 409, error: 'Expérience de code introuvable ou non exécutable.' };
  }
  const cycle = db.prepare('SELECT status FROM improvement_cycles WHERE id=?').get(input.cycleId) as { status: string } | undefined;
  if (!cycle || !['queued', 'running'].includes(cycle.status)) {
    return { ok: false, status: 409, error: 'Cycle absent ou inactif.' };
  }

  const availability = inspectSandboxProvider(provider);
  const sourceError = validateSandboxSource(input.source);
  const limitsError = validateSandboxLimits(DEFAULT_SANDBOX_LIMITS);
  if (!availability.available || sourceError || limitsError) {
    const reason = !availability.available ? availability.reason : sourceError ?? limitsError!;
    appendImprovementAudit(db, input.cycleId, 'experiment.execution_blocked', {
      experimentId: input.experimentId, reason,
    }, now);
    return { ok: false, status: 503, error: reason };
  }

  // Provider invocation is intentionally not implemented in this phase: wiring an
  // unverified runtime would turn a capability declaration into a false security claim.
  appendImprovementAudit(db, input.cycleId, 'experiment.runtime_unverified', {
    experimentId: input.experimentId,
  }, now);
  return { ok: false, status: 503, error: 'Le runtime doit être audité et activé explicitement par l’hôte avant toute exécution.' };
}
