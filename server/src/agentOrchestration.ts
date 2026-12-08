import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { EventBus } from './events.ts';
import type { LlmClient, ToolCtx } from './types.ts';
import { getCostSince, getSettings, recordUsage } from './db.ts';
import { monthlyCapReached } from './budget.ts';
import { addMessage, createConversation, getMessages } from './conversations.ts';
import { runAgent } from './agent.ts';
import { COORDINATOR_PROMPT } from './prompts.ts';
import { buildToolset } from './tools/index.ts';
import { getPersona, allowedTools as personaAllowedTools } from './personas.ts';

export type AgentMember = {
  id: string; name: string; role: string; instructions: string; model: string | null;
  tools: string[]; inputContractId: string | null; outputContractId: string | null;
};
export type AgentTeam = {
  id: string; name: string; description: string; allowedTools: string[]; members: AgentMember[];
  createdAt: string; updatedAt: string;
};
export type AgentContract = { id: string; name: string; version: number; schema: Record<string, unknown>; createdAt: string };
export type AgentRun = {
  id: string; teamId: string; task: string; priority: number; category: 'team' | 'arbitration';
  status: 'simulated' | 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  rounds: number; plan: unknown; approvalHash: string; result: unknown; error: string | null;
  createdAt: string; startedAt: string | null; finishedAt: string | null;
};

const nowIso = () => new Date().toISOString();
const parse = <T>(s: string, fallback: T): T => { try { return JSON.parse(s) as T; } catch { return fallback; } };
const id = () => randomUUID();

function toTeam(r: any): AgentTeam {
  return { id: r.id, name: r.name, description: r.description, allowedTools: parse(r.allowed_tools_json, []),
    members: parse(r.members_json, []), createdAt: r.created_at, updatedAt: r.updated_at };
}
function toContract(r: any): AgentContract {
  return { id: r.id, name: r.name, version: r.version, schema: parse(r.schema_json, {}), createdAt: r.created_at };
}
function toRun(r: any): AgentRun {
  return { id: r.id, teamId: r.team_id, task: r.task, priority: r.priority, category: r.category, status: r.status, rounds: r.rounds,
    plan: parse(r.plan_json, {}), approvalHash: r.approval_hash, result: r.result_json ? parse(r.result_json, null) : null,
    error: r.error, createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at };
}

const MAX_TASK = 12_000;
const MAX_INSTRUCTIONS = 8_000;
const MAX_TEAM_MEMBERS = 8;
const schemaTypes = new Set(['object', 'array', 'string', 'number', 'integer', 'boolean', 'null']);

