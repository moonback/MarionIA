import type { AgentTeam, AgentContract, AgentRun, AgentMember } from '../../server/src/agentOrchestration.ts';
import type { ContentPart, Conversation, Job, Label, ModelInfo, Schedule, Settings, StoredMessage } from '../../server/src/types.ts';
import type { Memory } from '../../server/src/tools/memory.ts';
import type { Budget } from '../../server/src/budget.ts';
import type { Estimate } from '../../server/src/routes/usage.ts';
import type { Task } from '../../server/src/tools/tasks.ts';
import type { AppNotification } from '../../server/src/events.ts';
import type { SearchHit } from '../../server/src/conversations.ts';
import type { Backup } from '../../server/src/backup.ts';
import type { IndexResult, KnowledgeStatus } from '../../server/src/knowledge.ts';
import type { McpStatus } from '../../server/src/mcp.ts';
import type { RewriteAction, Variants } from '../../server/src/variants.ts';
import type { SavedPrompt } from '../../server/src/routes/prompts.ts';
import type { Persona } from '../../server/src/personas.ts';
import type { FileProposal, WorkspaceEntry } from '../../server/src/routes/files.ts';
import type { ToolHistoryEntry, ToolOverview } from '../../server/src/routes/settings.ts';
import type { TelegramStatus } from '../../server/src/telegram/index.ts';
import type { TelegramChat } from '../../server/src/types.ts';
import type { Dashboard } from '../../server/src/routes/dashboard.ts';
import type { ActivityRow } from '../../server/src/activity.ts';
import type { UpdateInfo } from '../../server/src/update.ts';

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
    throw Object.assign(new Error(body.error ?? res.statusText), { field: body.field });
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

// content-type only with a body: Fastify rejects an empty body that claims to be JSON (400).
export const send = (method: string, body?: unknown) => ({
  method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
});

export const listConversations = (kind?: 'chat' | 'job', archived = false) =>
  fetch('/api/conversations?' + new URLSearchParams({ ...(kind ? { kind } : {}), ...(archived ? { archived: '1' } : {}) })).then((r) => json<Conversation[]>(r));
export const createConversation = (model?: string, projectId?: string) =>
  fetch('/api/conversations', send('POST', { ...(model ? { model } : {}), ...(projectId ? { projectId } : {}) })).then((r) => json<Conversation>(r));
export const getConversation = (id: string) =>
  fetch(`/api/conversations/${id}`).then((r) => json<{ conversation: Conversation; messages: StoredMessage[]; variants: Variants }>(r));
export const rewriteMessage = (id: string, text: string, action: RewriteAction) =>
  fetch(`/api/conversations/${id}/rewrite`, send('POST', { text, action })).then((r) => json<{ text: string; model: string }>(r)).then((r) => r.text);
/** Trois idées de prompt pour générer une image, à partir d'une description (route image-suggestions). */
export const suggestImagePrompts = (id: string, description: string) =>
  fetch(`/api/conversations/${id}/image-suggestions`, send('POST', { description })).then((r) => json<{ suggestions: string[] }>(r)).then((r) => r.suggestions);
export const showVariant = (id: string, n: number) =>
  fetch(`/api/conversations/${id}/variants/${n}`, send('POST')).then((r) => json<{ messages: StoredMessage[]; variants: Variants }>(r));
export const branchConversation = (id: string, turn: number) =>
  fetch(`/api/conversations/${id}/branch`, send('POST', { turn })).then((r) => json<Conversation>(r));
/** Turns a finished objective into a normal chat, so the user can keep talking to it. */
export const continueConversation = (id: string) =>
  fetch(`/api/conversations/${id}/continue`, send('POST')).then((r) => json<Conversation>(r));
export type ConversationPatch ={ title?: string; pinned?: boolean; archived?: boolean; personaId?: number | null; folder?: string | null; label?: Label | null };
export const updateConversation = (id: string, patch: ConversationPatch) =>
  fetch(`/api/conversations/${id}`, send('PATCH', patch)).then((r) => json<Conversation>(r));
