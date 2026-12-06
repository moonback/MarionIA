import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { KnowledgeView, type KnowledgeViewProps } from '../src/components/Knowledge.tsx';

const base: KnowledgeViewProps = { status: null, busy: false, dirty: false, error: null, notes: [], onReindex: () => {} };
const status = (o: Partial<NonNullable<KnowledgeViewProps['status']>> = {}) => ({ dir: 'C:\\Notes', files: 3, chunks: 12, embedded: 12, indexedAt: '2026-12-06T10:00:00Z', ...o });
const render = (p: Partial<KnowledgeViewProps>) => renderToStaticMarkup(<KnowledgeView {...base} {...p} />);
const disabled = (html: string) => /<button[^>]*disabled=""[^>]*>Indexer maintenant/.test(html);

test('shows the index size and allows reindexing', () => {
  const html = render({ status: status() });
  expect(html).toContain('3 fichiers · 12 passages (12 avec embeddings)');
  expect(disabled(html)).toBe(false);
});

test('reindexing waits for a folder and for unsaved changes', () => {
  expect(render({ status: status({ dir: '' }) })).toContain('la base de connaissances est désactivée');
  expect(disabled(render({ status: status({ dir: '' }) }))).toBe(true);
  const dirty = render({ status: status(), dirty: true });
  expect(dirty).toContain('Enregistre d’abord');
  expect(disabled(dirty)).toBe(true);
  expect(render({ status: status({ indexedAt: null, files: 0 }) })).toContain('Pas encore indexé.');
});

test('errors and skipped files are shown', () => {
  const html = render({ status: status(), error: 'Dossier introuvable', notes: ['gros.pdf : fichier trop volumineux (plus de 10 Mo)'] });
  expect(html).toContain('role="alert">Dossier introuvable');
  expect(html).toContain('gros.pdf : fichier trop volumineux');
});
