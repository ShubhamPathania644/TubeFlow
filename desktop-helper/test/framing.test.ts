import { describe, expect, it } from 'vitest';
import { encodeFrame, FrameDecoder } from '../src/nativeMessaging.ts';

describe('FrameDecoder', () => {
  it('reassembles frames split across arbitrary chunk boundaries', () => {
    const bytes = Buffer.concat([encodeFrame({ a: 1 }), encodeFrame({ b: 'ü✓' }), encodeFrame({ c: [1, 2] })]);
    const d = new FrameDecoder();
    const out: string[] = [];
    for (let i = 0; i < bytes.length; i += 3) out.push(...d.push(bytes.subarray(i, i + 3)));
    expect(out.map((s) => JSON.parse(s))).toEqual([{ a: 1 }, { b: 'ü✓' }, { c: [1, 2] }]);
  });

  it('refuses to encode messages above Chrome’s 1 MB limit', () => {
    expect(() => encodeFrame({ big: 'x'.repeat(1024 * 1024) })).toThrow(/1 MB/);
  });
});

import { ffmpegProgressParser } from '../processors/ffmpeg.ts';

describe('ffmpegProgressParser', () => {
  it('converts out_time_us to a fraction and reports end', () => {
    const seen: number[] = [];
    const feed = ffmpegProgressParser(10, (f) => seen.push(f));
    ['frame=0', 'out_time_us=2500000', 'out_time_us=N/A', 'progress=continue', 'out_time_us=5000000', 'progress=end'].forEach(feed);
    expect(seen).toEqual([0.25, 0.5, 1]);
  });
});
