import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';

const root = resolve(import.meta.dirname, '..', '..');
const KEYS = ['OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'MARION_PORT', 'MARION_DATA_DIR'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  vi.restoreAllMocks();
  for (const k of KEYS) saved[k] === undefined ? delete process.env[k] : (process.env[k] = saved[k]);
});

test('paths are anchored to the repo root regardless of cwd', () => {
  vi.spyOn(process, 'cwd').mockReturnValue(join(root, 'server'));
  delete process.env.MARION_DATA_DIR; // loadConfig may reload it from the root .env, so also check below
  const c = loadConfig();
  expect(c.workspaceDir).toBe(join(root, 'workspace'));
  expect(c.dataDir).toBe(resolve(root, process.env.MARION_DATA_DIR ?? 'data'));
});
test('invalid MARION_PORT throws', () => {
  process.env.MARION_PORT = 'abc';
  expect(() => loadConfig()).toThrow(/MARION_PORT/);
});
