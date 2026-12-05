import { expect, test } from 'vitest';
import { toContent } from '../src/images.ts';

test('toContent', () => {
  expect(toContent('salut', [])).toBe('salut');
  expect(toContent('vois', ['data:image/jpeg;base64,AA'])).toEqual([
    { type: 'text', text: 'vois' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA' } }]);
  expect(toContent('', ['data:image/jpeg;base64,AA'])).toEqual([{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AA' } }]);
});
