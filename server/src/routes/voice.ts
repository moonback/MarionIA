import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../app.ts';
import { getConversation, getMessages, addMessage } from '../conversations.ts';
import { getSettings } from '../db.ts';
import { logActivity } from '../activity.ts';
import { memoryContext } from '../tools/memory.ts';
import { buildToolUsageInstructions } from '../toolInstructions.ts';
import { buildToolset } from '../tools/index.ts';
import { allowedTools, getPersona } from '../personas.ts';
import type { ToolCall, ToolDef } from '../types.ts';

const MAX_TRANSCRIPT = 20_000;

function redactGeminiDetail(value: string): string {
  return value
    .replace(/(AIza[0-9A-Za-z_-]{20,})/g, '[REDACTED_API_KEY]')
    .replace(/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]')
    .replace(/("(?:access_token|token|name)"\s*:\s*")[^"]+/gi, '$1[REDACTED]')
    .replace(/(key=)[^&\s]+/gi, '$1[REDACTED]')
    .slice(0, 2000);
}

function geminiSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(geminiSchema);
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(source)) {
    if (key === 'type' && typeof child === 'string') out.type = child.toUpperCase();
    else if (key === 'properties' && child && typeof child === 'object') {
      out.properties = Object.fromEntries(Object.entries(child as Record<string, unknown>).map(([k, v]) => [k, geminiSchema(v)]));
    } else if (key === 'items' || key === 'required' || key === 'enum' || key === 'description' || key === 'format') out[key] = geminiSchema(child);
  }
  return out;
}

function declarations(tools: ToolDef[]) {
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    parameters: geminiSchema(tool.parameters),
  }));
}

