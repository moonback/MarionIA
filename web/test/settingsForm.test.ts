import { expect, test } from 'vitest';
import { cleanMcp, parseCap } from '../src/settingsForm.ts';

test('parseCap', () => {
  for (const raw of ['', '  ', 'abc', '-1', 'Infinity']) expect(parseCap(raw)).toHaveProperty('error');
  expect(parseCap('0')).toEqual({ value: 0 });
  expect(parseCap('1.5')).toEqual({ value: 1.5 });
});

test('cleanMcp drops blank lines and surrounding spaces', () => {
  expect(cleanMcp([{ name: ' fs ', command: ' npx ', args: ['-y', '', '  pkg  ', ''], env: ['', 'A=1 '], enabled: true, confirm: true }]))
    .toEqual([{ name: 'fs', command: 'npx', args: ['-y', 'pkg'], env: ['A=1'], enabled: true, confirm: true }]);
});