export const deleteConversation = (id: string) =>
  fetch(`/api/conversations/${id}`, send('DELETE')).then((r) => json<void>(r));
// The caller reads the stream with readSSE; a non-ok response is turned into an Error here.
// content null: a new answer to the last user message (the current one is kept as a variant).
export async function sendMessage(id: string, content: string | ContentPart[] | null, model: string, signal: AbortSignal, editIndex?: number): Promise<Response> {
  const body = content === null ? { regenerate: true, model } : { content, model, editIndex };
  const res = await fetch(`/api/conversations/${id}/messages`, { ...send('POST', body), signal });
  if (!res.ok) await json(res);
  return res;
}
export const stopAnswer = (id: string) => fetch(`/api/conversations/${id}/stop`, send('POST')).then((r) => json<{ stopped: boolean }>(r));
export const listModels = () => fetch('/api/models').then((r) => json<ModelInfo[]>(r));
export const getSettings = () => fetch('/api/settings').then((r) => json<Settings>(r));
export const putSettings = (patch: Partial<Settings>) => fetch('/api/settings', send('PUT', patch)).then((r) => json<Settings>(r));
/** persona: "all", "shared" (no persona) or a persona id. */
export const listMemories = (q = '', persona = 'all') => fetch(`/api/memories?q=${encodeURIComponent(q)}&persona=${encodeURIComponent(persona)}`).then((r) => json<Memory[]>(r));
export const addMemory = (content: string, tags: string, personaId: number | null = null) => fetch('/api/memories', send('POST', { content, tags, personaId })).then((r) => json<Memory>(r));
/** Moves a memory to a persona, or shares it with null. */
export const setMemoryPersona = (id: number, personaId: number | null) => fetch(`/api/memories/${id}`, send('PATCH', { personaId })).then((r) => json<Memory>(r));
export const suggestMemories = (conversationId: string) => fetch(`/api/conversations/${conversationId}/memory-suggestions`, send('POST')).then((r) => json<{ facts: string[] }>(r));
export const deleteMemory = (id: number) => fetch(`/api/memories/${id}`, send('DELETE')).then((r) => json<void>(r));
export const getUpdate = (force = false) => fetch(`/api/update${force ? '?force=1' : ''}`).then((r) => json<UpdateInfo>(r));
export const downloadUpdate = () => fetch('/api/update/download', send('POST')).then((r) => json<unknown>(r));
export const restartForUpdate = () => fetch('/api/update/restart', send('POST')).then((r) => json<unknown>(r));
export const listTasks = (includeDone: boolean) => fetch('/api/tasks' + (includeDone ? '?includeDone=1' : '')).then((r) => json<Task[]>(r));
export const addTask = (title: string, dueAt: string | null, projectId?: string) => fetch('/api/tasks', send('POST', { title, dueAt, ...(projectId ? { projectId } : {}) })).then((r) => json<Task>(r));
export const setTaskDone = (id: number, done: boolean) => fetch(`/api/tasks/${id}`, send('PATCH', { done })).then((r) => json<Task>(r));
export const deleteTask = (id: number) => fetch(`/api/tasks/${id}`, send('DELETE')).then((r) => json<void>(r));
export const listNotifications = () => fetch('/api/notifications').then((r) => json<AppNotification[]>(r));
export const markAllNotificationsRead = () => fetch('/api/notifications/read-all', send('POST')).then((r) => json<void>(r));
export const listJobs = () => fetch('/api/jobs').then((r) => json<Job[]>(r));
export const createJob = (job: { name: string; prompt: string; schedule: Schedule }) => fetch('/api/jobs', send('POST', job)).then((r) => json<Job>(r));
export const cancelJob = (id: number) => fetch(`/api/jobs/${id}/cancel`, send('POST')).then((r) => json<{ cancelled: true }>(r));
export const generateJobPrompt =(prompt: string) => fetch('/api/jobs/generate', send('POST', { prompt })).then((r) => json<{ prompt: string }>(r));
export const setJobEnabled = (id: number, enabled: boolean) => fetch(`/api/jobs/${id}`, send('PATCH', { enabled })).then((r) => json<Job>(r));
export const deleteJob = (id: number) => fetch(`/api/jobs/${id}`, send('DELETE')).then((r) => json<void>(r));
export const runJob = (id: number) => fetch(`/api/jobs/${id}/run`, send('POST')).then((r) => json<{ started: true }>(r));
export type UsageSummary = {
  today: number; total: number; cap: number;
  byDay: { day: string; cost: number }[]; byModel: { model: string; cost: number; calls: number }[];
  /** This month's caps that are set: the total one first (model null), then one per model. */
  budgets: Budget[];
};
/** Rough cost of a message before it is sent, and why a monthly cap would refuse it. */
export const estimateMessage = (conversationId: string, content: string, model: string, signal?: AbortSignal) =>
  fetch(`/api/conversations/${conversationId}/estimate`, { ...send('POST', { content, model }), signal }).then((r) => json<Estimate>(r));
