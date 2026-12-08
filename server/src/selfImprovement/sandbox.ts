import type { ImprovementExperimentKind } from './types.ts';

/**
 * Resource limits are policy ceilings, not proof of isolation. A provider must enforce
 * them outside the MarionIA process (for example with a dedicated OS sandbox).
 */
export type SandboxLimits = {
  timeoutMs: number;
  memoryMb: number;
  cpuMs: number;
  outputBytes: number;
  workspaceBytes: number;
};

export const DEFAULT_SANDBOX_LIMITS: Readonly<SandboxLimits> = Object.freeze({
  timeoutMs: 30_000,
  memoryMb: 256,
  cpuMs: 20_000,
  outputBytes: 64 * 1024,
  workspaceBytes: 10 * 1024 * 1024,
});

export type SandboxRequest = {
  experimentId: string;
  kind: Extract<ImprovementExperimentKind, 'code'>;
  source: string;
  limits: SandboxLimits;
  network: false;
  readOnlyRoot: true;
  secrets: false;
  applicationDatabase: false;
};

export type SandboxResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
};

export type SandboxCapabilities = {
  isolatedProcess: true;
  networkDisabled: true;
  readOnlyRoot: true;
  workspaceOnly: true;
  secretsExcluded: true;
  applicationDatabaseExcluded: true;
  resourceLimitsEnforced: true;
};

/** Implementations must be trusted host integrations, never supplied by the model. */
export interface SandboxProvider {
  readonly capabilities: SandboxCapabilities;
  execute(request: SandboxRequest): Promise<SandboxResult>;
}

export type SandboxAvailability =
  | { available: true; capabilities: SandboxCapabilities }
  | { available: false; reason: string };

export function validateSandboxSource(source: unknown): string | null {
  if (typeof source !== 'string' || source.trim().length === 0) return 'Le code source est vide ou invalide.';
  if (Buffer.byteLength(source, 'utf8') > 256 * 1024) return 'Le code source dépasse la limite de 256 Kio.';
  return null;
}

export function validateSandboxLimits(limits: SandboxLimits): string | null {
  if (!Number.isInteger(limits.timeoutMs) || limits.timeoutMs < 100 || limits.timeoutMs > DEFAULT_SANDBOX_LIMITS.timeoutMs) return 'Limite de temps invalide.';
  if (!Number.isInteger(limits.memoryMb) || limits.memoryMb < 32 || limits.memoryMb > DEFAULT_SANDBOX_LIMITS.memoryMb) return 'Limite mémoire invalide.';
  if (!Number.isInteger(limits.cpuMs) || limits.cpuMs < 100 || limits.cpuMs > DEFAULT_SANDBOX_LIMITS.cpuMs) return 'Limite CPU invalide.';
  if (!Number.isInteger(limits.outputBytes) || limits.outputBytes < 0 || limits.outputBytes > DEFAULT_SANDBOX_LIMITS.outputBytes) return 'Limite de sortie invalide.';
  if (!Number.isInteger(limits.workspaceBytes) || limits.workspaceBytes < 0 || limits.workspaceBytes > DEFAULT_SANDBOX_LIMITS.workspaceBytes) return 'Limite workspace invalide.';
  return null;
}

export function inspectSandboxProvider(provider?: SandboxProvider): SandboxAvailability {
  if (!provider) return { available: false, reason: 'Aucun runtime de sandbox OS de confiance n’est configuré ; exécution interdite.' };
  const c = provider.capabilities;
  if (!c || c.isolatedProcess !== true || c.networkDisabled !== true || c.readOnlyRoot !== true ||
      c.workspaceOnly !== true || c.secretsExcluded !== true || c.applicationDatabaseExcluded !== true ||
      c.resourceLimitsEnforced !== true) {
    return { available: false, reason: 'Le runtime ne garantit pas toutes les capacités d’isolation requises.' };
  }
  return { available: true, capabilities: c };
}
