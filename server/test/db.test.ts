import { expect, test } from 'vitest';
import { MIGRATIONS, openDb, migrate, getSettings, setSettings, recordUsage, getCostSince } from '../src/db.ts';
import { DEFAULT_SETTINGS } from '../src/types.ts';

test('migrations create tables and are idempotent', () => {
  const db = openDb(':memory:');
  // openDb already ran migrate once; this is the second run
  expect(() => migrate(db)).not.toThrow();
  expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
  const names = db.prepare("select name from sqlite_master where type='table'").all().map((r: any) => r.name);
  expect(names).toEqual(expect.arrayContaining(['conversations', 'messages', 'settings', 'usage', 'autonomous_objectives', 'autonomous_objective_steps']));
});
test('settings merge defaults', () => {
  const db = openDb(':memory:');
  expect(getSettings(db).defaultModel).toBe(DEFAULT_SETTINGS.defaultModel);
  expect(getSettings(db).dailyCostCap).toBe(1);
  setSettings(db, { dailyCostCap: 2 });
  expect(getSettings(db)).toMatchObject({ dailyCostCap: 2, utilityModel: DEFAULT_SETTINGS.utilityModel });
});
test('getCostSince sums usage after a timestamp', () => {
  const db = openDb(':memory:');
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 1, completionTokens: 1, cost: 0.25 });
  recordUsage(db, { conversationId: null, model: 'm', promptTokens: 1, completionTokens: 1, cost: 0.5 });
  expect(getCostSince(db, '1970-01-01T00:00:00Z')).toBeCloseTo(0.75);
  expect(getCostSince(db, '2999-01-01T00:00:00Z')).toBe(0);
});