export const getUsage = (days = 30) => fetch(`/api/usage?days=${days}`).then((r) => json<UsageSummary>(r));

/** Journal des actions de Marion, du plus récent au plus ancien. before = id de la plus ancienne entrée déjà lue. */
export const listActivity = (o: { limit?: number; before?: number; source?: string; kind?: string } = {}) => {
  const p = new URLSearchParams();
  if (o.limit !== undefined) p.set('limit', String(o.limit));
  if (o.before !== undefined) p.set('before', String(o.before));
  if (o.source) p.set('source', o.source);
  if (o.kind) p.set('kind', o.kind);
  return fetch(`/api/activity?${p}`).then((r) => json<ActivityRow[]>(r));
};
export const listJobRuns = (id: number) => fetch(`/api/jobs/${id}/runs`).then((r) => json<Conversation[]>(r));
export const clearJobRuns = () => fetch('/api/jobs/runs', send('DELETE')).then((r) => json<{ deleted: number }>(r));
export const decideTool = (conversationId: string, callId: string, approved: boolean) =>
  fetch(`/api/conversations/${conversationId}/approvals/${encodeURIComponent(callId)}`, send('POST', { approved })).then((r) => json<{ approved: boolean }>(r));
export const toolsOverview = () => fetch('/api/tools/overview').then((r) => json<ToolOverview[]>(r));
export const toolHistory = (name?: string) => fetch('/api/tools/history' + (name ? '?name=' + encodeURIComponent(name) : '')).then((r) => json<ToolHistoryEntry[]>(r));
export const listTools = () => fetch('/api/tools').then((r) => json<{ name: string; description: string }[]>(r));
export const search = (q: string, signal?: AbortSignal) => fetch('/api/search?q=' + encodeURIComponent(q), { signal }).then((r) => json<SearchHit[]>(r));
export const getKnowledge = () => fetch('/api/knowledge').then((r) => json<KnowledgeStatus>(r));
export const listKnowledgeFiles = () => fetch('/api/knowledge/files').then((r) => json<string[]>(r));
export const getDashboard = () => fetch('/api/dashboard').then((r) => json<Dashboard>(r));
export const reindexKnowledge = () => fetch('/api/knowledge/reindex', send('POST')).then((r) => json<IndexResult & { status: KnowledgeStatus }>(r));
export const addKnowledgeFile = (path: string, data: string) =>
  fetch('/api/knowledge/files', send('POST', { path, data })).then((r) => json<{ path: string; dir: string }>(r));
