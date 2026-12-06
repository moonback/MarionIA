import { describe, expect, it } from 'vitest';
import { openDb, recordUsage } from '../src/db.ts';
import { logActivity, listActivity } from '../src/activity.ts';
import { createConversation } from '../src/conversations.ts';

describe('journal d’activité', () => {
  it('garde chaque appel de modèle et chaque outil, avec leur contexte', () => {
    const db = openDb(':memory:');
    const conv = createConversation(db, { kind: 'chat', model: 'm', title: 'Projet' });
    recordUsage(db, { conversationId: conv.id, model: 'm', promptTokens: 10, completionTokens: 5, cost: 0.001 });
    logActivity(db, { conversationId: conv.id, kind: 'tool', name: 'web_search', status: 'ok', durationMs: 42, input: { q: 'bonjour' }, output: 'résultat' });
    logActivity(db, { conversationId: null, kind: 'tool', name: 'file_write', status: 'refused', input: '{}', output: 'Refusé' });

    const rows = listActivity(db, { limit: 10 });
    expect(rows.map((r) => `${r.kind}:${r.name}:${r.status}`)).toEqual(['tool:file_write:refused', 'tool:web_search:ok', 'model:m:ok']);
    const search = rows[1];
    expect(search.conversationTitle).toBe('Projet');
    expect(search.durationMs).toBe(42);
    expect(JSON.parse(search.input!)).toEqual({ q: 'bonjour' });
    expect(search.source).toBe('web');
    expect(rows[0].source).toBe('système');
    expect(JSON.parse(rows[2].output!)).toMatchObject({ promptTokens: 10, cost: 0.001 });
    db.close();
  });

  it('filtre par type et pagine du plus récent au plus ancien', () => {
    const db = openDb(':memory:');
    for (let i = 0; i < 5; i++) logActivity(db, { conversationId: null, kind: 'tool', name: `t${i}`, status: 'ok', source: 'voix' });
    logActivity(db, { conversationId: null, kind: 'model', name: 'm', status: 'ok' });

    expect(listActivity(db, { limit: 10, kind: 'model' }).map((r) => r.name)).toEqual(['m']);
    const first = listActivity(db, { limit: 2, source: 'voix' });
    expect(first.map((r) => r.name)).toEqual(['t4', 't3']);
    const next = listActivity(db, { limit: 2, source: 'voix', before: first.at(-1)!.id });
    expect(next.map((r) => r.name)).toEqual(['t2', 't1']);
    db.close();
  });

  it('tronque les textes très longs', () => {
    const db = openDb(':memory:');
    logActivity(db, { conversationId: null, kind: 'tool', name: 'big', status: 'ok', output: 'x'.repeat(20_000) });
    const [row] = listActivity(db, { limit: 1 });
    expect(row.output!.length).toBeLessThan(8_100);
    expect(row.output!.endsWith('[tronqué]')).toBe(true);
    db.close();
  });
});
