import { join, resolve } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { loadConfig } from '../src/config.ts';

const root = resolve(import.meta.dirname, '..', '..');
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

test('paths are anchored to the repo root regardless of cwd', () => {
  vi.spyOn(process, 'cwd').mockReturnValue(join(root, 'server'));
  const c = loadConfig();
  expect(c.workspaceDir).toBe(join(root, 'workspace'));
  expect(c.dataDir).toBe(join(root, 'data'));
});
test('invalid MARION_PORT throws', () => {
  vi.stubEnv('MARION_PORT', 'abc');
  expect(() => loadConfig()).toThrow(/MARION_PORT/);
});