export const clearConversations = () => fetch('/api/conversations', send('DELETE')).then((r) => json<{ deleted: number }>(r));
export const factoryReset = () => fetch('/api/factory-reset', send('POST', { confirm: true })).then((r) => json<{ reset: boolean; safety: Backup }>(r));
export const listBackups = () => fetch('/api/backups').then((r) => json<Backup[]>(r));
export const createBackup = () => fetch('/api/backups', send('POST')).then((r) => json<Backup>(r));
export const restoreBackup = (name: string) => fetch(`/api/backups/${encodeURIComponent(name)}/restore`, send('POST')).then((r) => json<{ restored: string; safety: Backup }>(r));
export const deleteBackup = (name: string) => fetch(`/api/backups/${encodeURIComponent(name)}`, send('DELETE')).then((r) => json<void>(r));
export const getMcpStatus = () => fetch('/api/mcp').then((r) => json<McpStatus[]>(r));
export const listPrompts = () => fetch('/api/prompts').then((r) => json<SavedPrompt[]>(r));
export const generatePrompt = (prompt: string) => fetch('/api/prompts/generate', send('POST', { prompt })).then((r) => json<{ name: string; content: string }>(r));
export const createPrompt = (name: string, content: string) => fetch('/api/prompts', send('POST', { name, content })).then((r) => json<SavedPrompt>(r));
export const updatePrompt = (id: number, name: string, content: string) => fetch(`/api/prompts/${id}`, send('PUT', { name, content })).then((r) => json<SavedPrompt>(r));
export const deletePrompt = (id: number) => fetch(`/api/prompts/${id}`, send('DELETE')).then((r) => json<void>(r));
export type PersonaInput = Omit<Persona, 'id' | 'createdAt'>;
export const listPersonas = () => fetch('/api/personas').then((r) => json<Persona[]>(r));
export const createPersona = (p: PersonaInput) => fetch('/api/personas', send('POST', p)).then((r) => json<Persona>(r));
export const updatePersona = (id: number, p: PersonaInput) => fetch(`/api/personas/${id}`, send('PUT', p)).then((r) => json<Persona>(r));
export const deletePersona = (id: number) => fetch(`/api/personas/${id}`, send('DELETE')).then((r) => json<void>(r));
/** 'knowledge' browses the knowledge base folder instead of the workspace. */
export type FilesRoot = 'workspace' | 'knowledge';
const rootQ = (root: FilesRoot) => (root === 'knowledge' ? '&root=knowledge' : '');
export const listFiles = (dir = '', root: FilesRoot = 'workspace') => fetch('/api/files?dir=' + encodeURIComponent(dir) + rootQ(root)).then((r) => json<WorkspaceEntry[]>(r));
export const fileUrl = (path: string, download = false, root: FilesRoot = 'workspace') => `/api/files/raw?path=${encodeURIComponent(path)}${download ? '&download=1' : ''}${rootQ(root)}`;
export const renameFile = (from: string, to: string, root: FilesRoot = 'workspace') => fetch('/api/files/rename?' + rootQ(root).slice(1), send('POST', { from, to })).then((r) => json<{ path: string }>(r));
export const deleteFile = (path: string, root: FilesRoot = 'workspace') => fetch('/api/files?path=' + encodeURIComponent(path) + rootQ(root), send('DELETE')).then((r) => json<void>(r));
export const getFileText = (path: string) => fetch(fileUrl(path)).then((r) => (r.ok ? r.text() : json<string>(r)));
export const saveFile = (path: string, content: string) => fetch('/api/files/content', send('PUT', { path, content })).then((r) => json<{ path: string }>(r));
export const listProposals = (path?: string) =>
  fetch('/api/proposals' + (path === undefined ? '' : '?path=' + encodeURIComponent(path))).then((r) => json<FileProposal[]>(r));
export const applyProposal = (id: number) => fetch(`/api/proposals/${id}/apply`, send('POST')).then((r) => json<{ path: string }>(r));
export const rejectProposal = (id: number) => fetch(`/api/proposals/${id}`, send('DELETE')).then((r) => json<void>(r));

