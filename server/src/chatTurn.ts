// What a conversation turn needs, whichever channel it comes from (web chat, Telegram).
import type { DatabaseSync } from 'node:sqlite';
import { getMessages, renameConversation, setConversationSummary, summaryState } from './conversations.ts';
import { getSettings, recordUsage } from './db.ts';
import { buildToolset } from './tools/index.ts';
import { allowedTools, type Persona } from './personas.ts';
import type { McpManager } from './mcp.ts';
import type { ContentPart, LlmClient, ToolDef } from './types.ts';

export const textOf = (c: string | ContentPart[]): string =>
  typeof c === 'string' ? c : c.map((p) => (p.type === 'text' ? p.text : '')).join(' ');

/** Built-in interactive tools plus MCP tools, narrowed to the persona's allowed list. */
export const toolsFor = (mcp: McpManager | undefined, persona: Persona | null, includeBrowser = false): ToolDef[] =>
  allowedTools([...buildToolset('interactive', includeBrowser), ...(mcp?.tools() ?? [])], persona);

/** Names the conversation after its first exchange; null when the model gives nothing (failures are the caller's to ignore). */
export async function generateTitle(db: DatabaseSync, client: LlmClient, conversationId: string): Promise<string | null> {
  const first = getMessages(db, conversationId).filter((m) => m.role !== 'tool')
    .map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : '[contenu]'}`).join('\n').slice(0, 2000);
  const model = getSettings(db).utilityModel;
  const r = await client.complete({
    model,
    messages: [{ role: 'user', content: `Donne un titre de 5 mots maximum, sans guillemets, pour cette conversation :\n${first}` }],
  });
  recordUsage(db, { conversationId, model, ...r.usage });
  const title = r.content.trim();
  if (!title) return null;
  renameConversation(db, conversationId, title);
  return title;
}

/** Messages added before the summary is written again: keeps the utility model calls rare. */
export const SUMMARY_EVERY = 6;

/**
 * One-sentence summary of a conversation: written after its first exchange, then again every SUMMARY_EVERY
 * messages. Returns the new summary, or null when nothing was due or the model gave nothing.
 */
export async function refreshSummary(db: DatabaseSync, client: LlmClient, conversationId: string): Promise<string | null> {
  const msgs = getMessages(db, conversationId).filter((m) => m.role !== 'tool');
  const { summary, at } = summaryState(db, conversationId);
  if (msgs.length < 2 || (summary !== null && msgs.length - at < SUMMARY_EVERY)) return null;
  const recent = msgs.map((m) => `${m.role}: ${textOf(m.content)}`).join('\n').slice(-3000);
  const model = getSettings(db).utilityModel;
  const r = await client.complete({
    model,
    messages: [{ role: 'user', content: `Résume cette conversation en une seule phrase de 25 mots maximum, en français, sans guillemets :\n${recent}` }],
  });
  recordUsage(db, { conversationId, model, ...r.usage });
  const text = r.content.trim();
  if (!text) return null;
  setConversationSummary(db, conversationId, text, msgs.length);
  return text;
}

/** Local midnight, as the scheduler counts the daily cost. */
export function startOfDay(now: Date): string {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}
