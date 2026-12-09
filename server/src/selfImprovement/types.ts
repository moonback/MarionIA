export type ImprovementCycleStatus = 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type ImprovementExperimentKind = 'prompt' | 'configuration' | 'strategy' | 'code';
export type ImprovementExperimentStatus = 'queued' | 'running' | 'completed' | 'failed' | 'rejected';

export type ImprovementCycle = {
  id: string;
  status: ImprovementCycleStatus;
  hypothesis: string;
  baseline: Record<string, unknown>;
  budgetUsd: number;
  spentUsd: number;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
};

export type CreateImprovementCycleInput = {
  hypothesis: string;
  baseline?: Record<string, unknown>;
  budgetUsd: number;
};

export type ImprovementAuditEvent = {
  id: number;
  cycleId: string | null;
  event: string;
  details: Record<string, unknown>;
  createdAt: string;
};

/** A cycle can be paused or cancelled at any time; terminal states cannot be reopened. */
export const IMPROVEMENT_CYCLE_TRANSITIONS: Readonly<Record<ImprovementCycleStatus, readonly ImprovementCycleStatus[]>> = {
  queued: ['running', 'paused', 'cancelled', 'failed'],
  running: ['paused', 'completed', 'cancelled', 'failed'],
  paused: ['queued', 'cancelled', 'failed'],
  completed: [],
  failed: [],
  cancelled: [],
};
