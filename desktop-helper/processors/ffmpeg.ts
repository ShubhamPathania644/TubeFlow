import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ConversionSelfTest } from '@tubeflow/shared';
import { requireBinary as requireBin } from '../services/binaries.ts';
import { lastErrorLine, run } from '../utils/exec.ts';

/**
 * Parses `ffmpeg -progress pipe:1` key=value output into a 0..1 fraction of `durationSec`.
 * Returns a line handler; `onProgress` fires only on real `out_time_us` updates and on `progress=end`.
 */
export function ffmpegProgressParser(durationSec: number, onProgress: (fraction: number) => void) {
  const totalUs = durationSec * 1_000_000;
  return (line: string) => {
    const eq = line.indexOf('=');
    if (eq < 0) return;
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1);
    // ffmpeg emits both out_time_us and out_time_ms (both microseconds, despite the name); use one.
    if (key === 'out_time_us' && totalUs > 0) {
      const us = Number(value);
      if (Number.isFinite(us) && us >= 0) onProgress(Math.min(1, us / totalUs));
    } else if (key === 'progress' && value === 'end') {
      onProgress(1);
    }
  };
}

/**
 * End-to-end conversion check: synthesizes a short tone with ffmpeg's lavfi source, encodes it
 * to MP3 (libmp3lame, 192 kbps) while parsing real progress, then verifies the output with ffprobe.
 * No network, no fixtures, nothing simulated.
 */
export async function conversionSelfTest(): Promise<ConversionSelfTest> {
  const started = Date.now();
  const samples: number[] = [];
  const dir = await mkdtemp(join(tmpdir(), 'tubeflow-selftest-'));
  const out = join(dir, 'selftest.mp3');
  const durationSec = 120;
  try {
    const ffmpeg = await requireBin('ffmpeg');
    const ffprobe = await requireBin('ffprobe');
    const r = await run(
      ffmpeg,
      ['-hide_banner', '-nostdin', '-nostats', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${durationSec}`,
        '-c:a', 'libmp3lame', '-b:a', '192k', '-stats_period', '0.02', '-progress', 'pipe:1', out],
      { timeoutMs: 30_000, onStdoutLine: ffmpegProgressParser(durationSec, (f) => samples.push(Number(f.toFixed(4)))) },
    );
    if (r.code !== 0) throw new Error(lastErrorLine(r.stderr));

    const { size } = await stat(out);
    const p = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,bit_rate', '-of', 'json', out], { timeoutMs: 15_000 });
    const stream = (JSON.parse(p.stdout) as { streams?: { codec_name?: string; bit_rate?: string }[] }).streams?.[0];
    const codec = stream?.codec_name ?? null;
    const bitrate = stream?.bit_rate ? Number(stream.bit_rate) : null;
    const ok = codec === 'mp3' && size > 0 && samples.at(-1) === 1;
    return {
      ok,
      progressSamples: samples,
      outputBytes: size,
      outputCodec: codec,
      outputBitrate: bitrate,
      durationMs: Date.now() - started,
      ...(ok ? {} : { error: 'Output did not verify as a complete MP3' }),
    };
  } catch (e) {
    return {
      ok: false, progressSamples: samples, outputBytes: null, outputCodec: null, outputBitrate: null,
      durationMs: Date.now() - started, error: (e as Error).message,
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
