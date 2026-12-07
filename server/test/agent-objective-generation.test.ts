import { afterEach, beforeEach, expect, test } from 'vitest';
import { openDb } from '../src/db.ts';
import { buildApp } from '../src/app.ts';
import { EventBus } from '../src/events.ts';
import { fakeClient } from './fakes.ts';

let db: ReturnType<typeof openDb>;
beforeEach(() => { db = openDb(':memory:'); });
afterEach(() => db.close());

test('autonomous objective drafting returns an editable structured request without creating a run', async () => {
  const proposal = {
    title: 'Auditer et améliorer le projet',
    content: '# Objectif principal\nAnalyser le projet et proposer des améliorations.\n\n## Plan de travail détaillé\n1. Examiner la structure.\n2. Identifier les risques.\n3. Proposer des corrections.\n\n## Livrables attendus\nUn rapport priorisé et un plan de tests.',
  };
  const client = fakeClient([], { complete: JSON.stringify(proposal) });
  const app = buildApp({ db, client, bus: new EventBus(), workspaceDir: '' });
  const response = await app.inject({
    method: 'POST',
    url: '/api/agent-runs/generate-objective',
    payload: { prompt: 'Analyse mon projet et trouve les améliorations utiles.' },
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual(proposal);
  expect(client.calls).toBe(0);
  expect(client.requests).toHaveLength(0);
  expect(db.prepare('SELECT COUNT(*) AS count FROM agent_runs').get()).toMatchObject({ count: 0 });
  await app.close();
});

test('autonomous objective drafting validates input and malformed model output', async () => {
  const app = buildApp({ db, client: fakeClient([], { complete: 'not JSON' }), bus: new EventBus(), workspaceDir: '' });
  const invalid = await app.inject({
    method: 'POST',
    url: '/api/agent-runs/generate-objective',
    payload: { prompt: 'court' },
  });
  expect(invalid.statusCode).toBe(400);

  const malformed = await app.inject({
    method: 'POST',
    url: '/api/agent-runs/generate-objective',
    payload: { prompt: 'Je souhaite une analyse complète de mon application.' },
  });
  expect(malformed.statusCode).toBe(502);
  await app.close();
});
