import { expect, test } from 'vitest';
import { buildToolset } from '../src/tools/index.ts';
import { parsePlan } from '../src/tools/plan.ts';

test('update_plan validates the steps and reports progress', async () => {
  const tool = buildToolset('autonomous').find((t) => t.name === 'update_plan')!;
  expect(tool).toBeDefined();
  const steps = [{ text: ' Chercher ', status: 'done' }, { text: 'Comparer', status: 'doing' }, { text: 'Résumer', status: 'todo' }];
  expect(parsePlan({ steps })[0]).toEqual({ text: 'Chercher', status: 'done' });
  expect(await tool.run({ steps }, {} as never)).toBe('Plan affiché : 1/3 étapes faites.');
  expect(await tool.run({ steps: steps.map((s) => ({ ...s, status: 'done' })) }, {} as never)).toBe('Plan terminé (3/3).');
  for (const bad of [{}, { steps: [] }, { steps: 'a' }, { steps: [{ text: '', status: 'todo' }] }, { steps: [{ text: 'x', status: 'fini' }] },
    { steps: Array.from({ length: 21 }, () => ({ text: 'x', status: 'todo' })) }, null])
    await expect(tool.run(bad, {} as never), JSON.stringify(bad)).rejects.toThrow();
});
