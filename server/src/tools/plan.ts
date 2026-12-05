import type { ToolDef } from '../types.ts';

export type PlanStep = { text: string; status: 'todo' | 'doing' | 'done' };
const STATUSES = new Set(['todo', 'doing', 'done']);
const MAX_STEPS = 20;

/** The plan in update_plan's arguments; throws a message the model can act on. */
export function parsePlan(args: unknown): PlanStep[] {
  const steps = (args as { steps?: unknown } | null)?.steps;
  if (!Array.isArray(steps) || steps.length === 0 || steps.length > MAX_STEPS) throw new Error(`steps : liste de 1 à ${MAX_STEPS} étapes`);
  return steps.map((s, i) => {
    const text = typeof s?.text === 'string' ? s.text.trim() : '';
    if (!text || text.length > 200) throw new Error(`étape ${i + 1} : text de 1 à 200 caractères`);
    if (!STATUSES.has(s?.status)) throw new Error(`étape ${i + 1} : status vaut todo, doing ou done`);
    return { text, status: s.status };
  });
}

// The plan lives in the tool call itself (stored with the conversation): the interface shows the latest one.
export const planTools: ToolDef[] = [
  {
    name: 'update_plan', autonomousSafe: true,
    description: "Montre ton plan à l'utilisatrice pour une tâche en 3 étapes ou plus, puis coche-le au fil de l'exécution. "
      + "Appelle-le d'abord avec toutes les étapes (la première en « doing »), puis après chaque étape terminée avec la liste complète à jour. Inutile pour une question simple.",
    parameters: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          items: { type: 'object', properties: { text: { type: 'string' }, status: { type: 'string', enum: ['todo', 'doing', 'done'] } }, required: ['text', 'status'] },
        },
      },
      required: ['steps'],
    },
    async run(args) {
      const steps = parsePlan(args);
      const done = steps.filter((s) => s.status === 'done').length;
      return done === steps.length ? `Plan terminé (${done}/${steps.length}).` : `Plan affiché : ${done}/${steps.length} étapes faites.`;
    },
  },
];
