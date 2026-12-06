import { Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';
import { PDFDocument, PDFPage, StandardFonts, rgb, type PDFFont } from 'pdf-lib';

export const DOC_FORMATS = ['md', 'docx', 'pdf'] as const;

type Block = { kind: 'h'; level: 1 | 2 | 3; text: string } | { kind: 'li' | 'p'; text: string };

/** The Markdown Marion writes in documents: headings (#), bullet items (-), paragraphs. One line is one block. */
export function parseMarkdown(md: string): Block[] {
  const out: Block[] = [];
  for (const raw of md.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { out.push({ kind: 'h', level: h[1].length as 1 | 2 | 3, text: h[2] }); continue; }
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    out.push(li ? { kind: 'li', text: li[1] } : { kind: 'p', text: line });
  }
  return out;
}

/** Bold, italic and code marks are dropped: the output keeps the words, not the styling. */
const plain = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/\*(.+?)\*/g, '$1').replace(/`([^`]+)`/g, '$1');

export async function toDocx(md: string): Promise<Buffer> {
  const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  const children = parseMarkdown(md).map((b) => {
    if (b.kind === 'h') return new Paragraph({ heading: HEADINGS[b.level - 1], children: [new TextRun(plain(b.text))] });
    if (b.kind === 'li') return new Paragraph({ bullet: { level: 0 }, children: [new TextRun(plain(b.text))] });
    return new Paragraph({ children: [new TextRun(plain(b.text))] });
  });
  return Buffer.from(await Packer.toBuffer(new Document({ sections: [{ children }] })));
}

// Standard PDF fonts only cover WinAnsi: other characters are written as "?" rather than failing the whole file.
const winAnsiSafe = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFFŒœŸ–—‘’“”•€]/g, '?');

/** Greedy word wrap of one block to maxWidth points. */
function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (cur && font.widthOfTextAtSize(next, size) > maxWidth) { lines.push(cur); cur = word; }
    else cur = next;
  }
  lines.push(cur);
  return lines;
}

// A4 in points. Colours: dark ink for text, one blue accent for headings, bullets and rules, grey for chrome.
const PAGE = { w: 595.28, h: 841.89, mx: 62, top: 70, bottom: 64 };
const INK = rgb(0.13, 0.16, 0.22), ACCENT = rgb(0.24, 0.39, 0.87), MUTED = rgb(0.45, 0.48, 0.55), RULE = rgb(0.86, 0.88, 0.92);
const BODY = { size: 10.5, line: 15 };

/**
 * Lays out the Markdown as a letter-style A4 document: the first # heading is the title (with an accent rule),
 * later headings are set off by space and colour, bullets are drawn dots, and every page gets a running header
 * (after the first) and a footer with the page number.
 */
export async function toPdf(md: string): Promise<Uint8Array> {
  const blocks = parseMarkdown(md);
  const titleBlock = blocks.find((b): b is Extract<Block, { kind: 'h' }> => b.kind === 'h' && b.level === 1);
  const pdf = await PDFDocument.create();
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  if (titleBlock) pdf.setTitle(winAnsiSafe(plain(titleBlock.text)));
  const width = PAGE.w - 2 * PAGE.mx;
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;
  const runningTitle = titleBlock ? winAnsiSafe(plain(titleBlock.text)).slice(0, 90) : '';

  const newPage = () => {
    page = pdf.addPage([PAGE.w, PAGE.h]);
    pages.push(page);
    y = PAGE.h - PAGE.top;
    if (pages.length > 1 && runningTitle) {
      page.drawText(runningTitle, { x: PAGE.mx, y: PAGE.h - 40, size: 8, font: body, color: MUTED });
      page.drawLine({ start: { x: PAGE.mx, y: PAGE.h - 48 }, end: { x: PAGE.w - PAGE.mx, y: PAGE.h - 48 }, thickness: 0.5, color: RULE });
    }
  };
  const room = (h: number) => { if (y - h < PAGE.bottom) newPage(); };

  /** Draws one wrapped text block; returns nothing, moves y below it. */
  const paragraph = (text: string, font: PDFFont, size: number, lineH: number, color: ReturnType<typeof rgb>, indent = 0, bullet = false) => {
    const lines = wrap(winAnsiSafe(text), font, size, width - indent);
    lines.forEach((line, i) => {
      room(lineH);
      const baseline = y - size;
      if (i === 0 && bullet) page.drawCircle({ x: PAGE.mx + indent - 9, y: baseline + size * 0.32, size: 2.3, color: ACCENT });
      page.drawText(line, { x: PAGE.mx + indent, y: baseline, size, font, color });
      y -= lineH;
    });
  };

  newPage();
  for (const b of blocks) {
    if (b === titleBlock) {
      paragraph(plain(b.text), bold, 24, 30, INK);
      y -= 6;
      page.drawLine({ start: { x: PAGE.mx, y: y + 2 }, end: { x: PAGE.mx + 54, y: y + 2 }, thickness: 2.5, color: ACCENT });
      y -= 16;
    } else if (b.kind === 'h') {
      const size = b.level === 1 ? 16 : b.level === 2 ? 13 : 11;
      const before = b.level === 1 ? 20 : b.level === 2 ? 14 : 10;
      y -= before;
      room(size + 8);
      paragraph(plain(b.text), bold, size, size + 6, b.level === 2 ? INK : ACCENT);
      y -= 4;
    } else if (b.kind === 'li') {
      paragraph(plain(b.text), body, BODY.size, BODY.line, INK, 16, true);
      y -= 3;
    } else {
      paragraph(plain(b.text), body, BODY.size, BODY.line, INK);
      y -= 8;
    }
  }

  const total = pages.length;
  pages.forEach((p, i) => {
    p.drawLine({ start: { x: PAGE.mx, y: 44 }, end: { x: PAGE.w - PAGE.mx, y: 44 }, thickness: 0.5, color: RULE });
    const label = `${i + 1} / ${total}`;
    p.drawText(label, { x: PAGE.w - PAGE.mx - body.widthOfTextAtSize(label, 8), y: 30, size: 8, font: body, color: MUTED });
  });
  return pdf.save();
}
