import { afterEach, describe, expect, it } from 'vitest';
import { DiagnosticsResultSchema, HelloResultSchema, PROTOCOL_VERSION, ProbeResultSchema } from '@tubeflow/shared';
import { HostClient } from './hostClient.ts';

let host: HostClient | undefined;
afterEach(() => host?.proc.kill());

describe('native messaging host', () => {
  it('answers hello with a valid HelloResult', async () => {
    host = new HostClient();
    const res = await host.request({ id: 'h1', type: 'hello', protocolVersion: PROTOCOL_VERSION });
    expect(res).toMatchObject({ id: 'h1', ok: true });
    expect(HelloResultSchema.parse(res.result).protocolVersion).toBe(PROTOCOL_VERSION);
  });

  it('refuses a protocol version mismatch', async () => {
    host = new HostClient();
    const res = await host.request({ id: 'h2', type: 'hello', protocolVersion: 999 });
    expect(res).toMatchObject({ id: 'h2', ok: false, error: { code: 'PROTOCOL_MISMATCH' } });
  });

  it('rejects malformed JSON, unknown types and extra fields without crashing', async () => {
    host = new HostClient();
    const nextReply = host.next();
    host.sendRaw(Buffer.from('{not json'));
    expect(await nextReply).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await host.request({ id: 'x', type: 'rm -rf' })).toMatchObject({ id: 'x', ok: false, error: { code: 'BAD_REQUEST' } });
    expect(await host.request({ id: 'y', type: 'diagnostics', extra: 1 })).toMatchObject({ id: 'y', ok: false, error: { code: 'BAD_REQUEST' } });
    // still alive afterwards
    expect(await host.request({ id: 'z', type: 'hello', protocolVersion: PROTOCOL_VERSION })).toMatchObject({ ok: true });
  });

  it('rejects probe URLs outside the source allowlist before running anything', async () => {
    host = new HostClient();
    for (const url of ['https://example.com/video.mp4', 'file:///etc/passwd', 'https://youtube.com.evil.net/watch?v=jNQXAC9IVRw', '--exec=touch /tmp/pwned']) {
      const res = await host.request({ id: 'p', type: 'probe', url });
      expect(res, url).toMatchObject({ ok: false, error: { code: 'UNSUPPORTED_SOURCE' } });
    }
  });

  it('exits when Chrome closes stdin', async () => {
    host = new HostClient();
    await host.request({ id: 'h', type: 'hello', protocolVersion: PROTOCOL_VERSION });
    host.close();
    expect(await host.exited()).toBe(0);
  });

  it('exits on an oversized frame header instead of buffering it', async () => {
    host = new HostClient();
    const h = Buffer.alloc(4);
    h.writeUInt32LE(50 * 1024 * 1024, 0);
    host.proc.stdin.write(h);
    expect(await host.exited()).toBe(1);
  });

  it('diagnostics finds yt-dlp/ffmpeg/ffprobe under a minimal PATH and runs a real MP3 conversion', async () => {
    host = new HostClient();
    const res = await host.request({ id: 'd', type: 'diagnostics' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    const d = DiagnosticsResultSchema.parse(res.result);
    for (const name of ['yt-dlp', 'ffmpeg', 'ffprobe']) {
      expect(d.binaries.find((b) => b.name === name), name).toMatchObject({ found: true });
    }
    expect(d.conversionSelfTest).toMatchObject({ ok: true, outputCodec: 'mp3' });
    const s = d.conversionSelfTest.progressSamples;
    expect(s.at(-1)).toBe(1);
    expect(s.every((v, i) => i === 0 || v >= s[i - 1]!)).toBe(true); // monotonic
    expect(d.ready).toBe(true);
  }, 60_000);

  // Hits YouTube over the network; opt in with TUBEFLOW_NETWORK_TESTS=1.
  it.runIf(process.env.TUBEFLOW_NETWORK_TESTS === '1')(
    'probes real YouTube metadata through yt-dlp',
    async () => {
      host = new HostClient();
      const res = await host.request({ id: 'n', type: 'probe', url: 'https://youtu.be/jNQXAC9IVRw' });
      expect(res.ok, JSON.stringify(res)).toBe(true);
      const p = ProbeResultSchema.parse(res.result);
      expect(p).toMatchObject({ kind: 'video', id: 'jNQXAC9IVRw' });
      if (p.kind === 'video') {
        expect(p.durationSec).toBeGreaterThan(0);
        expect(p.videoHeights.length).toBeGreaterThan(0);
        expect(p.hasAudio).toBe(true);
        // The streams a best-quality download gets, as yt-dlp selects them.
        expect(p.source.video?.height).toBe(Math.max(...p.videoHeights));
        expect(p.source.video?.codec).toBeTruthy();
        expect(p.source.audio?.codec).toMatch(/opus|mp4a/);
        expect(p.source.audio?.kbps).toBeGreaterThan(0);
      }
    },
    120_000,
  );
});
