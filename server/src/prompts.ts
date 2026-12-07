// Prompts système de Marion. Les textes vivent dans prompts/*.md (voir prompts/README.md) : on les modifie sans toucher au code.
// Lus une fois au démarrage. Importés par types.ts (valeurs par défaut des réglages), agent.ts, routes/voice.ts et agentOrchestration.ts.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Settings, ToolDef } from './types.ts';

type Channel = 'chat' | 'voice';
type ToolSummary = Pick<ToolDef, 'name' | 'description'>;

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'prompts');
const read = (file: string): string => readFileSync(join(DIR, file), 'utf8').trim();
/** Un paragraphe par bloc séparé par une ligne vide. */
const paragraphs = (file: string): string[] => read(file).split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);

/** Persona par défaut : remplacée par le réglage persona ou par le persona de la conversation. */
export const DEFAULT_PERSONA = read('persona.md');

/** Consignes de la voix (Gemini Live), une par paragraphe dans les réglages. */
export const DEFAULT_VOICE_INSTRUCTIONS: string[] = paragraphs('voice-instructions.md');

/** Ajouté seulement quand une base de connaissances est configurée. */
export const KNOWLEDGE_PROMPT = read('knowledge.md');

/** Règle de sécurité appliquée à tout contenu externe. */
export const WEB_SAFETY_PROMPT = read('web-safety.md');

/** Prompt du coordinateur qui rédige la synthèse d’une équipe d’agents. */
export const COORDINATOR_PROMPT = read('coordinator.md');

const TOOL_BASE_RULES = paragraphs('tools/base.md');
const toolRule = (file: string): string => read(join('tools', file));

/** Règles d’utilisation des outils. Le catalogue ne contient que les outils exposés pour ce tour. */
export function buildToolUsageInstructions(tools: readonly ToolSummary[], channel: Channel = 'chat'): string {
  const names = new Set(tools.map((tool) => tool.name));
  const has = (...wanted: string[]) => wanted.some((name) => names.has(name));
  const catalogue = tools.length
    ? tools.map((tool) => `- ${tool.name}`).join('\n')
    : 'Aucun outil n’est disponible pour ce tour.';

  const rules = ['UTILISATION DES OUTILS', ...TOOL_BASE_RULES];

  if (has('knowledge_search')) rules.push(toolRule('knowledge.md'));
  if (has('recall', 'remember', 'forget')) rules.push(toolRule('memory.md'));
  if (has('web_search', 'web_research', 'fetch_url', 'browser_search')) rules.push(toolRule('web.md'));
  if (has('browser_open', 'browser_get_page', 'browser_click', 'browser_type', 'browser_press_key')) rules.push(toolRule('browser.md'));
  if (has('file_read', 'file_list', 'file_write', 'file_propose')) rules.push(toolRule('files.md'));
  if (has('task_add', 'task_update', 'task_complete', 'task_list')) rules.push(toolRule('tasks.md'));
  if (has('schedule_job', 'update_job', 'cancel_job', 'list_jobs')) rules.push(toolRule('jobs.md'));
  if (has('document_create')) rules.push(toolRule('documents.md'));
  if (has('update_plan')) rules.push(toolRule('plan.md'));
  if (has('generate_image')) rules.push(toolRule('images.md'));
  if (has('telegram_send')) rules.push(toolRule('telegram.md'));
  if (tools.some((tool) => tool.name.startsWith('mcp__'))) rules.push(toolRule('mcp.md'));
  if (channel === 'voice') rules.push(toolRule('voice-channel.md'));

  return [rules.join('\n\n'), 'OUTILS DISPONIBLES POUR CE TOUR', catalogue].join('\n\n');
}

/** Prompt système complet d’un tour : persona, date, outils, base de connaissances, sécurité web, puis les blocs supplémentaires. */
export function buildSystemPrompt(o: { settings: Settings; now: Date; extra: string[]; tools?: ToolDef[] }): string {
  const when = o.now.toLocaleString('fr-FR', { dateStyle: 'full', timeStyle: 'short' });
  // Ajouté ici plutôt que dans le texte de la persona, pour valoir aussi pour une persona réécrite par l’utilisateur.
  const knowledge = o.settings.knowledgeDir ? KNOWLEDGE_PROMPT : '';
  const toolInstructions = buildToolUsageInstructions(o.tools ?? []);
  return [o.settings.persona, `Nous sommes le ${when}.`, toolInstructions, knowledge, WEB_SAFETY_PROMPT, ...o.extra].filter((e) => e.trim()).join('\n\n');
}
