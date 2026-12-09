/**
 * File-name handling shared by the helper (which writes files) and the extension (which shows names).
 */

const MAX_NAME_BYTES = 200;

/** Turn a video title into a safe, readable file name stem (no extension). */
export function sanitizeFileName(title: string, fallback = 'video'): string {
  let s = title
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[/\\]/g, '-') // path separators
    .replace(/[:*?"<>|]/g, '') // characters Finder/Windows reject or that break shells
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s-]+|[.\s]+$/g, ''); // no hidden files, no trailing dots/spaces
  // Trim to a byte budget without splitting a multi-byte character.
  const enc = new TextEncoder();
  while (enc.encode(s).length > MAX_NAME_BYTES) s = Array.from(s).slice(0, -1).join('').trimEnd();
  return s || fallback;
}

export const MEDIA_EXTENSIONS = ['mp4', 'mp3', 'm4a', 'webm', 'mkv', 'opus', 'ogg', 'mov'];
