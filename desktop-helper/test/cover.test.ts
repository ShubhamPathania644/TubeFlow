/**
 * Cover art with the real FFmpeg on generated media (no network): every format TubeFlow produces either
 * carries the thumbnail afterwards, or is left playable without it.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { embedCover, pictureBlock, probeJpeg } from '../processors/cover.ts';
import { thumbnailArgs } from '../processors/download.ts';
import { convertToMp3 } from '../processors/ffmpeg.ts';

const dir = mkdtempSync(join(tmpdir(), 'tubeflow-cover-'));
process.env.TUBEFLOW_STATE_DIR = join(dir, 'state'); // keep our ffmpeg PIDs out of the real helper's records
const ff = (...a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
const probe = (f: string) =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height:stream_disposition=attached_pic:stream_tags=title,artist:format_tags=title,artist', '-of', 'json', f]).toString()) as {
    streams: { codec_type: string; codec_name: string; width?: number; height?: number; disposition: { attached_pic: number }; tags?: Record<string, string> }[];
    format: { tags?: Record<string, string> };
  };
const cover = (f: string) => probe(f).streams.find((s) => s.disposition.attached_pic === 1);
/** Title/artist wherever the container keeps them (Ogg: on the audio stream; MP4/MP3: on the file). */
const tags = (f: string) => {
  const info = probe(f);
  const audio = info.streams.find((s) => s.codec_type === 'audio')?.tags ?? {};
  return Object.fromEntries(Object.entries({ ...audio, ...info.format.tags }).map(([k, v]) => [k.toLowerCase(), v]));
};
const p = (name: string) => join(dir, name);
const sine = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2'];

beforeAll(() => {
  ff('-f', 'lavfi', '-i', 'testsrc=size=480x360:rate=1', '-frames:v', '1', p('cover.jpg'));
  ff(...sine, '-c:a', 'libopus', p('a.opus'));
  ff(...sine, '-c:a', 'aac', p('a.m4a'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=2', ...sine, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', p('v.mp4'));
  ff('-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=25:duration=1', '-c:v', 'libvpx-vp9', p('v.webm'));
  writeFileSync(p('broken.jpg'), 'not a picture');
});

const meta = { title: 'Song = One; #1', artist: 'Some Artist' };

describe('cover art', () => {
  it('asks yt-dlp for the thumbnail except for Original video', () => {
    expect(thumbnailArgs({ type: 'mp3', videoQuality: 'best', audioBitrate: 320 })).toEqual(['--write-thumbnail', '--convert-thumbnails', 'jpg']);
    expect(thumbnailArgs({ type: 'mp4', videoQuality: '720p', audioBitrate: 192 })).toContain('--write-thumbnail');
    expect(thumbnailArgs({ type: 'original', videoQuality: 'best', audioBitrate: 192 })).toEqual([]);
  });

  it('reads JPEG size and rejects non-images', async () => {
    expect(await probeJpeg(p('cover.jpg'))).toEqual({ width: 480, height: 360 });
    expect(await probeJpeg(p('broken.jpg'))).toBeNull();
  });

  it('builds a FLAC picture block', () => {
    const b = Buffer.from(pictureBlock(Buffer.from([1, 2, 3]), 10, 20), 'base64');
    expect(b.readUInt32BE(0)).toBe(3);
    expect(b.subarray(8, 18).toString()).toBe('image/jpeg');
    expect(b.readUInt32BE(b.length - 7)).toBe(3);
    expect([...b.subarray(b.length - 3)]).toEqual([1, 2, 3]);
  });

  it.each(['v.mp4', 'a.m4a', 'a.opus'])('embeds the cover and tags in %s without re-encoding', async (name) => {
    const media = (f: string) => probe(f).streams.filter((s) => s.disposition.attached_pic === 0).map(({ tags: _, ...s }) => s);
    const before = media(p(name));
    expect(await embedCover({ file: p(name), cover: p('cover.jpg'), ...meta })).toEqual({ embedded: true });
    expect(cover(p(name))).toMatchObject({ codec_name: 'mjpeg', width: 480, height: 360 });
    expect(media(p(name))).toEqual(before);
    expect(tags(p(name))).toMatchObject(meta);
  });

  it('embeds the cover while converting to MP3', async () => {
    await convertToMp3({ input: p('a.opus'), output: p('out.mp3'), bitrateKbps: 192, ...meta, cover: p('cover.jpg'), durationSec: 2, onProgress: () => {}, onChild: () => {} });
    expect(cover(p('out.mp3'))).toMatchObject({ codec_name: 'mjpeg', width: 480 });
    expect(probe(p('out.mp3')).streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('mp3');
    expect(tags(p('out.mp3'))).toMatchObject(meta);
  });

  it('leaves files alone when the cover can’t go in', async () => {
    const webm = readFileSync(p('v.webm'));
    expect(await embedCover({ file: p('v.webm'), cover: p('cover.jpg'), ...meta })).toMatchObject({ embedded: false });
    expect(readFileSync(p('v.webm')).equals(webm)).toBe(true);
    const m4a = readFileSync(p('a.m4a'));
    expect(await embedCover({ file: p('a.m4a'), cover: p('broken.jpg'), ...meta })).toEqual({ embedded: false, reason: 'the thumbnail is not a readable JPEG' });
    expect(readFileSync(p('a.m4a')).equals(m4a)).toBe(true);
  });
});
