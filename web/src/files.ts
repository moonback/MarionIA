// Documents dropped in the composer: their text is extracted in the browser and sent as a tagged text part.
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_FILE_CHARS = 100_000; // ~25k tokens per file

export type Attachment = { name: string; text: string; truncated: boolean };
export type FileKind = 'text' | 'pdf' | 'docx';

const TEXT_EXT = /\.(txt|md|markdown|csv|tsv|json|xml|html?|log|ya?ml|ini|toml|js|jsx|ts|tsx|py|java|c|cpp|h|cs|go|rs|rb|php|sh|ps1|bat|sql|css)$/i;

export function kindOf(file: { name: string; type: string }): FileKind | null {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'pdf';
  if (/\.docx$/i.test(file.name)) return 'docx';
  if (file.type.startsWith('text/') || TEXT_EXT.test(file.name)) return 'text';
  return null;
}

export async function extractText(file: File): Promise<string> {
  const kind = kindOf(file);
  if (kind === 'text') return file.text();
  if (kind === 'docx') {
    const mammoth = await import('mammoth'); // lazy: only loaded when a .docx is dropped
    const data = await file.arrayBuffer();
    return (await mammoth.extractRawText({ arrayBuffer: data, buffer: data } as { arrayBuffer: ArrayBuffer })).value; // browser build reads arrayBuffer, node build (tests) reads buffer
  }
  if (kind === 'pdf') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    try {
      const doc = await task.promise;
      let out = '';
      for (let p = 1; p <= doc.numPages && out.length <= MAX_FILE_CHARS; p++) {
        const { items } = await (await doc.getPage(p)).getTextContent();
        out += items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join('') + '\n\n';
      }
      return out;
    } finally {
      await task.destroy(); // frees the worker
    }
  }
  throw new Error('format non pris en charge');
}

export function toAttachment(name: string, text: string): Attachment {
  const clean = text.replace(/\r\n?/g, '\n').trim();
  return { name, text: clean.slice(0, MAX_FILE_CHARS), truncated: clean.length > MAX_FILE_CHARS };
}

const OPEN = /^<fichier nom="([^"\n]*)">\n/;

/** The text part sent to the model for one document. */
export function fileBlock(a: Attachment): string {
  const name = a.name.replace(/["\n\r]/g, '');
  return `<fichier nom="${name}">\n${a.text}${a.truncated ? '\n[… fichier tronqué]' : ''}\n</fichier>`;
}

/** The file name if this text part is a document block, else null. */
export function parseFileBlock(text: string): string | null {
  return text.endsWith('</fichier>') ? OPEN.exec(text)?.[1] ?? null : null;
}
