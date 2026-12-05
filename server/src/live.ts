import type { DatabaseSync } from 'node:sqlite';
import { buildSystemPrompt } from './agent.ts';
import { addMessage, getConversation, getMessages, renameConversation } from './conversations.ts';
import { getSettings } from './db.ts';
import type { EventBus } from './events.ts';
import type { McpManager } from './mcp.ts';
import { allowedTools, getPersona } from './personas.ts';
import { buildToolset } from './tools/index.ts';
import { memoryContext } from './tools/memory.ts';
import type { LlmClient, ToolDef } from './types.ts';

export const GEMINI_LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const RESULT_LIMIT = 8000;
const HISTORY_LIMIT = 6000;
const VOICE_HINT = "Tu parles à voix haute avec l'utilisatrice : réponds en phrases courtes et naturelles, sans Markdown, sans listes ni emojis.";

/** What the browser side needs: text frames carry JSON, binary frames carry raw PCM16 (16 kHz in, 24 kHz out). */
export type BrowserSocket = {
  send(data: string | Buffer): void;
  close(code?: number, reason?: string): void;
  on(event: 'message', fn: (data: Buffer, isBinary: boolean) => void): void;
  on(event: 'close', fn: () => void): void;
};
export type LiveEvent =
  | { type: 'ready'; model: string }
  | { type: 'transcript'; role: 'user' | 'assistant'; text: string }
  | { type: 'interrupted' } | { type: 'turn_complete' }
  | { type: 'tool'; name: string }
  | { type: 'notice'; message: string }
  | { type: 'error'; message: string };

export type LiveDeps = {
  db: DatabaseSync; client: LlmClient; bus: EventBus; workspaceDir: string; now: () => Date; mcp?: McpManager;
  geminiKey: string; geminiUrl?: string;
};

/** Tools offered by voice: the conversation's, minus disabled ones and those that wait for approval (nothing to click in voice mode). */
export function liveTools(db: DatabaseSync, tools: ToolDef[]): ToolDef[] {
  const s = getSettings(db);
  return tools.filter((t) => !t.confirm && !s.confirmTools.includes(t.name) && !s.disabledTools.includes(t.name));
}

