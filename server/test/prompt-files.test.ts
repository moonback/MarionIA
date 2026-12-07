import { expect, test } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COORDINATOR_PROMPT, DEFAULT_PERSONA, DEFAULT_VOICE_INSTRUCTIONS, KNOWLEDGE_PROMPT, WEB_SAFETY_PROMPT, buildToolUsageInstructions } from '../src/prompts.ts';

// Les prompts sont lus depuis server/src/prompts/*.md : chaque fichier attendu doit exister et être chargé.
const DIR = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src', 'prompts');

test('every prompt file exists and is loaded into its constant', () => {
  for (const f of ['persona.md', 'voice-instructions.md', 'knowledge.md', 'web-safety.md', 'coordinator.md', 'tools/base.md']) {
    expect(existsSync(join(DIR, f)), f).toBe(true);
  }
  expect(DEFAULT_PERSONA).toBe(readFileSync(join(DIR, 'persona.md'), 'utf8').trim());
  expect(KNOWLEDGE_PROMPT).toContain('knowledge_search');
  expect(WEB_SAFETY_PROMPT).toContain('non fiable');
  expect(COORDINATOR_PROMPT).toContain('coordinateur');
});

test('voice instructions keep one paragraph per instruction, none empty', () => {
  expect(DEFAULT_VOICE_INSTRUCTIONS).toHaveLength(9);
  expect(DEFAULT_VOICE_INSTRUCTIONS.every((p) => p.length > 0 && !p.includes('\n\n'))).toBe(true);
});

test('prompt text carries no Markdown heading or comment, which the model would read', () => {
  const sent = [DEFAULT_PERSONA, KNOWLEDGE_PROMPT, WEB_SAFETY_PROMPT, COORDINATOR_PROMPT, ...DEFAULT_VOICE_INSTRUCTIONS, buildToolUsageInstructions([])];
  for (const text of sent) expect(text).not.toMatch(/^#\s|<!--/m);
});
