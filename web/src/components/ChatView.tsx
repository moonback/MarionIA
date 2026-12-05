import { useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';
import { readSSE } from '../sse.ts';
import { applyEvent, fromStored, truncateAtUser, withText, type UiMessage } from '../chatState.ts';
import { MessageItem } from './MessageItem.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { Composer } from './Composer.tsx';
import { useVoice } from '../hooks/useVoice.ts';
import { toSpeechText } from '../speech.ts';
import { download, fileName, toMarkdown } from '../exportChat.ts';
import type { ContentPart, ModelInfo } from '../../../server/src/types.ts';

export function ChatView({ id, title, onTitle }: { id: string; title: string; onTitle(): Promise<unknown> }) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [readOnly, setReadOnly] = useState(false); // job runs are not chats: no composer
  const [models, setModels] = useState<ModelInfo[]>([]);
  const voice = useVoice();
  const [autoSpeak, setAutoSpeak] = useState(() => { try { return localStorage.getItem('marion.speak') === '1'; } catch { return false; } });
  const toggleSpeak = (on: boolean) => { setAutoSpeak(on); if (!on) voice.cancelSpeak(); try { localStorage.setItem('marion.speak', on ? '1' : '0'); } catch { /* storage unavailable */ } };
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const latest = useRef(messages); // read synchronously in send(), to restore on failure
  latest.current = messages;

  useEffect(() => {
    api.getConversation(id).then(({ conversation, messages }) => { setModel(conversation.model); setReadOnly(conversation.kind === 'job'); setMessages(fromStored(messages)); })
      .catch((e: Error) => setMessages([{ id: 'err', conversationId: id, role: 'assistant', content: '⚠️ ' + e.message, createdAt: '' }]));
    return () => { abort.current?.abort(); voice.cancelSpeak(); };
  }, [id, voice.cancelSpeak]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  const refresh = () => { onTitle().catch(() => {}); };

  async function send(content: string | ContentPart[], editIndex?: number): Promise<boolean> {
    voice.cancelSpeak();
    let spoken = '';
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    const before = latest.current;
    const user: UiMessage = { id: `local-${crypto.randomUUID()}`, conversationId: id, role: 'user', content, createdAt: new Date().toISOString() };
    setMessages([...(editIndex === undefined ? before : truncateAtUser(before, editIndex)), user]);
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
      if (autoSpeak && !ac.signal.aborted) voice.speak(toSpeechText(spoken));
    }
    return true;
  }

  let userIndex = -1;
  return (
    <>
      {!readOnly && <div className="chat-head"><ModelPicker value={model} onChange={setModel} disabled={busy} onModels={setModels} />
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
        <div ref={bottom} />
      </div>
      {!readOnly && <Composer busy={busy} vision={models.find((m) => m.id === model)?.vision ?? false} voice={voice} onSend={send} onStop={() => abort.current?.abort()} />}
    </>
  );
}
