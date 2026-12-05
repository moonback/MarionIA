import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('prompts: create, list by name, update, delete; names are unique regardless of case', async () => {
  const app = buildApp({ db, client: fakeClient([]), bus: new EventBus(), workspaceDir: '' });
  const post = (payload: object) => app.inject({ method: 'POST', url: '/api/prompts', payload });
  const names = async () => (await app.inject('/api/prompts')).json().map((p: { name: string }) => p.name);

  const r = await post({ name: '  résumé  ', content: 'Résume ce texte :\n' });
  expect(r.statusCode).toBe(201);
  expect(r.json()).toMatchObject({ name: 'résumé', content: 'Résume ce texte :\n' });
  await post({ name: 'Analyse', content: 'Analyse…' });
  expect(await names()).toEqual(['Analyse', 'résumé']);
  expect((await post({ name: 'ANALYSE', content: 'x' })).statusCode).toBe(409);

  for (const bad of [{}, { name: '', content: 'x' }, { name: 'a\nb', content: 'x' }, { name: 'x'.repeat(61), content: 'x' }, { name: 'n', content: ' ' }, { name: 'n', content: 3 }])
    expect((await post(bad)).statusCode, JSON.stringify(bad)).toBe(400);

  const id = r.json().id;
  const put = await app.inject({ method: 'PUT', url: `/api/prompts/${id}`, payload: { name: 'Résumé court', content: 'En 3 lignes :' } });
  expect(put.json()).toMatchObject({ id, name: 'Résumé court', content: 'En 3 lignes :' });
  expect((await app.inject({ method: 'PUT', url: `/api/prompts/${id}`, payload: { name: 'analyse', content: 'x' } })).statusCode).toBe(409);
  expect((await app.inject({ method: 'PUT', url: '/api/prompts/999', payload: { name: 'n', content: 'x' } })).statusCode).toBe(404);

  expect((await app.inject({ method: 'DELETE', url: `/api/prompts/${id}` })).statusCode).toBe(204);
  expect((await app.inject({ method: 'DELETE', url: `/api/prompts/${id}` })).statusCode).toBe(404);
  expect(await names()).toEqual(['Analyse']);
});
