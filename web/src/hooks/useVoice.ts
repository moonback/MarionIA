import { useCallback, useEffect, useRef, useState } from 'react';
import { loadSpeechPrefs } from '../speech.ts';

// Web Speech API is absent in some browsers (Firefox has no SpeechRecognition): every access is guarded.
const Recognition: (new () => any) | undefined = (globalThis as any).SpeechRecognition ?? (globalThis as any).webkitSpeechRecognition;
const synth: SpeechSynthesis | undefined = (globalThis as any).speechSynthesis;

export type Voice = ReturnType<typeof useVoice>;

export function useVoice() {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const rec = useRef<any>(null);

  const stop = useCallback(() => { if (rec.current) rec.current.onresult = null; rec.current?.stop(); }, []); // detach so late results do not refill the box
  const start = useCallback((onText: (t: string) => void) => {
    if (!Recognition || rec.current) return;
    const r = new Recognition();
    r.lang = 'fr-FR';
    r.interimResults = true;
    r.onresult = (e: any) => onText(Array.from(e.results as ArrayLike<any>).map((x) => x[0].transcript).join(''));
    r.onend = r.onerror = () => { rec.current = null; setListening(false); };
    rec.current = r;
    setListening(true);
    try { r.start(); } catch { rec.current = null; setListening(false); }
  }, []);

  const cancelSpeak = useCallback(() => { synth?.cancel(); setSpeaking(false); }, []);
  const speak = useCallback((text: string) => {
    if (!synth || !text) return;
    synth.cancel();
    const prefs = loadSpeechPrefs();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = prefs.lang;
    u.rate = prefs.rate;
    const voices = synth.getVoices();
    const v = voices.find((x) => x.voiceURI === prefs.voice) ?? voices.find((x) => x.lang.toLowerCase().startsWith(prefs.lang.slice(0, 2).toLowerCase()));
    if (v) u.voice = v;
    u.onend = u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    synth.speak(u);
  }, []);

  useEffect(() => () => { rec.current?.abort?.(); synth?.cancel(); }, []);

  return { supported: !!Recognition, canSpeak: !!synth, listening, start, stop, speak, speaking, cancelSpeak };
}
