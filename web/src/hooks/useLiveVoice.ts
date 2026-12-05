import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';

type SetupResponse = { token: string; setup: Record<string, unknown> };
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

export type LiveVoiceStatus = 'idle' | 'connecting' | 'listening' | 'speaking' | 'error';

export function useLiveVoice({ conversationId, onTranscript }: { conversationId: string; onTranscript(role: Role, text: string): void }) {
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
  const stopping = useRef(false);

  const stop = useCallback(() => {
    stopping.current = true;
    try { socket.current?.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })); } catch {}
    socket.current?.close(1000, 'Stopped');
    socket.current = null;
    processor.current?.disconnect(); processor.current = null;
    mic.current?.disconnect(); mic.current = null;
    media.current?.getTracks().forEach((t) => t.stop()); media.current = null;
    for (const source of sources.current) { try { source.stop(); } catch {} }
    sources.current.clear();
    const ctx = audio.current; audio.current = null;
    if (ctx && ctx.state !== 'closed') void ctx.close();
    setStatus('idle');
    setError(null);
  }, []);

  const start = useCallback(async () => {
    if (status !== 'idle' && status !== 'error') return;
    stopping.current = false; setError(null); setStatus('connecting');
    inputTranscript.current = ''; outputTranscript.current = '';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone indisponible dans ce navigateur.');
      const ctx = new AudioContext(); audio.current = ctx;
      await ctx.resume();
      const session = await api.createVoiceSession(conversationId) as SetupResponse;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (stopping.current) { stream.getTracks().forEach((t) => t.stop()); return; }
      media.current = stream;
      const url = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?access_token=' + encodeURIComponent(session.token);
      const ws = new WebSocket(url); socket.current = ws;

      const ready = new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('Délai dépassé pendant la connexion à Gemini Live.')), 15_000);
        ws.onopen = () => ws.send(JSON.stringify({ setup: session.setup }));
        ws.onerror = () => { window.clearTimeout(timeout); reject(new Error('Connexion Gemini Live impossible.')); };
        ws.onmessage = (event) => {
          try { if (JSON.parse(String(event.data)).setupComplete) { window.clearTimeout(timeout); resolve(); } } catch {}
        };
        ws.onclose = (event) => {
          window.clearTimeout(timeout);
          if (!stopping.current) {
            stop();
            setStatus('error');
            setError(`Session vocale interrompue (code ${event.code}). Relancez-la.`);
          }
        };
      });

      ws.addEventListener('message', (event) => {
        let msg: any;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        const content = msg.serverContent;
        if (content?.interrupted) {
          for (const source of sources.current) { try { source.stop(); } catch {} }
          sources.current.clear(); playAt.current = audio.current?.currentTime ?? 0; setStatus('listening');
        }
        if (content?.inputTranscription?.text) inputTranscript.current += content.inputTranscription.text;
        if (content?.outputTranscription?.text) outputTranscript.current += content.outputTranscription.text;
        for (const part of content?.modelTurn?.parts ?? []) {
          if (!part.inlineData?.data || !audio.current) continue;
          const samples = decodePcm(part.inlineData.data);
          const buffer = audio.current.createBuffer(1, samples.length, 24_000);
          buffer.copyToChannel(samples, 0);
          const source = audio.current.createBufferSource();
          source.buffer = buffer; source.connect(audio.current.destination);
          source.onended = () => sources.current.delete(source);
          const at = Math.max(audio.current.currentTime, playAt.current);
          source.start(at); playAt.current = at + buffer.duration;
          sources.current.add(source); setStatus('speaking');
        }
        if (content?.turnComplete) {
          const user = inputTranscript.current.trim(), assistant = outputTranscript.current.trim();
          inputTranscript.current = ''; outputTranscript.current = '';
          if (user) onTranscript('user', user);
          if (assistant) onTranscript('assistant', assistant);
          void (async () => {
            if (user) await api.saveVoiceTranscript(conversationId, 'user', user);
            if (assistant) await api.saveVoiceTranscript(conversationId, 'assistant', assistant);
          })().catch(() => {});
          setStatus('listening');
        }
        if (msg.toolCall?.functionCalls?.length) {
          void (async () => {
            const utterance = inputTranscript.current.trim();
            inputTranscript.current = '';
            if (utterance) {
              onTranscript('user', utterance);
              await api.saveVoiceTranscript(conversationId, 'user', utterance);
            }
            const functionResponses = [];
            for (const call of msg.toolCall.functionCalls) {
              try {
                const result = await api.executeVoiceTool(conversationId, call.id, call.name, call.args ?? {});
                functionResponses.push({ id: call.id, name: call.name, response: { result: result.result } });
              } catch (e) {
                functionResponses.push({ id: call.id, name: call.name, response: { result: `Erreur outil : ${(e as Error).message}` } });
              }
            }
            if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ toolResponse: { functionResponses } }));
          })();
        }
        if (msg.goAway) setError('Gemini va fermer cette session. Arrêtez puis relancez le mode vocal.');
        if (msg.error) {
          stop();
          setStatus('error');
          setError(msg.error.message ?? 'Erreur Gemini Live.');
        }
      });

      await ready;
      if (stopping.current) return;
      const input = ctx.createMediaStreamSource(stream), processorNode = ctx.createScriptProcessor(2048, 1, 1);
      mic.current = input; processor.current = processorNode;
      processorNode.onaudioprocess = (event) => {
        if (ws.readyState !== WebSocket.OPEN || stopping.current) return;
        const samples = resample(event.inputBuffer.getChannelData(0), ctx.sampleRate, 16_000);
        ws.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: encodePcm(samples) } } }));
        event.outputBuffer.getChannelData(0).fill(0);
      };
      input.connect(processorNode); processorNode.connect(ctx.destination);
      setStatus('listening');
    } catch (e) {
      stop(); setStatus('error'); setError(e instanceof Error ? e.message : String(e));
    }
  }, [conversationId, onTranscript, status, stop]);

  useEffect(() => () => stop(), [stop]);
  return { status, error, start, stop };
}
