import type { SavedPrompt } from '../../server/src/routes/prompts.ts';

/** The text typed after a leading "/" (one line), or null when the slash menu should not open. */
export function slashQuery(text: string): string | null {
  const m = /^\/([^\n]*)$/.exec(text);
  return m ? m[1] : null;
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Prompts whose name contains the query (accents and case ignored), names starting with it first. */
export function filterPrompts(prompts: SavedPrompt[], query: string): SavedPrompt[] {
  const q = fold(query.trim());
  const hits = prompts.filter((p) => fold(p.name).includes(q));
  return [...hits.filter((p) => fold(p.name).startsWith(q)), ...hits.filter((p) => !fold(p.name).startsWith(q))];
}
