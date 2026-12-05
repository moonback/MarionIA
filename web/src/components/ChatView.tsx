import { useEffect, useRef, useState } from 'react';
import * as api from '../api.ts';
import { readSSE } from '../sse.ts';
import { applyEvent, fromStored, type UiMessage } from '../chatState.ts';
import { MessageItem } from './MessageItem.tsx';
import { ModelPicker } from './ModelPicker.tsx';
import { Composer } from './Composer.tsx';

export function ChatView({ id, onTitle }: { id: string; onTitle(): Promise<unknown> }) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(false);
  const [readOnly, setReadOnly] = useState(false); // job runs are not chats: no composer
  const abort = useRef<AbortController | null>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    api.getConversation(id).then(({ conversation, messages }) => { setModel(conversation.model); setReadOnly(conversation.kind === 'job'); setMessages(fromStored(messages)); })
      .catch((e: Error) => setMessages([{ id: 'err', conversationId: id, role: 'assistant', content: '⚠️ ' + e.message, createdAt: '' }]));
    return () => abort.current?.abort();
  }, [id]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [messages]);

  const refresh = () => { onTitle().catch(() => {}); };

  async function send(text: string): Promise<boolean> {
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setMessages((m) => [...m, { id: `local-${crypto.randomUUID()}`, conversationId: id, role: 'user', content: text, createdAt: new Date().toISOString() }]);
    let res: Response;
    try {
      res = await api.sendMessage(id, text, model, ac.signal);
    } catch (e) {
      // failed before streaming: drop the optimistic message, show the error, give the text back to the composer
      setMessages((m) => applyEvent(m.slice(0, -1), { type: 'error', message: (e as Error).message }));
      setBusy(false);
      return false;
    }
    try {
      await readSSE(res, (e) => {
        if (e.type === 'title') refresh();
        setMessages((m) => applyEvent(m, e));
      });
    } catch (e) {
      if (!ac.signal.aborted) setMessages((m) => applyEvent(m, { type: 'error', message: (e as Error).message }));
    } finally {
      setMessages((m) => applyEvent(m, { type: 'done', reason: 'stop' })); // clears pending after abort / dropped stream
      setBusy(false);
      refresh();
    }
    return true;
  }

  return (
    <>
      {!readOnly && <div className="chat-head"><ModelPicker value={model} onChange={setModel} disabled={busy} /></div>}
      <div className="messages" role="log" aria-live="polite">
        {messages.length === 0 && <div className="empty"><h2>Bonjour, je suis Marion.</h2><p>Dites-moi ce dont vous avez besoin.</p></div>}
        {messages.map((m) => <MessageItem key={m.id} m={m} />)}
        <div ref={bottom} />
      </div>
      {!readOnly && <Composer busy={busy} onSend={send} onStop={() => abort.current?.abort()} />}
    </>
  );
}
