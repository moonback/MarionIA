import { useEffect, useState } from 'react';
import * as api from '../api.ts';
import { Dialog } from './Dialog.tsx';
import { IconBrain } from './Icons.tsx';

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
      .then(({ facts: f }) => {
        if (f.length) setFacts(f.map((text) => ({ text, keep: true })));
        else setMessage('Rien de nouveau à mémoriser dans cette conversation.');
      })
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
      setFacts((fs) => fs && fs.filter((f) => !done.includes(f)));
      setMessage(`${saved} enregistré(s), puis erreur : ${e instanceof Error ? e.message : String(e)}`);
    } finally { setState('idle'); }
  };
  const update = (i: number, patch: Partial<Fact>) => setFacts((fs) => fs && fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const count = facts?.filter((f) => f.keep && f.text.trim()).length ?? 0;

  return (
    <>
      <button type="button" className="copy-btn" onClick={suggest} disabled={state !== 'idle'}>
        {state === 'loading' ? <span className="spinner" aria-hidden /> : <span className="copy-icon" aria-hidden><IconBrain size={15} /></span>}<span>{state === 'loading' ? 'Analyse…' : 'Mémoriser des faits'}</span>
      </button>
      {message && <span className="hint" role="status">{message}</span>}
      <Dialog open={!!facts} title="Faits à mémoriser" description="Vérifie les informations proposées par Marion. Tu peux les corriger ou décocher celles que tu ne souhaites pas conserver." onClose={() => { if (state !== 'saving') setFacts(null); }}
        actions={<><button type="button" className="secondary" disabled={state === 'saving'} onClick={() => setFacts(null)}>Ignorer</button><button type="button" className="primary" onClick={() => void save()} disabled={state === 'saving' || count === 0}>{state === 'saving' ? 'Enregistrement…' : `Enregistrer (${count})`}</button></>}>
        {message && <div className="hint" role="status">{message}</div>}
        {facts && <div className="memory-suggest" role="group" aria-label="Faits à mémoriser">
          <div className="memory-suggest-summary"><strong>{count} / {facts.length}</strong><span>faits sélectionnés</span></div>
          {facts.map((f, i) => (
            <div className="memory-fact" key={i}>
              <label><input type="checkbox" checked={f.keep} onChange={(e) => update(i, { keep: e.target.checked })} /><span>Conserver ce fait</span></label>
              <textarea rows={2} value={f.text} onChange={(e) => update(i, { text: e.target.value })} aria-label={`Modifier le fait ${i + 1}`} disabled={!f.keep} />
            </div>
          ))}
        </div>}
      </Dialog>
    </>
  );
}
