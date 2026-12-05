import type { ContentPart } from '../../server/src/types.ts';
import { fileBlock, type Attachment } from './files.ts';

export const MAX_IMAGES = 4;

export function toContent(text: string, images: string[], files: Attachment[] = []): string | ContentPart[] {
  if (!images.length && !files.length) return text;
  return [
    ...(text ? [{ type: 'text' as const, text }] : []),
    ...files.map((f): ContentPart => ({ type: 'text', text: fileBlock(f) })),
    ...images.map((url): ContentPart => ({ type: 'image_url', image_url: { url } })),
  ];
}

// Downscales so the longest side is <= maxSide, re-encodes as JPEG 0.85 (keeps the request body small).
export async function fileToDataUrl(file: File, maxSide = 1568): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas indisponible');
  ctx.fillStyle = '#fff'; // JPEG has no alpha
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}