export function startLiveSession(d: LiveDeps, conversationId: string, browser: BrowserSocket): void {
  const emit = (e: LiveEvent) => { try { browser.send(JSON.stringify(e)); } catch { /* browser gone */ } };
  if (!d.geminiKey) { emit({ type: 'error', message: 'GEMINI_API_KEY manquante dans .env : ajoutez-la puis relancez Marion.' }); browser.close(); return; }
  const conv = getConversation(d.db, conversationId)!;
  const settings = getSettings(d.db);
  const model = settings.liveModel;
  const persona = conv.personaId === null ? null : getPersona(d.db, conv.personaId);
  const tools = liveTools(d.db, allowedTools([...buildToolset('interactive'), ...(d.mcp?.tools() ?? [])], persona));
  const ctx = { db: d.db, client: d.client, mode: 'interactive' as const, conversationId, bus: d.bus, workspaceDir: d.workspaceDir, now: d.now };

  const past = getMessages(d.db, conversationId).filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim());
  const history = past.map((m) => `${m.role === 'user' ? 'Utilisatrice' : 'Marion'} : ${m.content}`).join('\n').slice(-HISTORY_LIMIT);
  const lastUser = past.filter((m) => m.role === 'user').at(-1)?.content as string | undefined;

  const upstream = new WebSocket(`${d.geminiUrl ?? GEMINI_LIVE_URL}?key=${encodeURIComponent(d.geminiKey)}`);
  let ready = false, closed = false;
  let userText = '', assistantText = '';
  const toUpstream = (o: object) => { if (upstream.readyState === WebSocket.OPEN) upstream.send(JSON.stringify(o)); };

  const saveTurn = () => {
    const u = userText.trim(), a = assistantText.trim();
    userText = ''; assistantText = '';
    if (u) {
      addMessage(d.db, { conversationId, role: 'user', content: u });
      if (!getConversation(d.db, conversationId)?.title) renameConversation(d.db, conversationId, `🎙 ${u.slice(0, 50)}`);
    }
    if (a) addMessage(d.db, { conversationId, role: 'assistant', content: a });
  };
  const end = () => {
    if (closed) return;
    closed = true;
    saveTurn(); // what was said before hanging up is kept
    try { upstream.close(); } catch { /* already closed */ }
    try { browser.close(); } catch { /* already closed */ }
  };

  upstream.onopen = async () => {
    const extra = [await memoryContext(d.db, lastUser ?? '', d.client), history && `Échanges précédents de cette conversation :\n${history}`, VOICE_HINT];
    toUpstream({ setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ['AUDIO'], speechConfig: { languageCode: 'fr-FR' } },
      systemInstruction: { parts: [{ text: buildSystemPrompt({ settings: persona ? { ...settings, persona: persona.instructions } : settings, now: d.now(), extra }) }] },
      ...(tools.length ? { tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters, behavior: 'BLOCKING' })) }] } : {}),
      inputAudioTranscription: {}, outputAudioTranscription: {},
      contextWindowCompression: { slidingWindow: {} }, // lifts the 15-minute limit of audio sessions
    } });
  };

  upstream.onmessage = async (ev) => {
    const raw = typeof ev.data === 'string' ? ev.data : Buffer.from(await (ev.data as Blob).arrayBuffer()).toString('utf8');
    let m: any;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.setupComplete) { ready = true; emit({ type: 'ready', model }); return; }
    const sc = m.serverContent;
    if (sc) {
      for (const p of sc.modelTurn?.parts ?? []) if (p.inlineData?.data) { try { browser.send(Buffer.from(p.inlineData.data, 'base64')); } catch { /* browser gone */ } }
      if (sc.inputTranscription?.text) { userText += sc.inputTranscription.text; emit({ type: 'transcript', role: 'user', text: sc.inputTranscription.text }); }
      if (sc.outputTranscription?.text) { assistantText += sc.outputTranscription.text; emit({ type: 'transcript', role: 'assistant', text: sc.outputTranscription.text }); }
      if (sc.interrupted) emit({ type: 'interrupted' });
      if (sc.turnComplete) { saveTurn(); emit({ type: 'turn_complete' }); }
    }
    if (m.toolCall?.functionCalls) {
      const functionResponses = [];
      for (const call of m.toolCall.functionCalls as { id: string; name: string; args?: unknown }[]) {
        emit({ type: 'tool', name: call.name });
        const tool = tools.find((t) => t.name === call.name);
        let response: { result: string } | { error: string };
        try {
          if (!tool) throw new Error(`outil inconnu ${call.name}`);
          const r = await tool.run(call.args ?? {}, ctx);
          response = { result: (typeof r === 'string' ? r : JSON.stringify(r) ?? 'null').slice(0, RESULT_LIMIT) };
        } catch (e) { response = { error: e instanceof Error ? e.message : String(e) }; }
        functionResponses.push({ id: call.id, name: call.name, response });
      }
      toUpstream({ toolResponse: { functionResponses } });
    }
    if (m.goAway) emit({ type: 'notice', message: 'La session vocale va bientôt se terminer : relancez-la pour continuer.' });
  };

  upstream.onerror = () => { if (!ready) emit({ type: 'error', message: 'Connexion à Gemini Live impossible.' }); };
  upstream.onclose = (e) => {
    if (!closed && e.code !== 1000) emit({ type: 'error', message: `Gemini Live a fermé la session${e.reason ? ` : ${e.reason.slice(0, 300)}` : ''} (code ${e.code}).` });
    end();
  };

  browser.on('message', (data, isBinary) => {
    if (!ready) return; // audio said before the session is up is dropped
    if (isBinary) { toUpstream({ realtimeInput: { audio: { data: data.toString('base64'), mimeType: 'audio/pcm;rate=16000' } } }); return; }
    try {
      const msg = JSON.parse(data.toString('utf8'));
      if (msg?.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) { userText += msg.text; toUpstream({ realtimeInput: { text: msg.text } }); }
    } catch { /* ignored */ }
  });
  browser.on('close', end);
}
