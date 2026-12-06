import type { ToolDef } from '../types.ts';
import { memoryTools } from './memory.ts';
import { taskTools } from './tasks.ts';
import { fileTools } from './files.ts';
import { webTools } from './web.ts';
import { notifyTools } from './notify.ts';
import { jobTools } from './jobs.ts';
import { planTools } from './plan.ts';
import { telegramTools } from './telegram.ts';
import { imageTools } from './image.ts';
import { documentTools } from './documents.ts';
import { browserTools } from './browser.ts';
import { skillTools } from './skills.ts';
import { knowledgeTools } from '../knowledge.ts';

// Later tasks push their tools here.
export const registry: ToolDef[] = [...memoryTools, ...knowledgeTools, ...taskTools, ...fileTools, ...skillTools, ...webTools, ...notifyTools, ...jobTools, ...planTools, ...telegramTools, ...imageTools, ...documentTools, ...browserTools];

export function buildToolset(mode: 'interactive' | 'autonomous', includeBrowser = false): ToolDef[] {
  const ready = registry.filter((t) => (t.available?.() ?? true) && (includeBrowser || !t.name.startsWith('browser_')));
  return mode === 'autonomous' ? ready.filter((t) => t.autonomousSafe) : ready;
}
