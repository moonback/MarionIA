import { useState } from 'react';

export function Composer({ busy, onSend, onStop }: { busy: boolean; onSend(text: string): void; onStop(): void }) {
  const [text, setText] = useState('');
  const submit = () => { const t = text.trim(); if (t && !busy) { onSend(t); setText(''); } };
  return (
    <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <textarea
        rows={1} value={text} placeholder="Écrire à Marion…" aria-label="Message"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
      />
      {busy
        ? <button type="button" className="stop" onClick={onStop}>Stop</button>
        : <button type="submit" disabled={!text.trim()}>Envoyer</button>}
    </form>
  );
}
