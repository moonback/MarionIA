import type { ToolDef } from '../types.ts';

// Later tasks push their tools here.
export const registry: ToolDef[] = [];

export function buildToolset(mode: 'interactive' | 'autonomous'): ToolDef[] {
  return mode === 'autonomous' ? registry.filter((t) => t.autonomousSafe) : [...registry];
}