export function validateSchemaDefinition(schema: unknown, depth = 0): string | null {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema) || depth > 8) return 'Le schéma doit être un objet JSON Schema simple (profondeur maximale : 8).';
  const s = schema as Record<string, unknown>;
  const supported = new Set(['type','required','properties','items','additionalProperties','minLength','maxLength','minimum','maximum','minItems','maxItems','enum','description','title']);
  if (Object.keys(s).some((key) => !supported.has(key))) return 'Le schéma contient un mot-clé JSON Schema non pris en charge.';
  if (s.type !== undefined && (typeof s.type !== 'string' || !schemaTypes.has(s.type))) return 'Type JSON Schema non pris en charge.';
  if (s.required !== undefined && (s.type !== 'object' || !Array.isArray(s.required) || !s.required.every((x) => typeof x === 'string'))) return 'required doit être une liste de chaînes sur un objet.';
  if (s.properties !== undefined) {
    if (s.type !== 'object' || !s.properties || typeof s.properties !== 'object' || Array.isArray(s.properties)) return 'properties doit être un objet de propriétés.';
    for (const child of Object.values(s.properties as Record<string, unknown>)) {
      const error = validateSchemaDefinition(child, depth + 1); if (error) return error;
    }
  }
  if (s.items !== undefined) {
    if (s.type !== 'array') return 'items est uniquement accepté pour un tableau.';
    const error = validateSchemaDefinition(s.items, depth + 1); if (error) return error;
  }
  if (s.additionalProperties !== undefined && typeof s.additionalProperties !== 'boolean') return 'additionalProperties doit être un booléen.';
  for (const key of ['minLength','maxLength','minItems','maxItems'] as const) {
    const value = s[key];
    if (value !== undefined && (!Number.isInteger(value) || (value as number) < 0)) return `${key} doit être un entier positif ou nul.`;
  }
  for (const key of ['minimum','maximum'] as const) {
    const value = s[key];
    if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) return `${key} doit être un nombre fini.`;
  }
  if ((s.minLength !== undefined || s.maxLength !== undefined) && s.type !== 'string') return 'minLength et maxLength nécessitent type string.';
  if ((s.minimum !== undefined || s.maximum !== undefined) && s.type !== 'number' && s.type !== 'integer') return 'minimum et maximum nécessitent type number ou integer.';
  if ((s.minItems !== undefined || s.maxItems !== undefined) && s.type !== 'array') return 'minItems et maxItems nécessitent type array.';
  if (typeof s.minLength === 'number' && typeof s.maxLength === 'number' && s.minLength > s.maxLength) return 'minLength ne peut pas dépasser maxLength.';
  if (typeof s.minItems === 'number' && typeof s.maxItems === 'number' && s.minItems > s.maxItems) return 'minItems ne peut pas dépasser maxItems.';
  if (typeof s.minimum === 'number' && typeof s.maximum === 'number' && s.minimum > s.maximum) return 'minimum ne peut pas dépasser maximum.';
  if (s.enum !== undefined && (!Array.isArray(s.enum) || s.enum.length === 0)) return 'enum doit être une liste non vide.';
  return null;
}