export const createVoiceSession = (conversationId: string) =>
  fetch('/api/voice/session', send('POST', { conversationId })).then((r) => json<{ token: string; model: string; setup: Record<string, unknown>; expiresInSeconds: number; diagnosticId?: string }>(r));
export const saveVoiceTranscript = (conversationId: string, role: 'user' | 'assistant', text: string) =>
  fetch('/api/voice/transcript', send('POST', { conversationId, role, text })).then((r) => json<{ id: string; createdAt: string }>(r));
export const executeVoiceTool = (conversationId: string, id: string, name: string, args: Record<string, unknown>) =>
  fetch('/api/voice/tool', send('POST', { conversationId, id, name, args })).then((r) => json<{ result: string; isError: boolean }>(r));

export type TelegramPairing = { code: string; expiresAt: string; botUsername: string | null; link: string | null };
export const getTelegram = () => fetch('/api/telegram').then((r) => json<TelegramStatus>(r));
export const createTelegramPairing = () => fetch('/api/telegram/pairing', send('POST')).then((r) => json<TelegramPairing>(r));
export const cancelTelegramPairing = () => fetch('/api/telegram/pairing', send('DELETE')).then((r) => json<void>(r));
export const removeTelegramChat = (chatId: number) => fetch(`/api/telegram/chats/${chatId}`, send('DELETE')).then((r) => json<void>(r));
export const setTelegramChatNotify = (chatId: number, notify: boolean) =>
  fetch(`/api/telegram/chats/${chatId}`, send('PATCH', { notify })).then((r) => json<TelegramChat>(r));


