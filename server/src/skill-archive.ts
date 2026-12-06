import { inflateRawSync } from 'node:zlib';

export type SkillArchiveFile = { path: string; content: Buffer };

const MAX_ARCHIVE = 5 * 1024 * 1024;
const MAX_FILE = 200 * 1024;
const MAX_TOTAL = 1024 * 1024;
const MAX_FILES = 50;

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Extracts a deliberately small, unencrypted ZIP subset without writing archive paths to disk. */
export function readSkillZip(archive: Buffer): SkillArchiveFile[] {
  if (!Buffer.isBuffer(archive) || archive.length < 22 || archive.length > MAX_ARCHIVE)
    throw new Error('Archive ZIP invalide ou supérieure à 5 Mo.');
  const min = Math.max(0, archive.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = archive.length - 22; i >= min; i--) {
    if (archive.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Fin d’archive ZIP introuvable.');
  const disk = archive.readUInt16LE(eocd + 4);
  const centralDisk = archive.readUInt16LE(eocd + 6);
  const diskEntries = archive.readUInt16LE(eocd + 8);
  const entriesCount = archive.readUInt16LE(eocd + 10);
  const centralSize = archive.readUInt32LE(eocd + 12);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  const commentLength = archive.readUInt16LE(eocd + 20);
  if (disk || centralDisk || diskEntries !== entriesCount || entriesCount === 0xffff
    || centralSize === 0xffffffff || centralOffset === 0xffffffff
    || eocd + 22 + commentLength !== archive.length || entriesCount > MAX_FILES + 20
    || centralOffset + centralSize > eocd)
    throw new Error('Archive multi-volume, ZIP64 ou structure ZIP invalide/non prise en charge.');

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const files: SkillArchiveFile[] = [];
  let cursor = centralOffset;
  let total = 0;
  for (let index = 0; index < entriesCount; index++) {
    if (cursor + 46 > centralOffset + centralSize || archive.readUInt32LE(cursor) !== 0x02014b50)
      throw new Error('Répertoire central ZIP invalide.');
    const madeBy = archive.readUInt16LE(cursor + 4);
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const expectedCrc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const entryCommentLength = archive.readUInt16LE(cursor + 32);
    const startDisk = archive.readUInt16LE(cursor + 34);
    const externalAttributes = archive.readUInt32LE(cursor + 38);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const end = cursor + 46 + nameLength + extraLength + entryCommentLength;
    if (end > centralOffset + centralSize || startDisk !== 0 || compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff)
      throw new Error('Entrée ZIP tronquée, multi-volume ou ZIP64 non prise en charge.');
    if (flags & (1 | 0x40 | 0x2000)) throw new Error('Les archives ZIP chiffrées ne sont pas acceptées.');
    if (method !== 0 && method !== 8) throw new Error('Méthode de compression ZIP non prise en charge.');
    const rawName = archive.subarray(cursor + 46, cursor + 46 + nameLength);
    const name = decoder.decode(rawName);
    cursor = end;
    const unixMode = madeBy >> 8 === 3 ? externalAttributes >>> 16 : 0;
    if ((unixMode & 0xf000) === 0xa000) throw new Error('Les liens symboliques sont interdits dans un Skill.');
    if (unixMode && (unixMode & 0xf000) !== 0x8000 && (unixMode & 0xf000) !== 0x4000)
      throw new Error('Les fichiers spéciaux sont interdits dans un Skill.');
    if (name.endsWith('/')) continue;
    if (!name || name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name)
      || name.split('/').some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))
      || name.includes(':'))
      throw new Error('Chemin de fichier dangereux dans l’archive ZIP.');
    if (uncompressedSize > MAX_FILE || (compressedSize === 0 && uncompressedSize > 0)
      || (compressedSize > 0 && uncompressedSize / compressedSize > 100))
      throw new Error('Fichier ZIP trop volumineux ou taux de compression excessif.');
    total += uncompressedSize;
    if (total > MAX_TOTAL) throw new Error('Un Skill ne peut pas dépasser 1 Mo décompressé.');
    if (files.length >= MAX_FILES) throw new Error('Un Skill ne peut pas contenir plus de 50 fichiers.');
    if (localOffset + 30 > centralOffset || archive.readUInt32LE(localOffset) !== 0x04034b50)
      throw new Error('En-tête local ZIP invalide.');
    const localFlags = archive.readUInt16LE(localOffset + 6);
    const localMethod = archive.readUInt16LE(localOffset + 8);
    if (localFlags !== flags || localMethod !== method) throw new Error('En-têtes ZIP local et central incohérents.');
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > centralOffset || !archive.subarray(localOffset + 30, localOffset + 30 + localNameLength).equals(rawName))
      throw new Error('Données locales ZIP incohérentes.');
    const compressed = archive.subarray(dataStart, dataEnd);
    let content: Buffer;
    try {
      content = method === 0 ? Buffer.from(compressed) : inflateRawSync(compressed, { maxOutputLength: MAX_FILE });
    } catch { throw new Error('Impossible de décompresser un fichier ZIP.'); }
    if (content.length !== uncompressedSize || crc32(content) !== expectedCrc)
      throw new Error('Taille ou checksum ZIP invalide.');
    files.push({ path: name, content });
  }
  if (cursor !== centralOffset + centralSize) throw new Error('Répertoire central ZIP incohérent.');
  if (!files.some((file) => file.path === 'SKILL.md'))
    throw new Error('Le ZIP doit contenir SKILL.md à la racine du Skill (sans dossier parent).');
  return files;
}
