// Text of a document received outside the browser (Telegram). Same limits and block format as web/src/files.ts,
// so the web page shows these documents like the ones dropped in the composer.
export const MAX_DOC_CHARS = 100_000;
const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|log|ya?ml|ini|toml|js|jsx|ts|tsx|py|java|c|cpp|h|cs|go|rs|rb|php|sh|ps1|bat|sql|css)$/i;

export type DocKind = 'text' | 'pdf' | 'docx';

export function docKind(name: string, mime = ''): DocKind | null {
  if (mime === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf';
  if (/\.docx$/i.test(name) || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (mime.startsWith('text/') || TEXT_EXT.test(name)) return 'text';
  return null;
}

/** maxChars only bounds PDFs (read page by page); other formats are read whole. */
export async function extractDocument(kind: DocKind, bytes: Uint8Array, maxChars = MAX_DOC_CHARS): Promise<string> {
  if (kind === 'text') return new TextDecoder('utf-8').decode(bytes);
  if (kind === 'docx') {
    const mammoth = (await import('mammoth')).default;
    return (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  try {
    const doc = await task.promise;
    let out = '';
    for (let p = 1; p <= doc.numPages && out.length <= maxChars; p++) {
      const { items } = await (await doc.getPage(p)).getTextContent();
      out += items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('') + '\n\n';
    }
    return out;
  } finally {
    await task.destroy();
  }
}

/** The text part sent to the model for one document (see fileBlock in web/src/files.ts). */
export function fileBlock(name: string, text: string): string {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  const truncated = clean.length > MAX_DOC_CHARS;
  return `<fichier nom="${name.replace(/["\n\r]/g, '')}">\n${clean.slice(0, MAX_DOC_CHARS)}${truncated ? '\n[… fichier tronqué]' : ''}\n</fichier>`;
}