export function validateAgainstSchema(value: unknown, schema: Record<string, any>, path = '$'): string[] {
  const errors: string[] = [];
  const type = schema.type as string | undefined;
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (type && !(type === 'integer' ? typeof value === 'number' && Number.isInteger(value) :
      type === 'number' ? typeof value === 'number' && Number.isFinite(value) : actual === type)) {
    return [`${path}: type attendu ${type}, reçu ${actual}`];
  }
  if (schema.enum && !(schema.enum as unknown[]).some((item) => JSON.stringify(item) === JSON.stringify(value))) errors.push(`${path}: valeur absente de enum`);
  if (type === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const key of (schema.required ?? []) as string[]) if (!(key in obj)) errors.push(`${path}.${key}: champ obligatoire absent`);
    const props = (schema.properties ?? {}) as Record<string, Record<string, any>>;
    for (const [key, child] of Object.entries(props)) if (key in obj) errors.push(...validateAgainstSchema(obj[key], child, `${path}.${key}`));
    if (schema.additionalProperties === false) for (const key of Object.keys(obj)) if (!(key in props)) errors.push(`${path}.${key}: champ non autorisé`);
  }
  if (type === 'array' && Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) errors.push(`${path}: nombre minimal d’éléments ${schema.minItems}`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errors.push(`${path}: nombre maximal d’éléments ${schema.maxItems}`);
    if (schema.items) value.forEach((v, i) => errors.push(...validateAgainstSchema(v, schema.items, `${path}[${i}]`)));
  }
  if (type === 'string' && typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) errors.push(`${path}: longueur minimale ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) errors.push(`${path}: longueur maximale ${schema.maxLength}`);
  }
  if ((type === 'number' || type === 'integer') && typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errors.push(`${path}: valeur inférieure au minimum`);
    if (schema.maximum !== undefined && value > schema.maximum) errors.push(`${path}: valeur supérieure au maximum`);
  }
  return errors;
}

export function listTeams(db: DatabaseSync): AgentTeam[] {
  return (db.prepare('SELECT * FROM agent_teams ORDER BY name COLLATE NOCASE').all() as any[]).map(toTeam);
}
export function getTeam(db: DatabaseSync, teamId: string): AgentTeam | null {
  const r = db.prepare('SELECT * FROM agent_teams WHERE id=?').get(teamId); return r ? toTeam(r) : null;
}
export function listContracts(db: DatabaseSync): AgentContract[] {
  return (db.prepare('SELECT * FROM agent_contracts ORDER BY name COLLATE NOCASE,version DESC').all() as any[]).map(toContract);
}
export function getContract(db: DatabaseSync, contractId: string): AgentContract | null {
  const r = db.prepare('SELECT * FROM agent_contracts WHERE id=?').get(contractId); return r ? toContract(r) : null;
}
export function listRuns(db: DatabaseSync, limit = 50): AgentRun[] {
  return (db.prepare('SELECT * FROM agent_runs ORDER BY created_at DESC LIMIT ?').all(Math.max(1, Math.min(100, limit))) as any[]).map(toRun);
}
export function getRun(db: DatabaseSync, runId: string): AgentRun | null {
  const r = db.prepare('SELECT * FROM agent_runs WHERE id=?').get(runId); return r ? toRun(r) : null;
}

const safeToolNames = () => new Set(buildToolset('autonomous').map((t) => t.name));
export function validateTeamInput(body: any): string | Omit<AgentTeam, 'createdAt' | 'updatedAt'> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Corps de requête invalide.';
  if (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 60) return 'name : 1 à 60 caractères.';
  if (typeof body.description !== 'string' || body.description.length > 2000) return 'description : 2 000 caractères maximum.';
  if (!Array.isArray(body.members) || body.members.length < 2 || body.members.length > MAX_TEAM_MEMBERS) return `members : 2 à ${MAX_TEAM_MEMBERS} agents requis.`;
  if (!Array.isArray(body.allowedTools) || !body.allowedTools.every((x: unknown) => typeof x === 'string' && safeToolNames().has(x))) return 'allowedTools contient un outil inconnu ou non autorisé en mode autonome.';
  const allowedTools = body.allowedTools as string[];
  const seen = new Set<string>();
  const members: AgentMember[] = [];
  for (const m of body.members) {
    if (!m || typeof m !== 'object' || typeof m.name !== 'string' || !m.name.trim() || m.name.length > 60 ||
      typeof m.role !== 'string' || !m.role.trim() || m.role.length > 80 ||
      typeof m.instructions !== 'string' || !m.instructions.trim() || m.instructions.length > MAX_INSTRUCTIONS)
      return 'Chaque agent doit avoir un nom, un rôle et des consignes valides.';
    const memberId = typeof m.id === 'string' && m.id.trim() ? m.id : id();
    if (seen.has(memberId)) return 'Les identifiants des agents doivent être uniques.';
    seen.add(memberId);
    if (!Array.isArray(m.tools) || !m.tools.every((x: unknown) => typeof x === 'string' && safeToolNames().has(x) && allowedTools.includes(x)))
      return 'Les outils de chaque agent doivent appartenir à la liste autorisée de son équipe.';
    const memberTools = m.tools as string[];
    for (const key of ['inputContractId', 'outputContractId']) if (m[key] !== null && m[key] !== undefined && (typeof m[key] !== 'string' || !m[key].trim())) return `${key} invalide.`;
    members.push({ id: memberId, name: m.name.trim(), role: m.role.trim(), instructions: m.instructions,
      model: typeof m.model === 'string' && m.model.trim() ? m.model.trim() : null, tools: [...new Set<string>(memberTools)],
      inputContractId: m.inputContractId ?? null, outputContractId: m.outputContractId ?? null });
  }
  return { id: '', name: body.name.trim(), description: body.description, allowedTools: [...new Set<string>(allowedTools)], members };
}

export function saveTeam(db: DatabaseSync, team: Omit<AgentTeam, 'createdAt' | 'updatedAt'>): AgentTeam {
  const now = nowIso();
  if (team.id) db.prepare('UPDATE agent_teams SET name=?,description=?,members_json=?,allowed_tools_json=?,updated_at=? WHERE id=?')
    .run(team.name, team.description, JSON.stringify(team.members), JSON.stringify(team.allowedTools), now, team.id);
  else {
    team = { ...team, id: id() };
    db.prepare('INSERT INTO agent_teams (id,name,description,members_json,allowed_tools_json,created_at,updated_at) VALUES (?,?,?,?,?,?,?)')
      .run(team.id, team.name, team.description, JSON.stringify(team.members), JSON.stringify(team.allowedTools), now, now);
  }
  return getTeam(db, team.id)!;
}

export function createContract(db: DatabaseSync, name: string, schema: Record<string, unknown>): AgentContract {
  const version = Number((db.prepare('SELECT MAX(version) AS v FROM agent_contracts WHERE name=? COLLATE NOCASE').get(name) as any)?.v ?? 0) + 1;
  const contract = { id: id(), name, version, schema, createdAt: nowIso() };
  db.prepare('INSERT INTO agent_contracts (id,name,version,schema_json,created_at) VALUES (?,?,?,?,?)')
    .run(contract.id, contract.name, contract.version, JSON.stringify(schema), contract.createdAt);
  return contract;
}

export type OrchestrationPolicy = {
  maxMembers: number;
  maxArbitrationRounds: number;
  maxStepsPerAgent: number;
};

export const DEFAULT_ORCHESTRATION_POLICY: Readonly<OrchestrationPolicy> = Object.freeze({
  maxMembers: 8,
  maxArbitrationRounds: 3,
  maxStepsPerAgent: 12,
});

function makePlan(team: AgentTeam, task: string, priority: number, requestedRounds: number, defaultModel: string,
  policy: Readonly<OrchestrationPolicy> = DEFAULT_ORCHESTRATION_POLICY) {
  if (!Number.isInteger(policy.maxMembers) || policy.maxMembers < 1 || policy.maxMembers > MAX_TEAM_MEMBERS ||
      !Number.isInteger(policy.maxArbitrationRounds) || policy.maxArbitrationRounds < 1 || policy.maxArbitrationRounds > 3 ||
      !Number.isInteger(policy.maxStepsPerAgent) || policy.maxStepsPerAgent < 1 || policy.maxStepsPerAgent > 12) {
    throw new Error('Politique d’orchestration hors limites hôte.');
  }
  const rounds = Math.min(requestedRounds, policy.maxArbitrationRounds);
  const selectedMembers = team.members.slice(0, policy.maxMembers);
  const frozenTeam: AgentTeam = { ...team, members: selectedMembers.map((m) => ({ ...m, model: m.model ?? defaultModel })) };
  return { version: 1, teamId: team.id, teamName: team.name, task, priority, coordinatorModel: defaultModel,
    rounds, maxMembers: frozenTeam.members.length, maxStepsPerAgent: policy.maxStepsPerAgent,
    steps: frozenTeam.members.map((m, index) => ({ order: index + 1, memberId: m.id, agent: m.name, role: m.role,
      model: m.model, tools: m.tools, inputContractId: m.inputContractId, outputContractId: m.outputContractId })),
    arbitration: rounds > 1 ? { rounds, policy: 'arguments, counterarguments, points of agreement and unresolved disagreement' } : null,
    teamSnapshot: frozenTeam,
    effects: 'Aucune action externe n’est lancée pendant la simulation. Les outils proposés sont limités à la liste autonome autorisée et seront appelés uniquement pendant l’exécution confirmée.' };
}

/** Builds the exact immutable plan shape used by simulation and later execution. */
export function buildOrchestrationPlan(input: {
  team: AgentTeam; task: string; priority: number; rounds: number; defaultModel: string;
  policy?: Readonly<OrchestrationPolicy>;
}) {
  return makePlan(input.team, input.task, input.priority, input.rounds, input.defaultModel,
    input.policy ?? DEFAULT_ORCHESTRATION_POLICY);
}
const hashPlan = (plan: unknown) => createHash('sha256').update(JSON.stringify(plan)).digest('hex');

export function simulateRun(db: DatabaseSync, input: { teamId: string; task: string; priority: number; rounds: number }): AgentRun | string {
  const team = getTeam(db, input.teamId); if (!team) return 'Équipe introuvable.';
  if (typeof input.task !== 'string' || !input.task.trim() || input.task.length > MAX_TASK) return `task : 1 à ${MAX_TASK} caractères.`;
  if (!Number.isInteger(input.priority) || input.priority < 0 || input.priority > 3) return 'priority : entier de 0 à 3.';
  if (!Number.isInteger(input.rounds) || input.rounds < 1 || input.rounds > 3) return 'rounds : entier de 1 à 3.';
  for (const member of team.members) if (member.inputContractId) {
    const contract = getContract(db, member.inputContractId); if (!contract) return `Contrat d’entrée introuvable pour ${member.name}.`;
    const errors = validateAgainstSchema({ task: input.task.trim() }, contract.schema as Record<string, any>);
    if (errors.length) return `Contrat d’entrée de ${member.name} invalide : ${errors.join('; ')}`;
  }
  const plan = buildOrchestrationPlan({ team, task: input.task.trim(), priority: input.priority, rounds: input.rounds,
    defaultModel: getSettings(db).defaultModel });
  const approvalHash = hashPlan(plan);
  const runId = id(), createdAt = nowIso();
  db.prepare(`INSERT INTO agent_runs (id,team_id,task,priority,status,rounds,plan_json,approval_hash,created_at,category)
    VALUES (?,?,?,?, 'simulated',?,?,?,?,?)`).run(runId, team.id, input.task.trim(), input.priority, input.rounds, JSON.stringify(plan), approvalHash, createdAt, input.rounds > 1 ? 'arbitration' : 'team');
  return getRun(db, runId)!;
}

export function approveRun(db: DatabaseSync, runId: string, approvalHash: string): AgentRun | string {
  const run = getRun(db, runId); if (!run) return 'Exécution introuvable.';
  if (run.status !== 'simulated') return 'Cette simulation n’est plus en attente de confirmation.';
  if (typeof approvalHash !== 'string' || approvalHash !== run.approvalHash || hashPlan(run.plan) !== run.approvalHash) return 'Le plan a changé : une nouvelle simulation est requise.';
  db.prepare("UPDATE agent_runs SET status='queued' WHERE id=? AND status='simulated'").run(runId);
  return getRun(db, runId)!;
}

export function cancelRun(db: DatabaseSync, runId: string): AgentRun | null {
  db.prepare("UPDATE agent_runs SET status='cancelled',finished_at=? WHERE id=? AND status IN ('simulated','queued')").run(nowIso(), runId);
  return getRun(db, runId);
}

function assertAgentBudget(db: DatabaseSync, model: string): void {
  const now = new Date();
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  const settings = getSettings(db);
  if (getCostSince(db, midnight.toISOString()) >= settings.dailyCostCap) throw new Error('Plafond journalier atteint : mission suspendue.');
  const monthly = monthlyCapReached(db, now, model);
  if (monthly) throw new Error(monthly);
}

async function runBudgetedAgent(options: Parameters<typeof runAgent>[0], maxSteps = 12): Promise<'stop' | 'max_steps' | 'aborted'> {
  const stepLimit = Number.isInteger(maxSteps) ? Math.max(1, Math.min(12, maxSteps)) : 12;
  for (let step = 0; step < stepLimit; step++) {
    assertAgentBudget(options.db, options.model);
    const status = await runAgent({ ...options, maxSteps: 1 });
    if (status !== 'max_steps') return status;
  }
  return 'max_steps';
}

/** Exécute un panel éphémère de personas en parallèle, sans créer d'équipe persistante. */
export async function executePersonaPanel(
  deps: { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string },
  input: { task: string; personaIds: number[] },
): Promise<{ synthesis: string; agents: { personaId: number; name: string; conversationId: string; output: string | null; error: string | null }[] } | string> {
  const task = typeof input.task === 'string' ? input.task.trim() : '';
  if (!task || task.length > MAX_TASK) return `task : 1 à ${MAX_TASK} caractères.`;
  if (!Array.isArray(input.personaIds) || input.personaIds.length < 2 || input.personaIds.length > 8 ||
      !input.personaIds.every((x) => Number.isInteger(x) && x > 0) || new Set(input.personaIds).size !== input.personaIds.length)
    return 'personaIds : sélectionne 2 à 8 personas distincts.';
  const personas = input.personaIds.map((personaId) => getPersona(deps.db, personaId));
  if (personas.some((p) => !p)) return 'Un ou plusieurs personas sont introuvables.';
  const safeTools = buildToolset('autonomous');
  const agents = await Promise.all((personas as NonNullable<(typeof personas)[number]>[]).map(async (persona) => {
    const model = persona.model ?? getSettings(deps.db).defaultModel;
    const conversation = createConversation(deps.db, { kind: 'job', model, title: `[Brainstorm] ${persona.name}` });
    addMessage(deps.db, { conversationId: conversation.id, role: 'user', content:
      `Question du panel : ${task}\n\nTu interviens comme persona « ${persona.name} ».\nConsignes :\n${persona.instructions}\n\nRéponds depuis ton domaine d'expertise. Distingue explicitement les faits vérifiables, hypothèses, risques et incertitudes. Ne prétends pas avoir vérifié une information sans preuve. Tu ne connais pas les réponses des autres personas pendant ce premier tour.` });
    try {
      assertAgentBudget(deps.db, model);
      const tools = personaAllowedTools(safeTools, persona);
      const ctx: ToolCtx = { db: deps.db, client: deps.client, mode: 'autonomous', conversationId: conversation.id,
        bus: deps.bus, workspaceDir: deps.workspaceDir, now: () => new Date() };
      const status = await runBudgetedAgent({ db: deps.db, client: deps.client, conversationId: conversation.id, model,
        tools, ctx, persona: persona.instructions, onEvent: () => {} });
      if (status !== 'stop') throw new Error(status === 'aborted' ? 'Exécution interrompue.' : 'Limite d’étapes atteinte.');
      const last = getMessages(deps.db, conversation.id).findLast((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
      const output = (last?.content as string | undefined) ?? '';
      if (!output) throw new Error('Aucune réponse produite.');
      return { personaId: persona.id, name: persona.name, conversationId: conversation.id, output, error: null };
    } catch (error) {
      return { personaId: persona.id, name: persona.name, conversationId: conversation.id, output: null,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 1000) };
    }
  }));
  const model = getSettings(deps.db).defaultModel;
  assertAgentBudget(deps.db, model);
  const synthesis = await deps.client.complete({ model, messages: [
    { role: 'system', content: COORDINATOR_PROMPT + `\n\nPour ce panel, explicite les désaccords entre personas, sépare faits et hypothèses, indique les points non tranchés et les limites des réponses. Un accord entre plusieurs personas n'est jamais une preuve en soi. Signale les personas qui n'ont pas pu répondre.` },
    { role: 'user', content: `Question : ${task}\n\nRéponses indépendantes :\n${agents.map((a) =>
      `### ${a.name}\n${a.output ?? `Échec : ${a.error}`}`).join('\n\n')}\n\nProduis une synthèse structurée. Ne masque aucune divergence et ne transforme jamais un consensus en preuve.` },
  ] });
  recordUsage(deps.db, { conversationId: null, model, ...synthesis.usage });
  return { synthesis: synthesis.content, agents };
}

