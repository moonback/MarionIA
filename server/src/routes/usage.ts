import type { FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import type { AppDeps } from '../app.ts';
import { getSettings } from '../db.ts';
import { estimateCost, monthlyBudgets, monthlyCapReached } from '../budget.ts';
import { getConversation, getMessages } from '../conversations.ts';
import { textOf } from '../chatTurn.ts';
import type { ModelInfo } from '../types.ts';

const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function usageSummary(db: DatabaseSync, days: number, now: Date) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)); // local midnight
  const byDayMap = new Map<string, number>();
  for (let i = 0; i < days; i++) byDayMap.set(dayKey(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)), 0);
  const rows = db.prepare('SELECT model, cost, created_at FROM usage WHERE created_at >= ?').all(start.toISOString()) as { model: string; cost: number; created_at: string }[];
  const models = new Map<string, { model: string; cost: number; calls: number }>();
  let total = 0;
  for (const r of rows) {
    const k = dayKey(new Date(r.created_at)); // bucket in local time, not UTC
    if (!byDayMap.has(k)) continue; // after the window (future-dated row)
    byDayMap.set(k, byDayMap.get(k)! + r.cost);
    total += r.cost;
    const m = models.get(r.model) ?? { model: r.model, cost: 0, calls: 0 };
    m.cost += r.cost; m.calls++;
    models.set(r.model, m);
  }
  const byDay = [...byDayMap].map(([day, cost]) => ({ day, cost }));
  return { today: byDay[byDay.length - 1].cost, total, byDay, byModel: [...models.values()].sort((a, b) => b.cost - a.cost) };
}

export function register(app: FastifyInstance, deps: AppDeps): void {
  const now = deps.now ?? (() => new Date());
  app.get('/api/usage', async (req, reply) => {
    const raw = (req.query as { days?: unknown }).days;
    if (raw !== undefined && (typeof raw !== 'string' || !/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 365)) {
      return reply.code(400).send({ error: 'days doit être un entier entre 1 et 365', field: 'days' });
    }
    return { ...usageSummary(deps.db, raw === undefined ? 30 : Number(raw), now()), cap: getSettings(deps.db).dailyCostCap, budgets: monthlyBudgets(deps.db, now()) };
  });

  // Rough cost of the next message before it is sent, and the reason a monthly cap would refuse it.
  app.post('/api/conversations/:id/estimate', async (req, reply): Promise<Estimate | void> => {
    const { id } = req.params as { id: string };
    const { content, model } = (req.body ?? {}) as { content?: unknown; model?: unknown };
    const conv = getConversation(deps.db, id);
    if (!conv) return reply.code(404).send({ error: 'Conversation introuvable' });
    if (typeof content !== 'string' || content.length > 1_000_000) return reply.code(400).send({ error: 'content : texte attendu' });
    if (model !== undefined && (typeof model !== 'string' || !model.trim())) return reply.code(400).send({ error: 'model invalide' });
    const m = (model as string | undefined) ?? conv.model;
    let price: ModelInfo | undefined;
    try { price = (await deps.client.listModels()).find((x) => x.id === m); } catch { price = undefined; } // no price list: tokens only
    const chars = getSettings(deps.db).persona.length + content.length
      + getMessages(deps.db, id).reduce((n, msg) => n + textOf(msg.content).length, 0);
    const e = price ? estimateCost(chars, price) : { promptTokens: Math.ceil(chars / 4), cost: null };
    return { model: m, ...e, blocked: monthlyCapReached(deps.db, now(), m) };
  });
}

/** cost: null when the model's price is unknown. blocked: why a monthly cap would refuse the message, or null. */
export type Estimate = { model: string; promptTokens: number; cost: number | null; blocked: string | null };
