import { expect, test } from 'vitest';
import { planUpload } from '../src/components/KnowledgeDialog.tsx';

const f = (name: string, o: { type?: string; size?: number; webkitRelativePath?: string } = {}) => ({ name, type: '', size: 10, webkitRelativePath: '', ...o });

test('picked files keep their folder path; unsupported, oversized and hidden ones are left out', () => {
  const { send, skipped } = planUpload([
    f('a.md'),
    f('rapport.pdf', { webkitRelativePath: 'Notes/2026/rapport.pdf' }),
    f('photo.png', { type: 'image/png', webkitRelativePath: 'Notes/photo.png' }),
    f('gros.docx', { size: 11 * 1024 * 1024 }),
    f('config', { webkitRelativePath: 'Notes/.git/config' }),
    f('x.js', { webkitRelativePath: 'Notes/node_modules/x.js' }),
  ]);
  expect(send.map((s) => s.path)).toEqual(['a.md', 'Notes/2026/rapport.pdf']);
  expect(skipped).toEqual(['Notes/photo.png : format non pris en charge', 'gros.docx : fichier trop volumineux (plus de 10 Mo)']);
});
