import type { DatabaseSync } from 'node:sqlite';
import type { ToolDef } from './types.ts';
import { registry } from './tools/index.ts';

/** tools: allowed tool names, null for all; "mcp" stands for every MCP tool. */
export type Persona = { id: number; name: string; instructions: string; model: string | null; tools: string[] | null; createdAt: string };
export const MCP_ALL = 'mcp';

const toPersona = (r: any): Persona => ({
  id: r.id, name: r.name, instructions: r.instructions, model: r.model, tools: r.tools_json === null ? null : JSON.parse(r.tools_json), createdAt: r.created_at,
});

export const listPersonas = (db: DatabaseSync): Persona[] => db.prepare('SELECT * FROM personas ORDER BY name COLLATE NOCASE').all().map(toPersona);

export function getPersona(db: DatabaseSync, id: number): Persona | null {
  const r = db.prepare('SELECT * FROM personas WHERE id = ?').get(id);
  return r ? toPersona(r) : null;
}

export function allowedTools(tools: ToolDef[], persona: Persona | null): ToolDef[] {
  const allow = persona?.tools;
  return allow ? tools.filter((t) => allow.includes(t.name) || (t.name.startsWith('mcp__') && allow.includes(MCP_ALL))) : tools;
}

const MAX_NAME = 60;
const MAX_TEXT = 20_000;

/** Body of POST / PUT /api/personas, or the error message. */
export function validatePersona(body: unknown): Omit<Persona, 'id' | 'createdAt'> | string {
  const { name, instructions, model, tools } = (body ?? {}) as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_NAME || /[\r\n]/.test(name)) return `name : une ligne de 1 à ${MAX_NAME} caractères`;
  if (typeof instructions !== 'string' || !instructions.trim() || instructions.length > MAX_TEXT) return `instructions : 1 à ${MAX_TEXT} caractères`;
  if (model !== null && (typeof model !== 'string' || !model.trim() || model.length > 200)) return 'model : identifiant de modèle ou null';
  if (tools !== null && !(Array.isArray(tools) && tools.every((t) => t === MCP_ALL || registry.some((r) => r.name === t))))
    return 'tools : liste de noms d’outils connus (ou "mcp"), ou null pour tous';
  return { name: name.trim(), instructions, model: model === null ? null : (model as string).trim(), tools: tools as string[] | null };
}
