import { expect, test } from 'vitest';
import { buildToolUsageInstructions } from '../src/toolInstructions.ts';
import type { ToolDef } from '../src/types.ts';

const tool = (name: string, description = 'Description de test') => ({ name, description }) as ToolDef;

test('only documents tools actually exposed to this turn', () => {
  const prompt = buildToolUsageInstructions([tool('web_search'), tool('browser_open')]);
  expect(prompt).toContain('web_search');
  expect(prompt).toContain('browser_open');
  expect(prompt).toContain('RECHERCHE WEB');
  expect(prompt).toContain('NAVIGATEUR');
  expect(prompt).not.toContain('knowledge_search');
  expect(prompt).not.toContain('file_write');
});

test('adds domain-specific guidance only when matching tools are available', () => {
  const prompt = buildToolUsageInstructions([tool('knowledge_search'), tool('remember'), tool('file_propose')]);
  expect(prompt).toContain('DOCUMENTS LOCAUX');
  expect(prompt).toContain('MÉMOIRE');
  expect(prompt).toContain('FICHIERS');
  expect(prompt).not.toContain('RECHERCHE WEB');
});

test('voice instructions explicitly respect the reduced tool surface', () => {
  const prompt = buildToolUsageInstructions([tool('recall')], 'voice');
  expect(prompt).toContain('CANAL VOCAL');
  expect(prompt).toContain('N’essaie jamais d’utiliser un outil absent');
});

test('empty toolset does not advertise any tool', () => {
  const prompt = buildToolUsageInstructions([]);
  expect(prompt).toContain('Aucun outil');
  expect(prompt).not.toContain('NAVIGATEUR');
});
