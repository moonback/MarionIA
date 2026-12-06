export type SpeechPrefs = { voice: string; rate: number; lang: string }; // voice: voiceURI, '' = automatic
export const SPEECH_LANGS: [string, string][] = [['fr-FR', 'Français'], ['en-US', 'English (US)'], ['en-GB', 'English (UK)'], ['es-ES', 'Español'], ['de-DE', 'Deutsch'], ['it-IT', 'Italiano'], ['pt-PT', 'Português']];
const DEFAULT_PREFS: SpeechPrefs = { voice: '', rate: 1, lang: 'fr-FR' };

export function loadSpeechPrefs(): SpeechPrefs {
  try {
    const p = JSON.parse(globalThis.localStorage?.getItem('marion.speech') ?? '{}');
    const rate = Number(p.rate);
    return {
      voice: typeof p.voice === 'string' ? p.voice : '',
      rate: Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1,
      lang: SPEECH_LANGS.some(([code]) => code === p.lang) ? p.lang : 'fr-FR',
    };
  } catch { return { ...DEFAULT_PREFS }; }
}

export function saveSpeechPrefs(p: SpeechPrefs): void {
  try { globalThis.localStorage?.setItem('marion.speech', JSON.stringify(p)); } catch { /* storage unavailable */ }
}

// Markdown -> plain text suitable for speech synthesis (no code, no URLs, no markup).
export function toSpeechText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`[^`]*`/g, '')
    .replace(/\[\d{1,2}\](?!\()/g, '') // source references [1]: not read aloud
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S*[^\s.,;:!?)]/g, '')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/[*_~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
