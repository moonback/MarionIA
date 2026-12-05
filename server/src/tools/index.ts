import type { ToolDef } from '../types.ts';
import { memoryTools } from './memory.ts';
import { taskTools } from './tasks.ts';
import { fileTools } from './files.ts';
import { webTools } from './web.ts';
import { notifyTools } from './notify.ts';
import { jobTools } from './jobs.ts';
import { planTools } from './plan.ts';

// Later tasks push their tools here.
export const registry: ToolDef[] = [...memoryTools, ...taskTools, ...fileTools, ...webTools, ...notifyTools, ...jobTools, ...planTools];

export function buildToolset(mode: 'interactive' | 'autonomous'): ToolDef[] {
  return mode === 'autonomous' ? registry.filter((t) => t.autonomousSafe) : [...registry];
}