export type ProjectSummary=import('../../server/src/projects.ts').Project&{counts:{conversations:number;tasks:number;documents:number;decisions:number;requirements:number}};
export type ProjectDetail={project:import('../../server/src/projects.ts').Project;conversations:{id:string;title:string|null;model:string;created_at:string;updated_at:string}[];tasks:{id:number;title:string;notes:string;due_at:string|null;done:number;created_at:string;done_at:string|null;project_id:string}[];documents:{id:number;path:string;size:number;mtime:number;created_at:string}[];decisions:{id:number;project_id:string;title:string;description:string;status:'proposed'|'accepted'|'replaced'|'cancelled';source_conversation_id:string|null;source_document_id:number|null;created_at:string;updated_at:string}[];requirements:{id:number;project_id:string;title:string;description:string;priority:'low'|'medium'|'high';status:'proposed'|'in_progress'|'validated'|'blocked';evidence:string;evidence_type:'document'|'task'|'test'|null;evidence_ref:string|null;source_conversation_id:string|null;created_at:string;updated_at:string}[];events:{id:number;project_id:string;kind:string;actor:string;summary:string;entity_type:string|null;entity_id:string|null;created_at:string}[]};
export const listProjects=(archived=false)=>fetch('/api/projects'+(archived?'?archived=1':'')).then(r=>json<ProjectSummary[]>(r));
export const getProject=(id:string)=>fetch('/api/projects/'+encodeURIComponent(id)).then(r=>json<ProjectDetail>(r));
export type ProjectProposal={name:string;description:string;instructions:string;model:string|null;allowedTools:string[]};
export const generateProject=(prompt:string)=>fetch('/api/projects/generate',send('POST',{prompt})).then(r=>json<ProjectProposal>(r));
export const createProject=(p:{name:string;description?:string;instructions?:string;model?:string|null;allowedTools?:string[]})=>fetch('/api/projects',send('POST',p)).then(r=>json<import('../../server/src/projects.ts').Project>(r));
export const updateProject=(id:string,p:Partial<{name:string;description:string;instructions:string;model:string|null;allowedTools:string[];archived:boolean}>)=>fetch('/api/projects/'+encodeURIComponent(id),send('PATCH',p)).then(r=>json<import('../../server/src/projects.ts').Project>(r));
export const archiveProject=(id:string)=>updateProject(id,{archived:true});
export const deleteProject=(id:string)=>fetch('/api/projects/'+encodeURIComponent(id),send('DELETE')).then(r=>json<{deleted:boolean}>(r));
export const linkProjectConversation=(id:string,conversationId:string)=>fetch('/api/projects/'+encodeURIComponent(id)+'/conversations',send('POST',{conversationId})).then(r=>json<unknown>(r));
export const linkProjectTask=(id:string,taskId:number)=>fetch('/api/projects/'+encodeURIComponent(id)+'/tasks',send('POST',{taskId})).then(r=>json<unknown>(r));
export const linkProjectDocument=(id:string,path:string)=>fetch('/api/projects/'+encodeURIComponent(id)+'/documents',send('POST',{path})).then(r=>json<unknown>(r));
export const unlinkProjectDocument=(id:string,fileId:number)=>fetch('/api/projects/'+encodeURIComponent(id)+'/documents/'+fileId,send('DELETE')).then(r=>json<void>(r));
export const createProjectDecision=(id:string,p:{title:string;description?:string;sourceConversationId?:string|null;sourceDocumentId?:number|null})=>fetch('/api/projects/'+encodeURIComponent(id)+'/decisions',send('POST',p)).then(r=>json<unknown>(r));
export const updateProjectDecision=(id:string,decisionId:number,p:{status?:string})=>fetch('/api/projects/'+encodeURIComponent(id)+'/decisions/'+decisionId,send('PATCH',p)).then(r=>json<unknown>(r));
export const createProjectRequirement=(id:string,p:{title:string;description?:string;priority?:string;status?:string;evidence?:string;evidenceType?:string|null;evidenceRef?:string;sourceConversationId?:string|null})=>fetch('/api/projects/'+encodeURIComponent(id)+'/requirements',send('POST',p)).then(r=>json<unknown>(r));
export const updateProjectRequirement=(id:string,requirementId:number,p:{status?:string;evidence?:string;evidenceType?:string|null;evidenceRef?:string})=>fetch('/api/projects/'+encodeURIComponent(id)+'/requirements/'+requirementId,send('PATCH',p)).then(r=>json<unknown>(r));


export type AgentTeamInput = { name: string; description: string; allowedTools: string[]; members: Omit<AgentMember, 'id'>[] };
export type AgentRunDetail = AgentRun & { members: { id: number; memberId: string; memberName: string; role: string; conversationId: string | null; output: string | null; critique: string | null; contractValid: number | null; error: string | null }[] };
export type PersonaBrainstormResult = { synthesis: string; agents: { personaId: number; name: string; conversationId: string; output: string | null; error: string | null }[] };
export const runPersonaBrainstorm = (task: string, personaIds: number[]) =>
  fetch('/api/persona-brainstorm', send('POST', { task, personaIds })).then((r) => json<PersonaBrainstormResult>(r));
