import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSettings, setSettings } from '../db.ts';
import type { McpServerConfig, ModelCap, Settings, TelegramChat } from '../types.ts';
import { registry } from '../tools/index.ts';
import { DEFAULT_PERSONA, DEFAULT_VOICE_INSTRUCTIONS } from '../prompts.ts';

type ToolUse = { name: string; calls: number; lastUsedAt: string };
export type ToolOverview = { name: string; description: string; mcp: boolean; autonomous: boolean; enabled: boolean; calls: number; lastUsedAt: string | null };
export type ToolHistoryEntry = { name: string; conversationId: string; conversationTitle: string | null; at: string; args: string; result: string | null };

const nonEmpty = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const num = (min: number, max: number) => (v: unknown) => typeof v === 'number' && v >= min && v <= max;
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
// This setting launches programs: strict shape, server names usable in tool names, unique.
const mcpServers = (v: unknown) => Array.isArray(v) && new Set(v.map((s) => s?.name)).size === v.length && v.every((s: McpServerConfig) =>
  typeof s === 'object' && s !== null && Object.keys(s).length === 6 && typeof s.name === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(s.name)
  && nonEmpty(s.command) && isStrings(s.args) && isStrings(s.env) && s.env.every((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))
  && typeof s.enabled === 'boolean' && typeof s.confirm === 'boolean');
const telegramChats = (v: unknown) => Array.isArray(v) && new Set(v.map((c) => c?.chatId)).size === v.length && v.every((c: TelegramChat) =>
  typeof c === 'object' && c !== null && Object.keys(c).length === 4 && Number.isSafeInteger(c.chatId)
  && typeof c.name === 'string' && typeof c.pairedAt === 'string' && typeof c.notify === 'boolean');
const modelCaps = (v: unknown) => Array.isArray(v) && v.length <= 100 && new Set(v.map((c) => c?.model)).size === v.length && v.every((c: ModelCap) =>
  typeof c === 'object' && c !== null && Object.keys(c).length === 2 && nonEmpty(c.model) && c.model.length <= 200 && !/\s/.test(c.model)
  && typeof c.cap === 'number' && c.cap > 0 && c.cap <= 1_000_000);
const RULES: Record<keyof Settings, [(v: unknown) => boolean, string]> = {
  persona: [nonEmpty, 'persona ne doit pas être vide'],
  defaultModel: [nonEmpty, 'defaultModel ne doit pas être vide'],
  utilityModel: [nonEmpty, 'utilityModel ne doit pas être vide'],
  temperature: [num(0, 2), 'temperature doit être entre 0 et 2'],
  dailyCostCap: [num(0, Infinity), 'dailyCostCap doit être ≥ 0'],
  monthlyCostCap: [num(0, 1_000_000), 'monthlyCostCap doit être ≥ 0 (0 = pas de plafond mensuel)'],
  modelMonthlyCaps: [modelCaps, 'modelMonthlyCaps : un plafond > 0 par modèle, chaque modèle une seule fois'],
  confirmTools: [(v) => Array.isArray(v) && v.every((n) => registry.some((t) => t.name === n)), 'confirmTools : liste de noms d’outils connus'],
  toolApprovalModes: [(v) => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length <= 500 && Object.entries(v).every(([n, mode]) => (/^(mcp__[a-zA-Z0-9_-]{1,32}__[a-zA-Z0-9_-]{1,64}|[a-z][a-z0-9_]*)$/.test(n)) && ['ask', 'auto', 'deny'].includes(String(mode))), 'toolApprovalModes : chaque outil doit être en ask, auto ou deny'],
  embeddingModel: [(v) => typeof v === 'string' && v.length <= 200 && !/\s/.test(v), 'embeddingModel : identifiant de modèle (ou vide)'],
  knowledgeDir: [(v) => typeof v === 'string' && v.length <= 1000 && (v === '' || path.isAbsolute(v)), 'knowledgeDir : chemin absolu d’un dossier (ou vide)'],
  liveVoiceModel: [(v) => v === 'gemini-3.8-live' || v === 'gemini-4-live', 'liveVoiceModel : gemini-3.8-live ou gemini-4-live attendu'],
  liveVoiceName: [(v) => ["Zephyr","Puck","Charon","Kore","Fenrir","Leda","Orus","Aoede","Callirrhoe","Autonoe","Enceladus","Iapetus","Umbriel","Algieba","Despina","Erinome","Algenib","Rasalgethi","Laomedeia","Achernar","Alnilam","Schedar","Gacrux","Pulcherrima","Achird","Zubenelgenubi","Vindemiatrix","Sadachbia","Sadaltager","Sulafat"].includes(String(v)), 'liveVoiceName : voix Gemini Live inconnue'],
  voiceInstructions: [(v) => nonEmpty(v) && (v as string).length <= 20_000, 'voiceInstructions : texte non vide (20 000 caractères max)'],
  voiceSilenceDurationMs: [num(250, 2000), 'voiceSilenceDurationMs doit être entre 250 et 2000 ms'],
  voiceStartSensitivity: [(v) => v === 'LOW' || v === 'HIGH', 'voiceStartSensitivity : LOW ou HIGH attendu'],
  voiceEndSensitivity: [(v) => v === 'LOW' || v === 'HIGH', 'voiceEndSensitivity : LOW ou HIGH attendu'],
  disabledTools: [(v) => isStrings(v) && v.every((n) => n.startsWith('mcp__') || registry.some((t) => t.name === n)), 'disabledTools : liste de noms d’outils connus'],
  telegramEnabled: [(v) => typeof v === 'boolean', 'telegramEnabled doit être un booléen'],
  telegramModel: [(v) => typeof v === 'string' && v.length <= 200 && !/\s/.test(v), 'telegramModel : identifiant de modèle (ou vide)'],
  telegramTranscriptionModel: [(v) => typeof v === 'string' && v.length <= 200 && !/\s/.test(v), 'telegramTranscriptionModel : identifiant de modèle (ou vide)'],
  imageModel: [(v) => typeof v === 'string' && v.length <= 200 && !/\s/.test(v), 'imageModel : identifiant de modèle (ou vide)'],
  telegramChats: [telegramChats, 'telegramChats : liste de discussions appairées'],
  mcpServers: [mcpServers, 'mcpServers : nom (lettres, chiffres, - ou _, unique), commande, arguments et variables NOM=valeur'],
};

