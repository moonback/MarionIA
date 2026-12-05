import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getSettings, setSettings } from '../db.ts';
import type { McpServerConfig, Settings } from '../types.ts';
import { registry } from '../tools/index.ts';

const nonEmpty = (v: unknown) => typeof v === 'string' && v.trim() !== '';
const num = (min: number, max: number) => (v: unknown) => typeof v === 'number' && v >= min && v <= max;
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string');
// This setting launches programs: strict shape, server names usable in tool names, unique.
const mcpServers = (v: unknown) => Array.isArray(v) && new Set(v.map((s) => s?.name)).size === v.length && v.every((s: McpServerConfig) =>
  typeof s === 'object' && s !== null && Object.keys(s).length === 6 && typeof s.name === 'string' && /^[a-zA-Z0-9_-]{1,32}$/.test(s.name)
  && nonEmpty(s.command) && isStrings(s.args) && isStrings(s.env) && s.env.every((l) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(l))
  && typeof s.enabled === 'boolean' && typeof s.confirm === 'boolean');
const RULES: Record<keyof Settings, [(v: unknown) => boolean, string]> = {
  persona: [nonEmpty, 'persona ne doit pas être vide'],
  defaultModel: [nonEmpty, 'defaultModel ne doit pas être vide'],
  utilityModel: [nonEmpty, 'utilityModel ne doit pas être vide'],
  temperature: [num(0, 2), 'temperature doit être entre 0 et 2'],
  dailyCostCap: [num(0, Infinity), 'dailyCostCap doit être ≥ 0'],
  confirmTools: [(v) => Array.isArray(v) && v.every((n) => registry.some((t) => t.name === n)), 'confirmTools : liste de noms d’outils connus'],
  mcpServers: [mcpServers, 'mcpServers : nom (lettres, chiffres, - ou _, unique), commande, arguments et variables NOM=valeur'],
};

export function register(app: FastifyInstance, { db, mcp }: AppDeps): void {
  app.get('/api/settings', async () => getSettings(db));
  app.get('/api/tools', async () => registry.map((t) => ({ name: t.name, description: t.description })));
  app.get('/api/mcp', async () => mcp?.status() ?? []);

  app.put('/api/settings', async (req, reply) => {
    const body = req.body;
    if (typeof body !== 'object' || body === null || Array.isArray(body)) return reply.code(400).send({ error: 'Objet attendu' });
    for (const [k, v] of Object.entries(body)) {
      const rule = Object.hasOwn(RULES, k) ? RULES[k as keyof Settings] : undefined;
      if (!rule) return reply.code(400).send({ error: `Réglage inconnu : ${k}`, field: k });
      if (!rule[0](v)) return reply.code(400).send({ error: rule[1], field: k });
    }
    const saved = setSettings(db, body as Partial<Settings>);
    if ('mcpServers' in body) void mcp?.sync(saved.mcpServers); // starting can take a while (npx downloads): the page polls /api/mcp
    return saved;
  });
}
