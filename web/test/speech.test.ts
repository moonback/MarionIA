import { expect, test } from 'vitest';
import { toSpeechText } from '../src/speech.ts';

test('toSpeechText strips code, urls and markdown', () => {
  const md = '# Titre\n\nVoici **gras**, *italique* et `inline`.\n\n```js\nconst a = 1;\n```\n\nVoir [la doc](https://x.io/a) ou https://evil.com/p?q=1.\n\n- point un\n- point deux\n\n> citation\n\n![chat](http://x/y.png)';
  const out = toSpeechText(md);
  expect(out).toBe('Titre Voici gras, italique et . Voir la doc ou . point un point deux citation chat');
});

test('toSpeechText does not read source references aloud', () => {
  expect(toSpeechText('Les skills se chargent à la demande [4], [5].')).toBe('Les skills se chargent à la demande , .');
  expect(toSpeechText('[le site](https://ex.fr)')).toBe('le site');
});
