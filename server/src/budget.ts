// Monthly budgets: one cap on the total and optional caps per model, with alerts at 50 / 80 / 100 %.
import type { DatabaseSync } from 'node:sqlite';
import { getSettings } from './db.ts';
import { notify } from './tools/notify.ts';
import type { EventBus } from './events.ts';

export const THRESHOLDS = [50, 80, 100] as const;
/** Tokens assumed for the answer when estimating a message before it is sent. */
export const ANSWER_TOKENS = 500;

/** model null = the cap on every model together. */
export type Budget = { model: string | null; spent: number; cap: number };

const usd = (n: number) => `$${n.toFixed(n >= 1 ? 2 : 4)}`;
const monthKey = (now: Date) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

/** Local midnight on the first day of the month, as the daily cap counts from local midnight. */
export function startOfMonth(now: Date): string {
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
}

function spentSince(db: DatabaseSync, since: string, model?: string): number {
  const r = model === undefined
    ? db.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM usage WHERE created_at >= ?').get(since)
    : db.prepare('SELECT COALESCE(SUM(cost), 0) AS c FROM usage WHERE created_at >= ? AND model = ?').get(since, model);
  return (r as { c: number }).c;
}

/** This month's spending against each cap that is set: the total one first, then one per model. */
export function monthlyBudgets(db: DatabaseSync, now: Date): Budget[] {
  const s = getSettings(db);
  const since = startOfMonth(now);
  const out: Budget[] = [];
  if (s.monthlyCostCap > 0) out.push({ model: null, spent: spentSince(db, since), cap: s.monthlyCostCap });
  for (const c of s.modelMonthlyCaps) out.push({ model: c.model, spent: spentSince(db, since, c.model), cap: c.cap });
  return out;
}

/** Why a call to this model must not run (a monthly cap is used up), or null when there is room left. */
export function monthlyCapReached(db: DatabaseSync, now: Date, model: string): string | null {
  const hit = monthlyBudgets(db, now).find((b) => (b.model === null || b.model === model) && b.spent >= b.cap);
  if (!hit) return null;
  return hit.model === null
    ? `Plafond mensuel atteint (${usd(hit.spent)} / ${usd(hit.cap)}). Tu peux le relever dans Réglages.`
    : `Plafond mensuel du modèle ${hit.model} atteint (${usd(hit.spent)} / ${usd(hit.cap)}). Choisis un autre modèle ou relève le plafond dans Réglages.`;
}

/**
 * Notifies when this month's spending crosses 50, 80 or 100 % of a cap, once per cap, threshold and month
 * (the highest threshold crossed only: a jump from 40 to 85 % gives one alert, at 80 %). Call after recording usage.
 */
export function checkBudgetAlerts(db: DatabaseSync, bus: EventBus, now: Date): void {
  const budgets = monthlyBudgets(db, now);
  if (!budgets.length) return;
  const month = monthKey(now);
  const first = db.prepare('INSERT OR IGNORE INTO budget_alerts (key, created_at) VALUES (?, ?)');
  for (const b of budgets) {
    const pct = (b.spent / b.cap) * 100;
    const crossed = THRESHOLDS.filter((t) => pct >= t).at(-1);
    if (crossed === undefined) continue;
    if (Number(first.run(`${month}:${b.model ?? '*'}:${crossed}`, now.toISOString()).changes) === 0) continue; // already told
    const what = b.model === null ? 'Budget mensuel' : `Budget mensuel de ${b.model}`;
    notify(db, bus, {
      title: `${what} : ${crossed} %`,
      body: `${usd(b.spent)} dépensés sur ${usd(b.cap)} ce mois-ci.`
        + (crossed === 100 ? (b.model === null ? ' Les nouvelles requêtes sont bloquées jusqu’au mois prochain.' : ' Ce modèle est bloqué jusqu’au mois prochain.') : ''),
    });
  }
}

/**
 * Rough cost of sending a prompt of this many characters, about 4 per token, plus an answer of ANSWER_TOKENS.
 * Prices are in dollars per million tokens, as /api/models gives them.
 * shortcut: counts characters, not the model's tokenizer, and leaves out tool definitions; good enough to warn, not to bill.
 */
export function estimateCost(chars: number, price: { promptPrice: number; completionPrice: number }): { promptTokens: number; cost: number } {
  const promptTokens = Math.ceil(chars / 4);
  return { promptTokens, cost: (promptTokens * price.promptPrice + ANSWER_TOKENS * price.completionPrice) / 1e6 };
}