export function register(app: FastifyInstance, { db, mcp, telegram }: AppDeps): void {
  app.get('/api/settings', async () => getSettings(db));
  // Textes par défaut des prompts (fichiers prompts/*.md), pour le bouton « Réinitialiser » des réglages.
  app.get('/api/settings/defaults', async () => ({ persona: DEFAULT_PERSONA, voiceInstructions: DEFAULT_VOICE_INSTRUCTIONS.join('\n') }));
  app.get('/api/tools', async () => [...registry, ...(mcp?.tools() ?? [])].map((t) => ({ name: t.name, description: t.description, confirm: !!t.confirm, autonomous: !!t.autonomousSafe })));
  app.get('/api/tools/overview', async () => {
    const used = new Map((db.prepare(`SELECT json_extract(j.value, '$.function.name') AS name, count(*) AS calls, max(m.created_at) AS lastUsedAt
      FROM messages m, json_each(m.tool_calls_json) j WHERE m.tool_calls_json IS NOT NULL GROUP BY name`).all() as ToolUse[]).map((u) => [u.name, u]));
    const { disabledTools } = getSettings(db);
    return [...registry, ...(mcp?.tools() ?? [])].map((t): ToolOverview => ({
      name: t.name, description: t.description, mcp: t.name.startsWith('mcp__'), autonomous: !!t.autonomousSafe,
      enabled: !disabledTools.includes(t.name), calls: used.get(t.name)?.calls ?? 0, lastUsedAt: used.get(t.name)?.lastUsedAt ?? null,
    }));
  });
  app.get('/api/tools/history', async (req) => {
    const name = (req.query as { name?: string }).name ?? null;
    // Latest calls first; each result is looked up only for the calls kept.
    const rows = db.prepare(`WITH calls AS (
        SELECT m.conversation_id AS cid, m.created_at AS at, json_extract(j.value, '$.id') AS callId,
          json_extract(j.value, '$.function.name') AS name, json_extract(j.value, '$.function.arguments') AS args
        FROM messages m, json_each(m.tool_calls_json) j
        WHERE m.tool_calls_json IS NOT NULL AND (?1 IS NULL OR json_extract(j.value, '$.function.name') = ?1)
        ORDER BY m.created_at DESC, j.key DESC LIMIT 50)
      SELECT calls.*, c.title, (SELECT r.content_json FROM messages r WHERE r.conversation_id = calls.cid AND r.tool_call_id = calls.callId) AS result
      FROM calls JOIN conversations c ON c.id = calls.cid ORDER BY at DESC`).all(name) as { cid: string; at: string; name: string; args: string | null; title: string | null; result: string | null }[];
    return rows.map((r): ToolHistoryEntry => ({
      name: r.name, conversationId: r.cid, conversationTitle: r.title, at: r.at, args: (r.args ?? '').slice(0, 500),
      result: r.result === null ? null : String(JSON.parse(r.result)).slice(0, 500),
    }));
  });
  app.get('/api/mcp', async () => mcp?.status() ?? []);

  app.put('/api/settings', async (req, reply) => {
    const body = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return reply.code(400).send({ error: 'Objet attendu' });
    for (const [k, v] of Object.entries(body)) {
      const rule = Object.hasOwn(RULES, k) ? RULES[k as keyof Settings] : undefined;
      if (!rule) return reply.code(400).send({ error: `Réglage inconnu : ${k}`, field: k });
      if (!rule[0](v)) return reply.code(400).send({ error: rule[1], field: k });
    }
    const patch = { ...body } as Partial<Settings>;
    const wasEnabled = getSettings(db).telegramEnabled;
    if (patch.telegramChats) {
      // Chats are added only by pairing: here, existing ones may be removed or have notify toggled, nothing else.
      const current = getSettings(db).telegramChats;
      if (!patch.telegramChats.every((c) => current.some((k) => k.chatId === c.chatId)))
        return reply.code(400).send({ error: 'telegramChats : une discussion ne s’ajoute que par appairage', field: 'telegramChats' });
      patch.telegramChats = patch.telegramChats.map((c) => ({ ...current.find((k) => k.chatId === c.chatId)!, notify: c.notify }));
    }
    const saved = setSettings(db, patch);
    if (saved.telegramEnabled !== wasEnabled) void telegram?.restart(); // not on every save: it would cut a running answer
    if ('mcpServers' in body) void mcp?.sync(saved.mcpServers); // starting can take a while (npx downloads): the page polls /api/mcp
    return saved;
  });
}