async function executeRun(deps: { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string }, run: AgentRun): Promise<void> {
  const { db, client, bus, workspaceDir } = deps;
  const snapshot = (run.plan as any)?.teamSnapshot as AgentTeam | undefined;
  const team = snapshot ?? getTeam(db, run.teamId); if (!team) throw new Error('Équipe supprimée.');
  const safeTools = buildToolset('autonomous');
  const unavailable = team.members.flatMap((m) => team.allowedTools.filter((name) => m.tools.includes(name) && !safeTools.some((tool) => tool.name === name)));
  if (unavailable.length) throw new Error(`Outils devenus indisponibles depuis la simulation : ${[...new Set(unavailable)].join(', ')}. Relance une simulation.`);
  const configuredRounds = Number((run.plan as any)?.rounds);
  const runRounds = Number.isInteger(configuredRounds) ? Math.max(1, Math.min(3, configuredRounds)) : run.rounds;
  const configuredSteps = Number((run.plan as any)?.maxStepsPerAgent);
  const maxStepsPerAgent = Number.isInteger(configuredSteps) ? Math.max(1, Math.min(12, configuredSteps)) : 12;
  const outputs: { member: AgentMember; conversationId: string; initialOutput: string; output: string; critiques: string[] }[] = [];
  const memberInsert = db.prepare('INSERT INTO agent_run_members (run_id,member_id,member_name,role,conversation_id) VALUES (?,?,?,?,?)');
  for (const member of team.members) {
    const model = member.model ?? getSettings(db).defaultModel;
    const conv = createConversation(db, { kind: 'job', model, title: `[${team.name}] ${member.name}` });
    memberInsert.run(run.id, member.id, member.name, member.role, conv.id);
    const outputContract = member.outputContractId ? getContract(db, member.outputContractId) : null;
    addMessage(db, { conversationId: conv.id, role: 'user', content: `Mission de l’équipe « ${team.name} » : ${run.task}\n\nTon rôle : ${member.role}.\nConsignes :\n${member.instructions}\n\nTravaille uniquement dans ton périmètre. Distingue faits, hypothèses et incertitudes. N’invente pas de sources ni de vérifications.${outputContract ? `\n\nContrat de sortie obligatoire : réponds exclusivement avec un JSON valide conforme à ce schéma : ${JSON.stringify(outputContract.schema)}` : ''}` });
    const allowed = new Set(team.allowedTools.filter((name) => member.tools.includes(name)));
    const tools = safeTools.filter((tool) => allowed.has(tool.name));
    const ctx: ToolCtx = { db, client, mode: 'autonomous', conversationId: conv.id, bus, workspaceDir, now: () => new Date() };
    const status = await runBudgetedAgent({ db, client, conversationId: conv.id, model, tools, ctx, persona: member.instructions, onEvent: () => {} }, maxStepsPerAgent);
    if (status !== 'stop') throw new Error(`Agent ${member.name} : exécution ${status === 'aborted' ? 'interrompue' : 'limite d’étapes atteinte'}.`);
    const last = getMessages(db, conv.id).findLast((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
    const output = (last?.content as string | undefined) ?? '';
    if (!output) throw new Error(`Agent ${member.name} n’a produit aucun résultat.`);
    if (member.outputContractId) {
      const contract = getContract(db, member.outputContractId); if (!contract) throw new Error(`Contrat de sortie introuvable pour ${member.name}.`);
      let value: unknown; try { value = JSON.parse(output); } catch { throw new Error(`Sortie de ${member.name} : JSON invalide.`); }
      const errors = validateAgainstSchema(value, contract.schema as Record<string, any>);
      if (errors.length) throw new Error(`Sortie de ${member.name} non conforme : ${errors.join('; ')}`);
    }
    outputs.push({ member, conversationId: conv.id, initialOutput: output, output, critiques: [] });
    db.prepare('UPDATE agent_run_members SET output=?,contract_valid=? WHERE run_id=? AND member_id=?')
      .run(output, member.outputContractId ? 1 : null, run.id, member.id);
  }

  for (let round = 2; round <= runRounds; round++) {
    const peerWork = outputs.map((o) => `Agent ${o.member.name} (${o.member.role}) :\n${o.output}`).join('\n\n');
    for (const item of outputs) {
      const convId = item.conversationId;
      addMessage(db, { conversationId: convId, role: 'user', content: `Tour d’arbitrage ${round}/${runRounds}. Examine de manière critique les contributions ci-dessous, y compris la tienne. Identifie les preuves, hypothèses, erreurs possibles, accords et désaccords. Ne transforme jamais un consensus en preuve.\n\n${peerWork}` });
      const model = item.member.model ?? getSettings(db).defaultModel;
      const allowed = new Set(team.allowedTools.filter((name) => item.member.tools.includes(name)));
      const status = await runBudgetedAgent({ db, client, conversationId: convId, model, tools: safeTools.filter((tool) => allowed.has(tool.name)),
        ctx: { db, client, mode: 'autonomous', conversationId: convId, bus, workspaceDir, now: () => new Date() },
        persona: item.member.instructions, onEvent: () => {} }, maxStepsPerAgent);
      if (status !== 'stop') throw new Error(`Agent ${item.member.name} : exécution ${status === 'aborted' ? 'interrompue' : 'limite d’étapes atteinte'}.`);
      const latest = getMessages(db, convId).findLast((m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim());
      const critique = (latest?.content as string | undefined) ?? '';
      item.critiques.push(critique);
      item.output = critique || item.output;
      db.prepare('UPDATE agent_run_members SET output=?,critique=? WHERE run_id=? AND member_id=?')
        .run(item.output, critique, run.id, item.member.id);
    }
  }

  const model = (run.plan as any)?.coordinatorModel ?? getSettings(db).defaultModel;
  assertAgentBudget(db, model);
  const synthesis = await client.complete({ model, messages: [
    { role: 'system', content: COORDINATOR_PROMPT },
    { role: 'user', content: `Mission : ${run.task}\n\nContributions :\n${outputs.map((o) => `### ${o.member.name} — ${o.member.role}\n${o.output}`).join('\n\n')}` },
  ] });
  recordUsage(db, { conversationId: null, model, ...synthesis.usage });
  const result = { synthesis: synthesis.content, agents: outputs.map((o) => ({ memberId: o.member.id, name: o.member.name,
    role: o.member.role, conversationId: o.conversationId, initialOutput: o.initialOutput, output: o.output, critiques: o.critiques })) };
  db.prepare("UPDATE agent_runs SET status='completed',result_json=?,finished_at=? WHERE id=?")
    .run(JSON.stringify(result), nowIso(), run.id);
}

export type AgentQueueDeps = { db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string };
export function startAgentQueue(deps: AgentQueueDeps): () => void {
  // A process crash cannot leave a permanently running item. Queued work survives and can resume.
  deps.db.prepare("UPDATE agent_runs SET status='failed',error='Interruption du serveur pendant l’exécution.',finished_at=? WHERE status='running'").run(nowIso());
  let busy = false, stopped = false;
  const tick = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const row = deps.db.prepare(`SELECT * FROM agent_runs WHERE status='queued'
        ORDER BY MIN(6, priority + CAST((julianday('now') - julianday(created_at)) * 144 AS INTEGER)) DESC, category, created_at, id LIMIT 1`).get() as any;
      if (!row) return;
      const claimed = deps.db.prepare("UPDATE agent_runs SET status='running',started_at=? WHERE id=? AND status='queued'").run(nowIso(), row.id);
      if (!claimed.changes) return;
      const run = getRun(deps.db, row.id)!;
      try { await executeRun(deps, run); }
      catch (e) {
        deps.db.prepare("UPDATE agent_runs SET status='failed',error=?,finished_at=? WHERE id=?")
          .run((e instanceof Error ? e.message : String(e)).slice(0, 2000), nowIso(), run.id);
      }
    } finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, 1000);
  void tick();
  return () => { stopped = true; clearInterval(timer); };
}
