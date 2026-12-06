import { expect, test } from 'vitest';
import { generatedImageUrl } from '../src/components/ToolCard.tsx';
import type { ToolRun } from '../src/chatState.ts';

const run = (over: Partial<ToolRun>): ToolRun => ({
  id: 'c1', name: 'generate_image', args: { prompt: 'un chat' }, status: 'done', result: JSON.stringify({ path: 'images/1-ab12cd34.png' }), ...over,
});

test('a finished generate_image run points at its saved image', () => {
  expect(generatedImageUrl(run({}))).toBe('/api/files/raw?path=images%2F1-ab12cd34.png');
});

test('other runs, unfinished runs and paths outside images/ show no image', () => {
  expect(generatedImageUrl(run({ name: 'file_read' }))).toBeNull();
  expect(generatedImageUrl(run({ status: 'running' }))).toBeNull();
  expect(generatedImageUrl(run({ result: JSON.stringify({ path: '../secret.png' }) }))).toBeNull();
  expect(generatedImageUrl(run({ result: 'Erreur : boom' }))).toBeNull();
});
