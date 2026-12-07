import { expect, test } from 'vitest';
import { buildImagePrompt } from '../src/imagePrompt.ts';

test('the description alone is the prompt', () => {
  expect(buildImagePrompt({ description: '  un chat astronaute  ' })).toBe('un chat astronaute');
});

test('filled details follow the description, empty ones are ignored', () => {
  expect(buildImagePrompt({ description: 'un chat astronaute', style: 'aquarelle', colors: ' bleu nuit ', mood: '', format: 'paysage 16:9' }))
    .toBe('un chat astronaute, style : aquarelle, couleurs : bleu nuit, format paysage 16:9');
});