export const listAgentTeams = () => fetch('/api/agent-teams').then((r) => json<AgentTeam[]>(r));
export const createAgentTeam = (team: AgentTeamInput) => fetch('/api/agent-teams', send('POST', team)).then((r) => json<AgentTeam>(r));
export const generateAgentTeam = (prompt: string) => fetch('/api/agent-teams/generate', send('POST', { prompt })).then((r) => json<AgentTeamInput>(r));
export const updateAgentTeam = (id: string, team: AgentTeamInput) => fetch(`/api/agent-teams/${id}`, send('PUT', team)).then((r) => json<AgentTeam>(r));
export const deleteAgentTeam = (id: string) => fetch(`/api/agent-teams/${id}`, send('DELETE')).then((r) => json<void>(r));
export const listAgentTools = () => fetch('/api/agent-tools').then((r) => json<{ name: string; description: string }[]>(r));
export const listAgentContracts = () => fetch('/api/agent-contracts').then((r) => json<AgentContract[]>(r));
export const createAgentContract = (name: string, schema: Record<string, unknown>) => fetch('/api/agent-contracts', send('POST', { name, schema })).then((r) => json<AgentContract>(r));
export const simulateAgentRun = (input: { teamId: string; task: string; priority: number; rounds: number }) => fetch('/api/agent-runs/simulate', send('POST', input)).then((r) => json<AgentRun>(r));
export const executeAgentRun = (id: string, approvalHash: string) => fetch(`/api/agent-runs/${id}/execute`, send('POST', { approvalHash })).then((r) => json<AgentRun>(r));
export const cancelAgentRun = (id: string) => fetch(`/api/agent-runs/${id}/cancel`, send('POST')).then((r) => json<AgentRun>(r));
export const listAgentRuns = (limit = 50) => fetch(`/api/agent-runs?limit=${limit}`).then((r) => json<AgentRun[]>(r));
export const getAgentRun = (id: string) => fetch(`/api/agent-runs/${id}`).then((r) => json<AgentRunDetail>(r));

export type AutonomousObjective = import('../../server/src/autonomousObjectives.ts').Objective;
export const listAutonomousObjectives=()=>fetch('/api/autonomous-objectives').then(r=>json<AutonomousObjective[]>(r));
export const getAutonomousObjective=(id:string)=>fetch('/api/autonomous-objectives/'+encodeURIComponent(id)).then(r=>json<AutonomousObjective>(r));
export const createAutonomousObjective=(input:{title:string;goal:string;budget:number})=>fetch('/api/autonomous-objectives',send('POST',input)).then(r=>json<AutonomousObjective>(r));
export const planAutonomousObjective=(id:string)=>fetch('/api/autonomous-objectives/'+encodeURIComponent(id)+'/plan',send('POST')).then(r=>json<AutonomousObjective>(r));
export const approveAutonomousObjective=(id:string)=>fetch('/api/autonomous-objectives/'+encodeURIComponent(id)+'/approve',send('POST')).then(r=>json<AutonomousObjective>(r));
export const resumeAutonomousObjective=(id:string)=>fetch('/api/autonomous-objectives/'+encodeURIComponent(id)+'/resume',send('POST')).then(r=>json<AutonomousObjective>(r));
export const cancelAutonomousObjective=(id:string)=>fetch('/api/autonomous-objectives/'+encodeURIComponent(id)+'/cancel',send('POST')).then(r=>json<AutonomousObjective>(r));