export function register(app: FastifyInstance, deps: AppDeps): void {
  const { db, client, bus, workspaceDir, browser } = deps;
  const now = deps.now ?? (() => new Date());

  app.post('/api/voice/session', async (req, reply) => {
    const diagnosticId = req.id;
    const startedAt = Date.now();
    const logContext = { diagnosticId, route: '/api/voice/session' };
    req.log.info(logContext, 'Gemini Live session provisioning started');
    if (!deps.geminiApiKey) {
      req.log.error(logContext, 'Gemini Live provisioning failed: GEMINI_API_KEY is not configured');
      return reply.code(503).send({ error: 'GEMINI_API_KEY absent. Ajoutez-la dans .env puis redémarrez Marion.' });
    }
    const { conversationId } = (req.body ?? {}) as { conversationId?: string };
    if (!conversationId) return reply.code(400).send({ error: 'conversationId requis' });
    const conversation = getConversation(db, conversationId);
    if (!conversation || conversation.kind !== 'chat') return reply.code(404).send({ error: 'Conversation introuvable' });

    const settings = getSettings(db);
    const MODEL = settings.liveVoiceModel;
    const persona = conversation.personaId === null ? null : getPersona(db, conversation.personaId);
    const messages = getMessages(db, conversationId);
    const recentUserText = messages.filter((m) => m.role === 'user')
      .slice(-5).map((m) => typeof m.content === 'string' ? m.content : m.content.map((p) => p.type === 'text' ? p.text : '[image]').join(' ')).join('\n');
    const recentContext = messages.filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-12).map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Marion'} : ${typeof m.content === 'string' ? m.content : m.content.map((p) => p.type === 'text' ? p.text : '[image]').join(' ')}`).join('\n').slice(-9000);
    const memories = await memoryContext(db, recentUserText || 'conversation vocale', client, persona?.id ?? null);
    // Voice exposes only tools that are allowed, enabled and executable without an approval prompt.
    const safeTools = allowedTools(buildToolset('interactive', Boolean(browser)), persona)
      .filter((t) => !settings.disabledTools.includes(t.name))
      .filter((t) => !t.confirm && !settings.confirmTools.includes(t.name));
    const systemInstruction = [
      persona?.instructions ?? settings.persona,
      settings.voiceInstructions,
      buildToolUsageInstructions(safeTools, 'voice'),
      settings.knowledgeDir ? 'Pour toute question sur ses documents, notes ou fichiers, cherche d’abord avec l’outil knowledge_search. '
        + 'À l’oral, cite la source naturellement, par exemple « d’après ta note sur les skills » : ne prononce jamais de numéros entre crochets, '
        + 'de chemins ni d’extensions de fichier, et ne fais pas de liste de sources.' : '',
      memories,
      'Quand l’utilisateur active sa caméra, tu reçois en direct des images de sa webcam : tu peux les décrire et y réagir.',
      recentContext ? 'Historique récent de la conversation :\n' + recentContext : '',
    ].filter(Boolean).join('\n\n');

    // The browser receives a single-use, short-lived Live token, never the long-lived API key.
    // The token is locked to this exact model and setup to prevent configuration escalation.
    const fullSetup = {
      model: `models/${MODEL}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: settings.liveVoiceName } } },
      },
      systemInstruction: { parts: [{ text: systemInstruction }] },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: { automaticActivityDetection: {
        silenceDurationMs: settings.voiceSilenceDurationMs,
        startOfSpeechSensitivity: `START_SENSITIVITY_${settings.voiceStartSensitivity}`,
        endOfSpeechSensitivity: `END_SENSITIVITY_${settings.voiceEndSensitivity}`,
      } },
      ...(safeTools.length ? { tools: [{ functionDeclarations: declarations(safeTools) }] } : {}),
    };
    const setup = fullSetup;
    req.log.info({
      ...logContext,
      model: MODEL,
      setupKeys: Object.keys(setup),
      toolCount: safeTools.length,
      toolNames: safeTools.map((tool) => tool.name),
      hasSystemInstruction: Boolean(systemInstruction),
      recentMessageCount: messages.length,
      elapsedMs: Date.now() - startedAt,
    }, 'Gemini Live setup prepared; sensitive prompt and conversation content omitted');

    const issuedAt = Date.now();
    let tokenResponse: Response;
    try {
      req.log.info({ ...logContext, model: MODEL, endpoint: 'generativelanguage.googleapis.com/v1beta/auth_tokens' }, 'Gemini ephemeral token request started');
      tokenResponse = await fetch('https://generativelanguage.googleapis.com/v1beta/auth_tokens', {
        method: 'POST',
        headers: { 'x-goog-api-key': deps.geminiApiKey, 'content-type': 'application/json' },
        body: JSON.stringify({
          uses: 1,
          expireTime: new Date(issuedAt + 30 * 60_000).toISOString(),
          newSessionExpireTime: new Date(issuedAt + 60_000).toISOString(),
          bidiGenerateContentSetup: setup,
        }),
      });
    } catch (error) {
      req.log.error({
        ...logContext,
        elapsedMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      }, 'Gemini ephemeral token request threw before receiving an HTTP response');
      return reply.code(502).send({ error: 'Impossible de contacter le service de jetons Gemini Live. Consultez les journaux serveur.' });
    }
    req.log.info({
      ...logContext,
      httpStatus: tokenResponse.status,
      ok: tokenResponse.ok,
      elapsedMs: Date.now() - startedAt,
      responseHeaders: {
        contentType: tokenResponse.headers.get('content-type'),
        requestId: tokenResponse.headers.get('x-request-id') ?? tokenResponse.headers.get('x-goog-request-id'),
      },
    }, 'Gemini ephemeral token response received');
    if (!tokenResponse.ok) {
      const detail = await tokenResponse.text().catch(() => '');
      req.log.error({
        ...logContext,
        httpStatus: tokenResponse.status,
        detail: redactGeminiDetail(detail),
        elapsedMs: Date.now() - startedAt,
      }, 'Gemini token provisioning rejected by Google');
      return reply.code(502).send({
        error: `Gemini n’a pas pu créer la session vocale (HTTP ${tokenResponse.status}). Consultez les journaux serveur pour le diagnostic détaillé.`,
        diagnosticId,
      });
    }
    let token: { name?: string };
    try {
      token = await tokenResponse.json() as { name?: string };
    } catch (error) {
      req.log.error({
        ...logContext,
        elapsedMs: Date.now() - startedAt,
        error: error instanceof Error ? error.message : String(error),
      }, 'Gemini token response was not valid JSON');
      return reply.code(502).send({ error: 'Gemini a renvoyé une réponse de jeton illisible.', diagnosticId });
    }
    if (!token.name) {
      req.log.error({ ...logContext, responseKeys: Object.keys(token), elapsedMs: Date.now() - startedAt }, 'Gemini token response did not contain a token name');
      return reply.code(502).send({ error: 'Gemini a renvoyé un jeton de session invalide.', diagnosticId });
    }
    req.log.info({
      ...logContext,
      model: MODEL,
      tokenIssued: true,
      tokenValueLogged: false,
      expiresInSeconds: 1800,
      elapsedMs: Date.now() - startedAt,
    }, 'Gemini ephemeral token provisioned successfully');
    return { token: token.name, setup, model: MODEL, expiresInSeconds: 1800, diagnosticId };
  });

  app.post('/api/voice/transcript', async (req, reply) => {
    const body = (req.body ?? {}) as { conversationId?: unknown; role?: unknown; text?: unknown };
    if (typeof body.conversationId !== 'string' || typeof body.text !== 'string'
      || (body.role !== 'user' && body.role !== 'assistant') || !body.text.trim() || body.text.length > MAX_TRANSCRIPT)
      return reply.code(400).send({ error: 'Transcription invalide' });
    const conversation = getConversation(db, body.conversationId);
    if (!conversation || conversation.kind !== 'chat') return reply.code(404).send({ error: 'Conversation introuvable' });
    const message = addMessage(db, { conversationId: conversation.id, role: body.role, content: body.text.trim() });
    return { id: message.id, createdAt: message.createdAt };
  });

  app.post('/api/voice/tool', async (req, reply) => {
    const body = (req.body ?? {}) as { conversationId?: unknown; id?: unknown; name?: unknown; args?: unknown };
    if (typeof body.conversationId !== 'string' || typeof body.id !== 'string' || typeof body.name !== 'string'
      || !body.args || typeof body.args !== 'object' || Array.isArray(body.args))
      return reply.code(400).send({ error: 'Appel d’outil invalide' });
    const conversation = getConversation(db, body.conversationId);
    if (!conversation || conversation.kind !== 'chat') return reply.code(404).send({ error: 'Conversation introuvable' });
    const settings = getSettings(db);
    const persona = conversation.personaId === null ? null : getPersona(db, conversation.personaId);
    const tool = allowedTools(buildToolset('interactive', Boolean(browser)), persona).find((t) => t.name === body.name);
    if (!tool || tool.confirm || settings.confirmTools.includes(tool.name) || settings.disabledTools.includes(tool.name))
      return reply.code(403).send({ error: 'Cet outil est indisponible en mode vocal car il nécessite une validation ou est désactivé.' });

    const args = body.args as Record<string, unknown>;
    const call: ToolCall = { id: body.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(args) } };
    addMessage(db, { conversationId: conversation.id, role: 'assistant', content: '', toolCalls: [call] });
    let result: string;
    let isError = false;
    const started = Date.now();
    try {
      const value = await tool.run(args, {
        db, client, mode: 'interactive', conversationId: conversation.id, bus, workspaceDir, now, ...(browser ? { browser } : {}),
      });
      result = typeof value === 'string' ? value : JSON.stringify(value) ?? 'null';
    } catch (error) {
      isError = true;
      result = error instanceof Error ? error.message : String(error);
    }
    result = result.slice(0, 20_000);
    addMessage(db, { conversationId: conversation.id, role: 'tool', content: result, toolCallId: call.id });
    logActivity(db, { conversationId: conversation.id, kind: 'tool', name: tool.name, status: isError ? 'error' : 'ok', durationMs: Date.now() - started,
      input: args, output: result, source: 'voix' });
    return { result, isError };
  });
}
