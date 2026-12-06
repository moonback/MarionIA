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
import type { Variants } from '../../server/src/variants.ts';
import type { SavedPrompt } from '../../server/src/routes/prompts.ts';
import type { Persona } from '../../server/src/personas.ts';
import type { FileProposal, WorkspaceEntry } from '../../server/src/routes/files.ts';
import type { ToolHistoryEntry, ToolOverview } from '../../server/src/routes/settings.ts';
import type { TelegramStatus } from '../../server/src/telegram/index.ts';
import type { TelegramChat } from '../../server/src/types.ts';
import type { Dashboard } from '../../server/src/routes/dashboard.ts';
import type { ActivityRow } from '../../server/src/activity.ts';
import type { UpdateInfo } from '../../server/src/update.ts';
import type { SkillFileEntry, SkillInfo } from '../../server/src/skills.ts';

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
export const createConversation = (model?: string) =>
  fetch('/api/conversations', send('POST', model ? { model } : {})).then((r) => json<Conversation>(r));
export const getConversation = (id: string) =>
  fetch(`/api/conversations/${id}`).then((r) => json<{ conversation: Conversation; messages: StoredMessage[]; variants: Variants }>(r));
export const showVariant = (id: string, n: number) =>
  fetch(`/api/conversations/${id}/variants/${n}`, send('POST')).then((r) => json<{ messages: StoredMessage[]; variants: Variants }>(r));
export const branchConversation = (id: string, turn: number) =>
  fetch(`/api/conversations/${id}/branch`, send('POST', { turn })).then((r) => json<Conversation>(r));
export type ConversationPatch = { title?: string; pinned?: boolean; archived?: boolean; personaId?: number | null; folder?: string | null; label?: Label | null };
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
export const addTask = (title: string, dueAt: string | null) => fetch('/api/tasks', send('POST', { title, dueAt })).then((r) => json<Task>(r));
export const setTaskDone = (id: number, done: boolean) => fetch(`/api/tasks/${id}`, send('PATCH', { done })).then((r) => json<Task>(r));
export const deleteTask = (id: number) => fetch(`/api/tasks/${id}`, send('DELETE')).then((r) => json<void>(r));
export const listNotifications = () => fetch('/api/notifications').then((r) => json<AppNotification[]>(r));
export const markAllNotificationsRead = () => fetch('/api/notifications/read-all', send('POST')).then((r) => json<void>(r));
export const listJobs = () => fetch('/api/jobs').then((r) => json<Job[]>(r));
export const createJob = (job: { name: string; prompt: string; schedule: Schedule }) => fetch('/api/jobs', send('POST', job)).then((r) => json<Job>(r));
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
export const listBackups = () => fetch('/api/backups').then((r) => json<Backup[]>(r));
export const createBackup = () => fetch('/api/backups', send('POST')).then((r) => json<Backup>(r));
export const restoreBackup = (name: string) => fetch(`/api/backups/${encodeURIComponent(name)}/restore`, send('POST')).then((r) => json<{ restored: string; safety: Backup }>(r));
export const deleteBackup = (name: string) => fetch(`/api/backups/${encodeURIComponent(name)}`, send('DELETE')).then((r) => json<void>(r));
export const getMcpStatus = () => fetch('/api/mcp').then((r) => json<McpStatus[]>(r));
export const listPrompts = () => fetch('/api/prompts').then((r) => json<SavedPrompt[]>(r));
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

export const listSkills = () => fetch('/api/skills').then((r) => json<SkillInfo[]>(r));
export const getSkill = (name: string) => fetch(`/api/skills/${encodeURIComponent(name)}`).then((r) => json<SkillInfo & { instructions: string }>(r));
export const setSkillEnabled = (name: string, enabled: boolean) => fetch(`/api/skills/${encodeURIComponent(name)}/${enabled ? 'enable' : 'disable'}`, send('POST')).then((r) => json<{ enabled: boolean }>(r));
export const validateSkill = (name: string) => fetch(`/api/skills/${encodeURIComponent(name)}/validate`, send('POST')).then((r) => json<{ valid: boolean; errors: string[]; metadata?: SkillInfo['metadata'] }>(r));

export const createSkill = (input: { name: string; description: string; instructions: string }) => fetch('/api/skills', send('POST', input)).then((r) => json<{ skill: SkillInfo }>(r));
export const updateSkill = (name: string, input: { description: string; instructions: string; metadata?: { license?: string | null; compatibility?: string | null; allowedTools?: string[] | string | null; argumentHint?: string | null; userInvocable?: boolean; disableModelInvocation?: boolean; paths?: string[] | null } }) => fetch(`/api/skills/${encodeURIComponent(name)}`, send('PUT', input)).then((r) => json<{ skill: SkillInfo }>(r));
export const listSkillFiles = (name: string, directory = '') => fetch(`/api/skills/${encodeURIComponent(name)}/files?${new URLSearchParams({ directory })}`).then((r) => json<SkillFileEntry[]>(r));
export const getSkillFile = (name: string, file: string) => fetch(`/api/skills/${encodeURIComponent(name)}/file?${new URLSearchParams({ path: file })}`).then((r) => json<{ path: string; content: string }>(r));
export const saveSkillFile = (name: string, file: string, content: string) => fetch(`/api/skills/${encodeURIComponent(name)}/file`, send('PUT', { path: file, content })).then((r) => json<{ saved: boolean }>(r));
export const deleteSkillFile = (name: string, file: string) => fetch(`/api/skills/${encodeURIComponent(name)}/file?${new URLSearchParams({ path: file })}`, send('DELETE')).then((r) => json<void>(r));
export const importSkill = (url: string) => fetch('/api/skills/import', send('POST', { url })).then((r) => json<{ skill: SkillInfo; files: number; source: string }>(r));
export const importSkillZip = (file: File) => fetch('/api/skills/import-zip', { method: 'POST', headers: { 'content-type': 'application/zip' }, body: file }).then((r) => json<{ skill: SkillInfo; files: number; source: string }>(r));

export const removeSkill = (name: string) => fetch(`/api/skills/${encodeURIComponent(name)}`, send('DELETE')).then((r) => json<void>(r));