export type SelfImprovementOverview = {
  teams: { id:string; name:string; memberCount:number }[];
  scheduler: { paused:boolean; killSwitch:boolean; dailyBudgetUsd:number; monthlyBudgetUsd:number; dailySpentUsd:number; monthlySpentUsd:number; dailyRemainingUsd:number; monthlyRemainingUsd:number; activeCycles:number; canRun:boolean };
  cycles: { id:string; status:string; hypothesis:string; budgetUsd:number; spentUsd:number; createdAt:string; updatedAt:string; startedAt:string|null; finishedAt:string|null; error:string|null }[];
  objectives: { id:string; cycle_id:string; title:string; description:string; success_criteria_json:string; status:string; created_at:string; updated_at:string }[];
  experiments: { id:string; cycle_id:string; kind:string; status:string; cost_usd:number; created_at:string; updated_at:string }[];
  benchmarks: { id:string; experiment_id:string; suite_id:string; dataset_sha256:string; provider_id:string; model_id:string; baseline_sha256:string; completed_at:string }[];
  evaluations: { id:string; experiment_id:string; passed:number; reason:string; created_at:string }[];
  candidates: { id:string; experiment_id:string; version:string; status:string; kind:string; created_at:string }[];
  deployments: { id:string; candidate_id:string; status:string; version:string; kind:string; deployed_at:string; rolled_back_at:string|null }[];
  metrics: { name:string; value:number; unit:string; samples:number; recordedAt:string }[];
  audit: { id:number; cycleId:string|null; event:string; details:Record<string,unknown>; createdAt:string }[];
};
export const getSelfImprovementOverview = () => fetch('/api/self-improvement/overview').then(r=>json<SelfImprovementOverview>(r));
export const createSelfImprovementCycle = (hypothesis:string,budgetUsd:number) => fetch('/api/self-improvement/cycles',send('POST',{hypothesis,budgetUsd})).then(r=>json<unknown>(r));
export const updateSelfImprovementScheduler = (patch:{paused?:boolean;dailyBudgetUsd?:number;monthlyBudgetUsd?:number}) => fetch('/api/self-improvement/scheduler',send('PATCH',patch)).then(r=>json<unknown>(r));
export const selfImprovementKillSwitch = () => fetch('/api/self-improvement/kill-switch',send('POST')).then(r=>json<unknown>(r));
export const resetSelfImprovementKillSwitch = () => fetch('/api/self-improvement/kill-switch/reset',send('POST')).then(r=>json<unknown>(r));
export const tickSelfImprovementScheduler = () => fetch('/api/self-improvement/scheduler/tick',send('POST')).then(r=>json<{status:'idle'|'blocked'|'processed';reason?:string;cycleId?:string;findings?:number;next?:string}>(r));
export const rollbackSelfImprovementDeployment = (id:string) => fetch('/api/self-improvement/deployments/'+encodeURIComponent(id)+'/rollback',send('POST')).then(r=>json<unknown>(r));

export const adoptSelfImprovementCandidate = (id:string) => fetch('/api/self-improvement/candidates/'+encodeURIComponent(id)+'/adopt',send('POST')).then(r=>json<unknown>(r));
export const proposeSelfImprovementCandidate = (id:string, content:string) => fetch('/api/self-improvement/experiments/'+encodeURIComponent(id)+'/candidates',send('POST',{artifact:{kind:'prompt',payload:{content}}})).then(r=>json<{candidateId:string;version:string;kind:string}>(r));
export const proposeSelfImprovementStrategyCandidate = (id:string, policy:{maxMembers:number;maxArbitrationRounds:number;maxStepsPerAgent:number}) => fetch('/api/self-improvement/experiments/'+encodeURIComponent(id)+'/candidates',send('POST',{artifact:{kind:'strategy',payload:{policy}}})).then(r=>json<{candidateId:string;version:string;kind:string}>(r));
export const proposeSelfImprovementConfigurationCandidate = (id:string, temperature:number) => fetch('/api/self-improvement/experiments/'+encodeURIComponent(id)+'/candidates',send('POST',{artifact:{kind:'configuration',payload:{temperature}}})).then(r=>json<{candidateId:string;version:string;kind:string}>(r));
export const benchmarkSelfImprovementExperiment = (id:string) => fetch('/api/self-improvement/experiments/'+encodeURIComponent(id)+'/benchmark',send('POST')).then(r=>json<{benchmarkId:string;experimentId:string;suiteId:string;datasetSha256:string}>(r));
export const evaluateSelfImprovementExperiment = (id:string) => fetch('/api/self-improvement/experiments/'+encodeURIComponent(id)+'/evaluate',send('POST')).then(r=>json<{evaluationId:string;experimentId:string;passed:boolean;reason:string}>(r));

export const planSelfImprovementObjective = (objectiveId:string,cycleId:string,teamId:string) => fetch('/api/self-improvement/objectives/'+encodeURIComponent(objectiveId)+'/plan',send('POST',{cycleId,teamId})).then(r=>json<{experimentId:string;plan:{title:string;hypothesis:string;kind:string;steps:{title:string;description:string;validation:string}[];risks:string[];requiresSandbox:boolean};teamId:string}>(r));
