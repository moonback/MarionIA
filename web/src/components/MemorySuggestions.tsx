import { useEffect, useState } from 'react';
import * as api from '../api.ts';

type Fact = { text: string; keep: boolean };

/** Asks the utility model which facts of the conversation are worth remembering; the user picks, edits, then saves. */
export function MemorySuggestions({ conversationId }: { conversationId: string }) {
  const [facts, setFacts] = useState<Fact[] | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'saving'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { setFacts(null); setMessage(null); setState('idle'); }, [conversationId]);

  const suggest = () => {
    setState('loading'); setMessage(null); setFacts(null);
    api.suggestMemories(conversationId)
      .then(({ facts: f }) => { if (f.length) setFacts(f.map((text) => ({ text, keep: true }))); else setMessage('Rien de nouveau à mémoriser dans cette conversation.'); })
      .catch((e: Error) => setMessage(e.message)).finally(() => setState('idle'));
  };
  const save = async () => {
    const chosen = (facts ?? []).filter((f) => f.keep && f.text.trim());
    setState('saving');
    let saved = 0;
    try {
      for (const f of chosen) { await api.addMemory(f.text.trim(), ''); saved++; }
      setFacts(null);
      setMessage(saved ? `${saved} souvenir${saved > 1 ? 's' : ''} enregistré${saved > 1 ? 's' : ''}.` : 'Aucun souvenir enregistré.');
    } catch (e) {
      const done = chosen.slice(0, saved);
      setFacts((fs) => fs && fs.filter((f) => !done.includes(f))); // keep what was not saved, to retry
      setMessage(`${saved} enregistré(s), puis erreur : ${e instanceof Error ? e.message : String(e)}`);
    } finally { setState('idle'); }
  };
  const update = (i: number, patch: Partial<Fact>) => setFacts((fs) => fs && fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const count = facts?.filter((f) => f.keep && f.text.trim()).length ?? 0;

  return (
    <>
      <button type="button" className="copy-btn" onClick={suggest} disabled={state !== 'idle'}>
        {state === 'loading' ? 'Analyse…' : '🧠 Mémoriser des faits'}
      </button>
      {message && <span className="hint" role="status">{message}</span>}
      {facts && (
        <div className="memory-suggest" role="group" aria-label="Faits à mémoriser">
          <p>Faits repérés : cochez ceux à garder, corrigez-les si besoin.</p>
          {facts.map((f, i) => (
            <label key={i}>
              <input type="checkbox" checked={f.keep} onChange={(e) => update(i, { keep: e.target.checked })} aria-label={`Garder le fait ${i + 1}`} />
              <input value={f.text} onChange={(e) => update(i, { text: e.target.value })} aria-label={`Fait ${i + 1}`} disabled={!f.keep} />
            </label>
          ))}
          <div className="prompt-form-actions">
            <button type="button" onClick={() => setFacts(null)} disabled={state === 'saving'}>Ignorer</button>
            <button type="button" className="primary" onClick={() => void save()} disabled={state === 'saving' || count === 0}>Enregistrer ({count})</button>
          </div>
        </div>
      )}
    </>
  );
}
