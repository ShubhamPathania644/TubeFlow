/**
 * Cover art: yt-dlp saves the video's thumbnail next to the media (as JPEG); this module puts it inside the
 * finished file, with title/artist tags, so Finder, Music, phones and car stereos show it.
 *
 * Embedding never fails a download: a missing or unreadable thumbnail, or a container that can't hold one,
 * just leaves the file without a cover.
 *
 *  MP4 / M4A    attached picture stream (iTunes "covr"), stream copy — no re-encoding
 *  Opus / Ogg   METADATA_BLOCK_PICTURE comment (how Ogg carries cover art; FFmpeg can't write a picture stream there)
 *  MP3          done during conversion (see convertToMp3's `cover`)
 *  WebM         not supported by the format, so Original video keeps no cover
 */
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { requireBinary } from '../services/binaries.ts';
import { lastErrorLine, run } from '../utils/exec.ts';

/** yt-dlp writes the thumbnail as media.jpg, because downloads use the template media.%(ext)s. */
export const COVER_FILE = 'media.jpg';

export async function findCover(workDir: string): Promise<string | null> {
  const p = join(workDir, COVER_FILE);
  return (await stat(p).then((s) => s.isFile() && s.size > 0, () => false)) ? p : null;
}

/** Width and height of a JPEG FFmpeg can read, or null if it isn't one. */
export async function probeJpeg(file: string): Promise<{ width: number; height: number } | null> {
  const ffprobe = await requireBinary('ffprobe');
  const r = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', file], { timeoutMs: 15_000 });
  if (r.code !== 0) return null;
  try {
    const s = (JSON.parse(r.stdout) as { streams?: { codec_name?: string; width?: number; height?: number }[] }).streams?.[0];
    return s?.codec_name === 'mjpeg' && s.width && s.height ? { width: s.width, height: s.height } : null;
  } catch {
    return null;
  }
}

/** A FLAC picture block for a front cover, base64-encoded: the value of an Ogg METADATA_BLOCK_PICTURE comment. */
export function pictureBlock(jpeg: Buffer, width: number, height: number): string {
  const mime = Buffer.from('image/jpeg');
  const desc = Buffer.from('Cover (front)');
  const b = Buffer.alloc(32 + mime.length + desc.length + jpeg.length);
  let o = 0;
  const u32 = (v: number) => (o = b.writeUInt32BE(v, o));
  const bytes = (x: Buffer) => (o += x.copy(b, o));
  u32(3); // picture type 3 = front cover
  u32(mime.length);
  bytes(mime);
  u32(desc.length);
  bytes(desc);
  u32(width);
  u32(height);
  u32(24); // colour depth
  u32(0); // not an indexed-colour image
  u32(jpeg.length);
  bytes(jpeg);
  return b.toString('base64');
}

/** Escape a value for FFmpeg's ffmetadata file format. */
const ffmeta = (v: string) => v.replace(/[\\=;#\n]/g, (c) => `\\${c}`);

export type CoverResult = { embedded: true } | { embedded: false; reason: string };

/**
 * Put `cover` and title/artist tags into `file` (replaced in place). Never throws for media reasons;
 * the result says whether the cover went in and, if not, why.
 */
export async function embedCover(opts: { file: string; cover: string; title: string; artist: string | null }): Promise<CoverResult> {
  const ext = extname(opts.file).toLowerCase();
  const kind = ['.mp4', '.m4a', '.m4v', '.mov'].includes(ext) ? 'mp4' : ['.opus', '.ogg', '.oga'].includes(ext) ? 'ogg' : null;
  if (!kind) return { embedded: false, reason: `${ext || 'this'} files can't hold cover art` };
  const size = await probeJpeg(opts.cover);
  if (!size) return { embedded: false, reason: 'the thumbnail is not a readable JPEG' };

  const ffmpeg = await requireBinary('ffmpeg');
  const tmp = `${opts.file}.cover${ext}`;
  const meta = `${opts.file}.ffmeta`;
  const tags = ['-metadata', `title=${opts.title}`, ...(opts.artist ? ['-metadata', `artist=${opts.artist}`] : [])];
  let args: string[];
  if (kind === 'mp4') {
    const streams = await streamCount(opts.file);
    if (streams === null) return { embedded: false, reason: 'could not read the file' };
    args = ['-i', opts.file, '-i', opts.cover, '-map', '0', '-map', '1:v:0', '-c', 'copy', `-disposition:${streams}`, 'attached_pic', ...tags];
  } else {
    await writeFile(meta, `;FFMETADATA1\nMETADATA_BLOCK_PICTURE=${ffmeta(pictureBlock(await readFile(opts.cover), size.width, size.height))}\n`);
    args = ['-i', opts.file, '-i', meta, '-map', '0:a', '-map_metadata', '1', '-c', 'copy', ...tags];
  }
  try {
    const r = await run(ffmpeg, ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args, tmp], { timeoutMs: 30 * 60 * 1000 });
    if (r.code !== 0) return { embedded: false, reason: r.stderr.trim() ? lastErrorLine(r.stderr) : `ffmpeg exited (${r.signal ?? `code ${r.code}`})` };
    await rename(tmp, opts.file);
    return { embedded: true };
  } finally {
    await rm(tmp, { force: true });
    await rm(meta, { force: true });
  }
}

async function streamCount(file: string): Promise<number | null> {
  const ffprobe = await requireBinary('ffprobe');
  const r = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { timeoutMs: 15_000 });
  return r.code === 0 ? r.stdout.trim().split('\n').filter(Boolean).length : null;
}
