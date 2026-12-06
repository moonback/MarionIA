import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';
import type { AgentEvent } from '../../../server/src/types.ts';

type SetupResponse = { token: string; setup: Record<string, unknown>; diagnosticId?: string };
type Role = 'user' | 'assistant';

const resample = (input: Float32Array, from: number, to: number) => {
  if (from === to) return input;
  const output = new Float32Array(Math.max(1, Math.round(input.length * to / from)));
  for (let i = 0; i < output.length; i++) {
    const p = i * from / to, a = Math.floor(p), b = Math.min(a + 1, input.length - 1), f = p - a;
    output[i] = input[a] * (1 - f) + input[b] * f;
  }
  return output;
};
const encodePcm = (samples: Float32Array) => {
  const bytes = new Uint8Array(samples.length * 2), view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  return btoa(binary);
};
const decodePcm = (data: string) => {
  const raw = atob(data), bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0)), view = new DataView(bytes.buffer);
  const out = new Float32Array(Math.floor(bytes.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = view.getInt16(i * 2, true) / 32768;
  return out;
};

const blobToBase64 = async (blob: Blob) => {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
  return btoa(binary);
};

const parseWebSocketMessage = async (data: unknown): Promise<any> => {
  let payload: string;
  if (typeof data === 'string') payload = data;
  else if (data instanceof Blob) payload = await data.text();
  else if (data instanceof ArrayBuffer) payload = new TextDecoder().decode(data);
  else if (ArrayBuffer.isView(data)) payload = new TextDecoder().decode(data as ArrayBufferView);
  else throw new Error(`Format de message WebSocket non pris en charge : ${Object.prototype.toString.call(data)}`);
  return JSON.parse(payload);
};

const redactDiagnosticText = (value: string) => value
  .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_API_KEY]')
  .replace(/(Bearer\s+)[^\s"']+/gi, '$1[REDACTED]')
  .replace(/([?&]access_token=)[^&\s]+/gi, '$1[REDACTED]')
  .replace(/("(?:access_token|token)"\s*:\s*")[^"]+/gi, '$1[REDACTED]')
  .slice(0, 1000);

export type LiveVoiceStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'error';

export function useLiveVoice({ conversationId, onTranscript, onOpenBrowser, onToolEvent }: { conversationId: string; onTranscript(role: Role, text: string): void; onToolEvent?(event: Extract<AgentEvent, { type: 'tool_call' | 'tool_result' }>): void; onOpenBrowser?(tab: { id: string; url: string; title: string }): void }) {
  const [status, setStatus] = useState<LiveVoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const media = useRef<MediaStream | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const processor = useRef<ScriptProcessorNode | null>(null);
  const mic = useRef<MediaStreamAudioSourceNode | null>(null);
  const sources = useRef(new Set<AudioBufferSourceNode>());
  const playAt = useRef(0);
  const inputTranscript = useRef('');
  const outputTranscript = useRef('');
  const audioChunkCount = useRef(0);
  const firstOutputTranscriptLogged = useRef(false);
  const firstAudioLogged = useRef(false);
  const stopping = useRef(false);
  const messageHandler = useRef<((event: MessageEvent) => void) | null>(null);
  const rejectPendingSetup = useRef<((error: Error) => void) | null>(null);
  const onOpenBrowserRef = useRef(onOpenBrowser);
  onOpenBrowserRef.current = onOpenBrowser;
  const camera = useRef<MediaStream | null>(null);
  const cameraTimer = useRef<number | null>(null);
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  // Conversation où la session a démarré : outils et transcriptions y restent rattachés, même si l'utilisatrice navigue.
  const [sessionConversationId, setSessionConversationId] = useState<string | null>(null);

  /** Arrête l'envoi des images de la webcam (le flux est libéré). */
  const stopCamera = useCallback(() => {
    if (cameraTimer.current !== null) { window.clearInterval(cameraTimer.current); cameraTimer.current = null; }
    camera.current?.getTracks().forEach((t) => t.stop());
    camera.current = null;
    setCameraStream(null);
  }, []);

  /** Envoie une image JPEG par seconde à la session en cours, tant que la caméra est active. */
  const startCamera = useCallback(async () => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || camera.current) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 } } });
    } catch (e) {
      setError((e as Error).name === 'NotAllowedError' ? 'Accès à la webcam refusé : autorise la caméra pour Marion.' : 'Webcam indisponible.');
      return;
    }
    if (socket.current !== ws || ws.readyState !== WebSocket.OPEN) { stream.getTracks().forEach((t) => t.stop()); return; }
    const video = document.createElement('video');
    video.srcObject = stream; video.muted = true; video.playsInline = true;
    await video.play().catch(() => {});
    const canvas = document.createElement('canvas');
    camera.current = stream;
    setCameraStream(stream);
    stream.getVideoTracks()[0]?.addEventListener('ended', stopCamera);
    cameraTimer.current = window.setInterval(() => {
      if (!video.videoWidth || socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
      const scale = Math.min(1, 640 / video.videoWidth);
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob((blob) => {
        if (!blob || socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        void blobToBase64(blob).then((data) => {
          if (socket.current === ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ realtimeInput: { video: { mimeType: 'image/jpeg', data } } }));
        }).catch(() => { /* one frame lost: the next one follows in a second */ });
      }, 'image/jpeg', 0.7);
    }, 1000);
  }, [stopCamera]);

  const stop = useCallback(() => {
    if (stopping.current) return;
    stopping.current = true;
    stopCamera();

    // Stop producing audio before touching the transport. ScriptProcessor callbacks
    // can still run briefly after disconnect(), so they also check the socket state.
    if (processor.current) {
      processor.current.onaudioprocess = null;
      processor.current.disconnect();
      processor.current = null;
    }
    mic.current?.disconnect(); mic.current = null;

    rejectPendingSetup.current?.(new Error('Session vocale arrêtée.'));
    rejectPendingSetup.current = null;
    const ws = socket.current;
    socket.current = null;
    if (ws) {
      if (messageHandler.current) ws.removeEventListener('message', messageHandler.current);
      messageHandler.current = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      // send() is only legal while OPEN. In CLOSING/CLOSED, even a guarded
      // audioStreamEnd can trigger browser console errors.
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })); } catch { /* socket raced with close */ }
        ws.close(1000, 'Stopped');
      } else if (ws.readyState === WebSocket.CONNECTING) {
        ws.close(1000, 'Stopped');
      }
    }
    media.current?.getTracks().forEach((t) => t.stop()); media.current = null;
    for (const source of sources.current) { try { source.stop(); } catch {} }
    sources.current.clear();
    const ctx = audio.current; audio.current = null;
    if (ctx && ctx.state !== 'closed') void ctx.close();
    setStatus('idle');
    setError(null);
    setSessionConversationId(null);
  }, []);

  const start = useCallback(async () => {
    if (status !== 'idle' && status !== 'error') return;
    stopping.current = false; setError(null); setStatus('connecting'); setSessionConversationId(conversationId);
    inputTranscript.current = ''; outputTranscript.current = '';
    audioChunkCount.current = 0;
    firstOutputTranscriptLogged.current = false;
    firstAudioLogged.current = false;
    const diagnosticId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `voice-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    const startedAt = performance.now();
    const log = (event: string, details: Record<string, unknown> = {}) => {
      // Never log credentials, audio payloads, transcripts, prompts or tool arguments.
      const elapsedMs = Math.round(performance.now() - startedAt);
      console.info('[MarionIA][GeminiLive]', { diagnosticId, elapsedMs, event, ...details });
      window.marionDiagnostics?.write({ diagnosticId, elapsedMs, event, details });
    };
    const warn = (event: string, details: Record<string, unknown> = {}) => {
      const elapsedMs = Math.round(performance.now() - startedAt);
      console.warn('[MarionIA][GeminiLive]', { diagnosticId, elapsedMs, event, ...details });
      window.marionDiagnostics?.write({ diagnosticId, elapsedMs, event, details });
    };
    const errorLog = (event: string, details: Record<string, unknown> = {}) => {
      const elapsedMs = Math.round(performance.now() - startedAt);
      console.error('[MarionIA][GeminiLive]', { diagnosticId, elapsedMs, event, ...details });
      window.marionDiagnostics?.write({ diagnosticId, elapsedMs, event, details });
    };
    log('session.start');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone indisponible dans ce navigateur.');
      const ctx = new AudioContext(); audio.current = ctx;
      log('audio_context.created', { sampleRate: ctx.sampleRate, state: ctx.state });
      await ctx.resume();
      log('audio_context.resumed', { sampleRate: ctx.sampleRate, state: ctx.state });
      log('token.request.start');
      const session = await api.createVoiceSession(conversationId) as SetupResponse;
      log('token.request.success', { model: session.setup?.model ?? 'unknown', setupKeys: Object.keys(session.setup ?? {}), serverDiagnosticId: session.diagnosticId ?? null });
      log('microphone.request.start');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      log('microphone.acquired', {
        tracks: stream.getAudioTracks().map((track) => ({
          state: track.readyState,
          enabled: track.enabled,
          settings: (() => { const s = track.getSettings(); return { sampleRate: s.sampleRate, channelCount: s.channelCount, echoCancellation: s.echoCancellation, noiseSuppression: s.noiseSuppression, autoGainControl: s.autoGainControl }; })(),
        })),
      });
      if (stopping.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      media.current = stream;
      const url = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(session.token);
      log('websocket.connect.start', { endpoint: 'generativelanguage.googleapis.com', apiVersion: 'v1beta', method: 'BidiGenerateContentConstrained' });
      const ws = new WebSocket(url); ws.binaryType = 'arraybuffer'; socket.current = ws;

      const ready = new Promise<void>((resolve, reject) => {
        let settled = false;
        let setupCompleted = false;
        const finish = (error?: Error) => {
          if (settled) return;
          settled = true;
          rejectPendingSetup.current = null;
          window.clearTimeout(timeout);
          if (error) {
            errorLog('setup.failed', { message: redactDiagnosticText(error.message), readyState: ws.readyState });
            reject(error);
          } else {
            setupCompleted = true;
            ws.onmessage = null;
            log('setup.complete');
            resolve();
          }
        };
        const timeout = window.setTimeout(() => {
          warn('setup.timeout', { timeoutMs: 15_000, readyState: ws.readyState });
          finish(new Error('Délai dépassé pendant la connexion à Gemini Live.'));
        }, 15_000);
        rejectPendingSetup.current = (error) => finish(error);
        ws.onopen = () => {
          log('websocket.open', { readyState: ws.readyState, protocol: ws.protocol || null, extensions: ws.extensions || null });
          if (ws.readyState !== WebSocket.OPEN) return finish(new Error('La connexion Gemini Live a été fermée avant l’initialisation.'));
          try {
            ws.send(JSON.stringify({ setup: session.setup }));
            log('setup.sent', { model: session.setup?.model ?? 'unknown', setupKeys: Object.keys(session.setup ?? {}) });
          } catch (e) {
            errorLog('setup.send.failed', { message: redactDiagnosticText(e instanceof Error ? e.message : String(e)) });
            finish(new Error('Impossible d’initialiser la session Gemini Live.'));
          }
        };
        ws.onerror = (event) => {
          errorLog('websocket.error', { eventType: event.type, readyState: ws.readyState });
          finish(new Error('Connexion Gemini Live impossible.'));
        };
        ws.onmessage = async (event) => {
          try {
            const message = await parseWebSocketMessage(event.data);
            log('websocket.message', {
              topLevelKeys: Object.keys(message),
              serverContentKeys: message.serverContent ? Object.keys(message.serverContent) : [],
              setupComplete: Boolean(message.setupComplete),
              hasError: Boolean(message.error),
              hasToolCall: Boolean(message.toolCall),
            });
            if (message.error) {
              const geminiError = message.error;
              errorLog('gemini.error', {
                code: geminiError.code ?? null,
                status: geminiError.status ?? null,
                message: typeof geminiError.message === 'string' ? redactDiagnosticText(geminiError.message) : 'Gemini returned an error without a message',
              });
            }
            if (message.setupComplete) finish();
          } catch (e) {
            warn('websocket.message.parse_failed', { message: e instanceof Error ? e.message : String(e) });
          }
        };
        ws.onclose = (event) => {
          const detail = event.reason?.trim();
          const diagnostic = `code ${event.code}${detail ? ` — ${detail}` : ''}`;
          errorLog('websocket.closed', { phase: setupCompleted ? 'after_setup' : 'during_setup', code: event.code, reason: detail ? redactDiagnosticText(detail) : null, wasClean: event.wasClean, readyState: ws.readyState, bufferedAmount: ws.bufferedAmount });
          if (!setupCompleted) finish(new Error(`Connexion Gemini Live fermée pendant l’initialisation (${diagnostic}).`));
          if (!stopping.current) {
            stop();
            setStatus('error');
            setError(setupCompleted
              ? `Session vocale interrompue (${diagnostic}).`
              : `Connexion Gemini Live fermée pendant l’initialisation (${diagnostic}).`);
          }
        };
      });

      const handleMessage = async (event: MessageEvent) => {
        let msg: any;
        try { msg = await parseWebSocketMessage(event.data); } catch (e) {
          warn('websocket.message.parse_failed.after_setup', { message: e instanceof Error ? e.message : String(e) });
          return;
        }
        log('websocket.message.received', {
          topLevelKeys: Object.keys(msg),
          serverContentKeys: msg.serverContent ? Object.keys(msg.serverContent) : [],
          hasToolCall: Boolean(msg.toolCall),
          hasGoAway: Boolean(msg.goAway),
          hasError: Boolean(msg.error),
        });
        if (msg.error) {
          errorLog('gemini.error.after_setup', {
            code: msg.error.code ?? null,
            status: msg.error.status ?? null,
            message: typeof msg.error.message === 'string' ? redactDiagnosticText(msg.error.message) : 'Gemini returned an error without a message',
          });
        }
        const content = msg.serverContent;
        if (content?.modelTurn?.parts) {
          log('gemini.model_turn.parts', {
            partCount: content.modelTurn.parts.length,
            parts: content.modelTurn.parts.map((part: any) => ({
              keys: Object.keys(part),
              textLength: typeof part.text === 'string' ? part.text.length : null,
              functionCall: part.functionCall ? {
                name: typeof part.functionCall.name === 'string' ? part.functionCall.name : 'unknown',
                argumentKeys: part.functionCall.args && typeof part.functionCall.args === 'object' ? Object.keys(part.functionCall.args) : [],
              } : null,
              inlineData: part.inlineData ? { mimeType: part.inlineData.mimeType ?? null, dataLength: typeof part.inlineData.data === 'string' ? part.inlineData.data.length : null } : null,
            })),
          });
        }
        if (content?.interrupted) {
          for (const source of sources.current) { try { source.stop(); } catch {} }
          sources.current.clear(); playAt.current = audio.current?.currentTime ?? 0; setStatus('listening');
        }
        if (content?.inputTranscription?.text) inputTranscript.current += content.inputTranscription.text;
        if (content?.outputTranscription?.text) {
          outputTranscript.current += content.outputTranscription.text;
          if (!firstOutputTranscriptLogged.current) {
            firstOutputTranscriptLogged.current = true;
            log('audio_diagnostic.first_output_transcription', { textLength: content.outputTranscription.text.length });
          }
        }
        for (const part of content?.modelTurn?.parts ?? []) {
          if (!part.inlineData?.data || !audio.current) continue;
          const samples = decodePcm(part.inlineData.data);
          const buffer = audio.current.createBuffer(1, samples.length, 24_000);
          buffer.copyToChannel(samples, 0);
          const source = audio.current.createBufferSource();
          source.buffer = buffer; source.connect(audio.current.destination);
          source.onended = () => sources.current.delete(source);
          const at = Math.max(audio.current.currentTime, playAt.current);
          const queueAheadMs = Math.max(0, at - audio.current.currentTime) * 1000;
          audioChunkCount.current += 1;
          if (!firstAudioLogged.current || audioChunkCount.current <= 3 || audioChunkCount.current % 20 === 0) {
            const firstChunk = !firstAudioLogged.current;
            firstAudioLogged.current = true;
            log(firstChunk ? 'audio_diagnostic.first_audio_chunk' : 'audio_diagnostic.audio_chunk', {
              chunk: audioChunkCount.current,
              durationMs: Math.round(buffer.duration * 1000),
              queueAheadMs: Math.round(queueAheadMs),
              audioContextTime: Math.round(audio.current.currentTime * 1000),
            });
          }
          source.start(at); playAt.current = at + buffer.duration;
          sources.current.add(source); setStatus('speaking');
        }
        if (content?.turnComplete) {
          const user = inputTranscript.current.trim(), assistant = outputTranscript.current.trim();
          inputTranscript.current = ''; outputTranscript.current = '';
          log('audio_diagnostic.turn_complete', {
            audioChunksReceived: audioChunkCount.current,
            queuedAudioMs: audio.current ? Math.max(0, playAt.current - audio.current.currentTime) * 1000 : 0,
          });
          // Saved first, then announced: the open chat reloads from the server and finds the turn.
          void (async () => {
            try {
              if (user) await api.saveVoiceTranscript(conversationId, 'user', user);
              if (assistant) await api.saveVoiceTranscript(conversationId, 'assistant', assistant);
            } catch { /* not saved: the turn was still spoken */ }
            if (user) onTranscript('user', user);
            if (assistant) onTranscript('assistant', assistant);
          })();
          setStatus('listening');
        }
        if (msg.toolCall?.functionCalls?.length) {
          log('gemini.tool_call.received', {
            functionCallCount: msg.toolCall.functionCalls.length,
            functionCalls: msg.toolCall.functionCalls.map((call: { id?: string; name?: string }) => ({
              id: call.id ?? null,
              name: call.name ?? 'unknown',
            })),
          });
          void (async () => {
            const utterance = inputTranscript.current.trim();
            inputTranscript.current = '';
            if (utterance) {
              await api.saveVoiceTranscript(conversationId, 'user', utterance);
              onTranscript('user', utterance);
            }
            const functionResponses = [];
            for (const call of msg.toolCall.functionCalls) {
              onToolEvent?.({ type: 'tool_call', id: call.id, name: call.name, args: call.args ?? {} });
              try {
                const result = await api.executeVoiceTool(conversationId, call.id, call.name, call.args ?? {});
                onToolEvent?.({ type: 'tool_result', id: call.id, name: call.name, result: result.result, isError: result.isError });
                if (call.name === 'browser_open' && typeof result.result === 'string') {
                  try {
                    const opened = JSON.parse(result.result)?.tab;
                    if (typeof opened?.id === 'string') onOpenBrowserRef.current?.({ id: opened.id, url: String(opened.url ?? ''), title: String(opened.title ?? '') });
                  } catch { /* malformed tool output: keep the tool response, but do not open the panel */ }
                }
                functionResponses.push({ id: call.id, name: call.name, response: { result: result.result } });
              } catch (e) {
                const error = `Erreur outil : ${(e as Error).message}`;
                onToolEvent?.({ type: 'tool_result', id: call.id, name: call.name, result: error, isError: true });
                functionResponses.push({ id: call.id, name: call.name, response: { result: error } });
              }
            }
            if (ws.readyState === WebSocket.OPEN) {
              const responseSummary = functionResponses.map((response) => ({
                id: response.id ?? null,
                name: response.name ?? 'unknown',
              }));
              log('tool_response.send.start', {
                functionResponseCount: functionResponses.length,
                functionResponses: responseSummary,
              });
              try {
                ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
                log('tool_response.sent', {
                  functionResponseCount: functionResponses.length,
                  functionResponses: responseSummary,
                  bufferedAmount: ws.bufferedAmount,
                });
              } catch (e) {
                errorLog('tool_response.send.failed', {
                  functionResponseCount: functionResponses.length,
                  functionResponses: responseSummary,
                  message: redactDiagnosticText(e instanceof Error ? e.message : String(e)),
                  readyState: ws.readyState,
                });
              }
            } else {
              warn('tool_response.send.skipped', {
                functionResponseCount: functionResponses.length,
                readyState: ws.readyState,
              });
            }
          })();
        }
        if (msg.goAway) {
          warn('gemini.go_away', { details: Object.keys(msg.goAway ?? {}) });
          setError('Gemini va fermer cette session. Arrêtez puis relancez le mode vocal.');
        }
        if (msg.error) {
          stop();
          setStatus('error');
          setError(msg.error.message ?? 'Erreur Gemini Live.');
        }
      };
      messageHandler.current = handleMessage;
      ws.addEventListener('message', handleMessage);

      await ready;
      if (stopping.current) {
        warn('session.stopped.before_audio_start');
        return;
      }
      log('audio_stream.start', { inputSampleRate: ctx.sampleRate, targetSampleRate: 16_000, processorBufferSize: 2048 });
      const input = ctx.createMediaStreamSource(stream), processorNode = ctx.createScriptProcessor(2048, 1, 1);
      mic.current = input; processor.current = processorNode;
      processorNode.onaudioprocess = (event) => {
        // Keep the output silent even after shutdown; never send on a closing socket.
        event.outputBuffer.getChannelData(0).fill(0);
        if (stopping.current || socket.current !== ws || ws.readyState !== WebSocket.OPEN) return;
        const samples = resample(event.inputBuffer.getChannelData(0), ctx.sampleRate, 16_000);
        try {
          if (ws.readyState === WebSocket.OPEN && !stopping.current) {
            ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: encodePcm(samples) } } }));
          }
        } catch {
          // A close can race with the readyState check; onclose performs cleanup.
        }
      };
      input.connect(processorNode); processorNode.connect(ctx.destination);
      setStatus('listening');
      log('session.ready');
    } catch (e) {
      errorLog('session.failed', { message: redactDiagnosticText(e instanceof Error ? e.message : String(e)) });
      stop(); setStatus('error'); setError(e instanceof Error ? e.message : String(e));
    }
  }, [conversationId, onTranscript, onToolEvent, status, stop]);

  useEffect(() => () => stop(), [stop]);
  return { status, error, start, stop, cameraStream, startCamera, stopCamera, sessionConversationId };
}
