import { expect, test } from 'vitest';
import { loadSpeechPrefs, saveSpeechPrefs, toSpeechText } from '../src/speech.ts';

test('speech prefs default, clamp the rate and reject unknown languages', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
  expect(loadSpeechPrefs()).toEqual({ voice: '', rate: 1, lang: 'fr-FR' });
  saveSpeechPrefs({ voice: 'Amélie', rate: 9, lang: 'en-US' });
  expect(loadSpeechPrefs()).toEqual({ voice: 'Amélie', rate: 2, lang: 'en-US' });
  store.set('marion.speech', JSON.stringify({ rate: 'x', lang: 'xx-XX' }));
  expect(loadSpeechPrefs()).toEqual({ voice: '', rate: 1, lang: 'fr-FR' });
  delete (globalThis as any).localStorage;
});

test('toSpeechText strips code, urls and markdown', () => {
  const md = '# Titre\n\nVoici **gras**, *italique* et `inline`.\n\n```js\nconst a = 1;\n```\n\nVoir [la doc](https://x.io/a) ou https://evil.com/p?q=1.\n\n- point un\n- point deux\n\n> citation\n\n![chat](http://x/y.png)';
  const out = toSpeechText(md);
  expect(out).toBe('Titre Voici gras, italique et . Voir la doc ou . point un point deux citation chat');
});

test('toSpeechText does not read source references aloud', () => {
  expect(toSpeechText('Les skills se chargent à la demande [4], [5].')).toBe('Les skills se chargent à la demande , .');
  expect(toSpeechText('[le site](https://ex.fr)')).toBe('le site');
});
