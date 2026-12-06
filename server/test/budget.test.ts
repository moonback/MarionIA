import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb, setSettings } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { createConversation } from '../src/conversations.ts';
import { checkBudgetAlerts, estimateCost, monthlyBudgets, monthlyCapReached } from '../src/budget.ts';
import { listNotifications } from '../src/tools/notify.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
const bus = new EventBus();
const now = new Date(2026, 11, 15, 12); // 15 December 2026, local time
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

const spend = (model: string, cost: number, at = now) =>
  db.prepare('INSERT INTO usage (conversation_id, model, prompt_tokens, completion_tokens, cost, created_at) VALUES (NULL,?,0,0,?,?)').run(model, cost, at.toISOString());

test('no monthly cap by default: nothing is blocked', () => {
  spend('a/model', 500);
  expect(monthlyBudgets(db, now)).toEqual([]);
  expect(monthlyCapReached(db, now, 'a/model')).toBeNull();
});

test('the monthly cap counts this month only and blocks every model', () => {
  setSettings(db, { monthlyCostCap: 2 });
  spend('a/model', 5, new Date(2026, 10, 30, 23)); // last month
  spend('a/model', 1.5);
  expect(monthlyBudgets(db, now)).toEqual([{ model: null, spent: 1.5, cap: 2 }]);
  expect(monthlyCapReached(db, now, 'b/model')).toBeNull();
  spend('b/model', 0.5);
  expect(monthlyCapReached(db, now, 'b/model')).toContain('Plafond mensuel atteint');
});

test('a model cap blocks that model only', () => {
  setSettings(db, { modelMonthlyCaps: [{ model: 'a/model', cap: 1 }] });
  spend('a/model', 1);
  spend('b/model', 10);
  expect(monthlyCapReached(db, now, 'a/model')).toContain('a/model');
  expect(monthlyCapReached(db, now, 'b/model')).toBeNull();
});

test('alerts fire once per threshold and month, at the highest one crossed', () => {
  setSettings(db, { monthlyCostCap: 10 });
  spend('a/model', 4);
  checkBudgetAlerts(db, bus, now);
  expect(listNotifications(db)).toEqual([]);
  spend('a/model', 1); // 50 %
  checkBudgetAlerts(db, bus, now);
  checkBudgetAlerts(db, bus, now);
  expect(listNotifications(db).map((n) => n.title)).toEqual(['Budget mensuel : 50 %']);
  spend('a/model', 5.5); // 50 % → 105 %: one alert, at 100 %
  checkBudgetAlerts(db, bus, now);
  const titles = listNotifications(db).map((n) => n.title);
  expect(titles).toHaveLength(2);
  expect(titles).toContain('Budget mensuel : 100 %');
  expect(titles).not.toContain('Budget mensuel : 80 %');
  checkBudgetAlerts(db, bus, new Date(2027, 0, 2)); // new month, nothing spent yet
  expect(listNotifications(db)).toHaveLength(2);
});

test('estimateCost: about 4 characters per token, prices per million tokens', () => {
  expect(estimateCost(4000, { promptPrice: 1, completionPrice: 2 })).toEqual({ promptTokens: 1000, cost: (1000 * 1 + 500 * 2) / 1e6 });
});

test('settings validate the monthly caps', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus, workspaceDir: '' });
  const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/settings', payload });
  expect((await put({ monthlyCostCap: -1 })).statusCode).toBe(400);
  expect((await put({ modelMonthlyCaps: [{ model: 'a/model', cap: 0 }] })).statusCode).toBe(400);
  expect((await put({ modelMonthlyCaps: [{ model: 'a/model', cap: 1 }, { model: 'a/model', cap: 2 }] })).statusCode).toBe(400);
  const ok = await put({ monthlyCostCap: 20, modelMonthlyCaps: [{ model: 'a/model', cap: 5 }] });
  expect(ok.statusCode).toBe(200);
  expect(ok.json()).toMatchObject({ monthlyCostCap: 20, modelMonthlyCaps: [{ model: 'a/model', cap: 5 }] });
});

test('the chat route refuses a capped model, and the estimate says why', async () => {
  const client = fakeClient([{ content: 'non' }]);
  client.listModels = async () => [{ id: 'a/model', name: 'A', contextLength: 1000, promptPrice: 1, completionPrice: 2, vision: false }];
  const app = buildApp({ db, client, bus, workspaceDir: '' });
  const conv = createConversation(db, { kind: 'chat', model: 'a/model' });
  setSettings(db, { modelMonthlyCaps: [{ model: 'a/model', cap: 1 }] });

  const est = (await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/estimate`, payload: { content: 'bonjour' } })).json();
  expect(est).toMatchObject({ model: 'a/model', blocked: null });
  expect(est.cost).toBeGreaterThan(0);

  spend('a/model', 1, new Date());
  const blocked = (await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/estimate`, payload: { content: 'bonjour' } })).json();
  expect(blocked.blocked).toContain('a/model');
  const r = await app.inject({ method: 'POST', url: `/api/conversations/${conv.id}/messages`, payload: { content: 'bonjour' } });
  expect(r.statusCode).toBe(429);
  expect(client.calls).toBe(0);
});
