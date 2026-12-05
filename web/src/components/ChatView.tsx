import { useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';
import { readSSE } from '../sse.ts';
import { applyEvent, fromStored, latestPlan, truncateAtUser, withText, type UiMessage } from '../chatState.ts';
import type { PlanStep } from '../../../server/src/tools/plan.ts';
import { MessageItem } from './MessageItem.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { Composer } from './Composer.tsx';
import { MemorySuggestions } from './MemorySuggestions.tsx';
import { useVoice } from '../hooks/useVoice.ts';
import { toSpeechText } from '../speech.ts';
import { download, fileName, toMarkdown } from '../exportChat.ts';
import type { ContentPart, ModelInfo } from '../../../server/src/types.ts';
import type { Variants } from '../../../server/src/variants.ts';
import type { Persona } from '../../../server/src/personas.ts';

export function ChatView({ id, title, onTitle }: { id: string; title: string; onTitle(): Promise<unknown> }) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [readOnly, setReadOnly] = useState(false); // job runs are not chats: no composer
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [variants, setVariants] = useState<Variants>({ index: 1, count: 1 });
  const [personaId, setPersonaId] = useState<number | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  useEffect(() => { api.listPersonas().then(setPersonas).catch(() => {}); }, [id]);
  const voice = useVoice();
  const [autoSpeak, setAutoSpeak] = useState(() => { try { return localStorage.getItem('marion.speak') === '1'; } catch { return false; } });
  const toggleSpeak = (on: boolean) => { setAutoSpeak(on); if (!on) voice.cancelSpeak(); try { localStorage.setItem('marion.speak', on ? '1' : '0'); } catch { /* storage unavailable */ } };
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const latest = useRef(messages); // read synchronously in send(), to restore on failure
  latest.current = messages;

  useEffect(() => {
    api.getConversation(id).then(({ conversation, messages, variants }) => { setModel(conversation.model); setReadOnly(conversation.kind === 'job'); setMessages(fromStored(messages)); setVariants(variants); setPersonaId(conversation.personaId); })
      .catch((e: Error) => setMessages([{ id: 'err', conversationId: id, role: 'assistant', content: '⚠️ ' + e.message, createdAt: '' }]));
    return () => { abort.current?.abort(); voice.cancelSpeak(); };
  }, [id, voice.cancelSpeak]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  const refresh = () => { onTitle().catch(() => {}); };

  /** content null regenerates the last answer. */
  async function send(content: string | ContentPart[] | null, editIndex?: number): Promise<boolean> {
    voice.cancelSpeak();
    let spoken = '';
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    const before = latest.current;
    if (content === null) setMessages(before.slice(0, before.findLastIndex((m) => m.role === 'user') + 1));
    else {
      const user: UiMessage = { id: `local-${crypto.randomUUID()}`, conversationId: id, role: 'user', content, createdAt: new Date().toISOString() };
      setMessages([...(editIndex === undefined ? before : truncateAtUser(before, editIndex)), user]);
    }
    let res: Response;
    try {
      res = await api.sendMessage(id, content, model, ac.signal, editIndex);
    } catch (e) {
      // failed before streaming (the server changed nothing): restore the previous messages, show the error, give the text back
      setMessages(applyEvent(before, { type: 'error', message: (e as Error).message }));
      setBusy(false);
      return false;
    }
    try {
      await readSSE(res, (e) => {
        if (e.type === 'title') refresh();
        if (e.type === 'delta') spoken += e.text;
        setMessages((m) => applyEvent(m, e));
      });
    } catch (e) {
      if (!ac.signal.aborted) setMessages((m) => applyEvent(m, { type: 'error', message: (e as Error).message }));
    } finally {
      setMessages((m) => applyEvent(m, { type: 'done', reason: 'stop' })); // clears pending after abort / dropped stream
      setBusy(false);
      refresh();
      api.getConversation(id).then((r) => setVariants(r.variants)).catch(() => {});
      if (autoSpeak && !ac.signal.aborted) voice.speak(toSpeechText(spoken));
    }
    return true;
  }

  const choosePersona = (pid: number | null) => {
    api.updateConversation(id, { personaId: pid }).then((c) => { setPersonaId(c.personaId); setModel(c.model); })
      .catch((e: Error) => setMessages((m) => applyEvent(m, { type: 'error', message: e.message })));
  };

  const switchVariant = (n: number) => {
    voice.cancelSpeak();
    api.showVariant(id, n).then((r) => { setMessages(fromStored(r.messages)); setVariants(r.variants); })
      .catch((e: Error) => setMessages((m) => applyEvent(m, { type: 'error', message: e.message })));
  };

  let userIndex = -1;
  return (
    <>
      {!readOnly && <div className="chat-head"><ModelPicker value={model} onChange={setModel} disabled={busy} onModels={setModels} />
        {personas.length > 0 && (
          <label className="persona-pick">Persona
            <select value={personaId ?? ''} disabled={busy} onChange={(e) => choosePersona(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Marion (par défaut)</option>
              {personas.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        {voice.canSpeak && <label className="speak-toggle"><input type="checkbox" checked={autoSpeak} onChange={(e) => toggleSpeak(e.target.checked)} /> Lecture vocale</label>}
        {messages.length > 0 && <div className="export">
          <button type="button" className="copy-btn" disabled={busy} onClick={() => download(fileName(title) + '.md', toMarkdown(title, messages), 'text/markdown')}>Exporter .md</button>
          <button type="button" className="copy-btn" disabled={busy} onClick={() => download(fileName(title) + '.json', JSON.stringify({ title, model, messages }, null, 2), 'application/json')}>JSON</button>
        </div>}
      </div>}
      <div className="messages" role="log" aria-live="polite">
        {messages.length === 0 && <div className="empty"><h2>Bonjour, je suis Marion.</h2><p>Dites-moi ce dont vous avez besoin.</p></div>}
        {messages.map((m) => {
          const index = m.role === 'user' ? ++userIndex : -1;
          return <MessageItem key={m.id} m={m} onDecide={(callId, ok) => api.decideTool(id, callId, ok)}
            onEdit={index >= 0 && !busy && !readOnly ? (text) => void send(withText(m.content, text), index) : undefined} />;
        })}
        {!readOnly && !busy && messages.at(-1)?.role === 'assistant' && messages.some((m) => m.role === 'user') && (
          <div className="variant-bar">
            {variants.count > 1 && (
              <span className="variant-nav" role="group" aria-label="Variantes de la réponse">
                <button type="button" className="copy-btn" aria-label="Variante précédente" disabled={variants.index <= 1} onClick={() => switchVariant(variants.index - 1)}>‹</button>
                <span aria-live="polite">{variants.index}/{variants.count}</span>
                <button type="button" className="copy-btn" aria-label="Variante suivante" disabled={variants.index >= variants.count} onClick={() => switchVariant(variants.index + 1)}>›</button>
              </span>
            )}
            <button type="button" className="copy-btn" onClick={() => void send(null)}>↻ Régénérer</button>
            <MemorySuggestions conversationId={id} />
          </div>
        )}
        <div ref={bottom} />
      </div>
      <PlanPanel steps={latestPlan(messages)} />
      {!readOnly && <Composer busy={busy} vision={models.find((m) => m.id === model)?.vision ?? false} voice={voice} onSend={send} onStop={() => abort.current?.abort()} />}
    </>
  );
}

const MARK = { done: '✓', doing: '◐', todo: '○' } as const;

/** Marion's current plan, ticked as she goes. */
function PlanPanel({ steps }: { steps: PlanStep[] | null }) {
  if (!steps) return null;
  const done = steps.filter((s) => s.status === 'done').length;
  return (
    <details className="plan-panel" open={done < steps.length || undefined}>
      <summary>Plan de Marion <span className="tool-status">{done === steps.length ? 'terminé' : `${done}/${steps.length}`}</span></summary>
      <ol>
        {steps.map((s, i) => (
          <li key={i} className={s.status}><span className="plan-mark" aria-hidden>{MARK[s.status]}</span> {s.text}
            <span className="sr-only">{s.status === 'done' ? ' (fait)' : s.status === 'doing' ? ' (en cours)' : ' (à faire)'}</span></li>
        ))}
      </ol>
    </details>
  );
}
