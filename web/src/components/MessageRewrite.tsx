import { useState } from 'react';
import type { RewriteAction } from '../../../server/src/variants.ts';

const actions: { id: RewriteAction; label: string }[] = [
  { id: 'shorter', label: 'Plus court' },
  { id: 'formal', label: 'Plus formel' },
  { id: 'translate-en', label: 'Traduire en anglais' },
  { id: 'clearer', label: 'Plus clair' },
];

export function MessageRewrite({ text, onRewrite }: { text: string; onRewrite(text: string, action: RewriteAction): Promise<string> }) {
  const [busy, setBusy] = useState<RewriteAction | null>(null);
  const [result, setResult] = useState<{ action: RewriteAction; text: string } | null>(null);
  const [error, setError] = useState('');
  async function run(action: RewriteAction) {
    if (busy) return;
    setBusy(action); setError('');
    try { setResult({ action, text: await onRewrite(text, action) }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Transformation impossible'); }
    finally { setBusy(null); }
  }
  const label = actions.find((a) => a.id === result?.action)?.label ?? '';
  return <>
    <div className="rewrite-actions">{actions.map((a) => <button key={a.id} type="button" className="copy-btn" disabled={!!busy} onClick={() => void run(a.id)}>{busy === a.id ? 'En cours…' : a.label}</button>)}</div>
    {error && <p className="rewrite-error" role="alert">{error}</p>}
    {result && <section className="rewrite-result" aria-label="Variante reformulée">
      <div className="rewrite-result-head"><strong>{label}</strong><button type="button" className="copy-btn" onClick={() => void navigator.clipboard?.writeText(result.text)}>Copier</button></div>
      <div>{result.text}</div>
    </section>}
  </>;
}
