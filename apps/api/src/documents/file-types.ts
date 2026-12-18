/** Accepted upload types. The file's first bytes must match its extension. */
const TYPES: Record<string, { contentType: string; magic: number[] }> = {
  pdf: { contentType: 'application/pdf', magic: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  png: { contentType: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  jpg: { contentType: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  jpeg: { contentType: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  docx: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [0x50, 0x4b, 0x03, 0x04] },
  xlsx: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [0x50, 0x4b, 0x03, 0x04] },
};

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
export const ACCEPTED_EXTENSIONS = Object.keys(TYPES);

export function detectFileType(fileName: string, bytes: Buffer): { contentType: string } | null {
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  const t = TYPES[ext];
  if (!t || bytes.length < t.magic.length) return null;
  return t.magic.every((b, i) => bytes[i] === b) ? { contentType: t.contentType } : null;
}

/** A file name safe to show and to put in a Content-Disposition header. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'document';
  const cleaned = base.replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 150);
  return cleaned || 'document';
}
