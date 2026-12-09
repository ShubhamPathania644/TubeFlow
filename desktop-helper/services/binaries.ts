import { access, constants } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { BinaryStatus } from '@tubeflow/shared';
import { EXTRA_BIN_DIRS, run } from '../utils/exec.ts';

type BinaryName = BinaryStatus['name'];

const SPECS: Record<BinaryName, { versionArgs: string[]; parse: (out: string) => string | null; required: boolean }> = {
  'yt-dlp': { versionArgs: ['--version'], parse: (o) => o.trim().split('\n')[0] || null, required: true },
  ffmpeg: { versionArgs: ['-version'], parse: (o) => /ffmpeg version (\S+)/.exec(o)?.[1] ?? null, required: true },
  ffprobe: { versionArgs: ['-version'], parse: (o) => /ffprobe version (\S+)/.exec(o)?.[1] ?? null, required: true },
  // yt-dlp needs an external JS runtime to solve YouTube's player challenges; without it many formats are missing.
  deno: { versionArgs: ['--version'], parse: (o) => /deno (\S+)/.exec(o)?.[1] ?? null, required: false },
};

function searchDirs(): string[] {
  const env = process.env.TUBEFLOW_BIN_DIR ? [process.env.TUBEFLOW_BIN_DIR] : [];
  return [...new Set([...env, ...EXTRA_BIN_DIRS, ...(process.env.PATH ?? '').split(delimiter)].filter(Boolean))];
}

export async function locate(name: BinaryName): Promise<string | null> {
  for (const dir of searchDirs()) {
    const p = join(dir, name);
    try {
      await access(p, constants.X_OK);
      return p;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

export async function checkBinary(name: BinaryName): Promise<BinaryStatus> {
  const spec = SPECS[name];
  const path = await locate(name);
  if (!path) return { name, found: false, path: null, version: null, required: spec.required, error: 'Not found' };
  try {
    const r = await run(path, spec.versionArgs, { timeoutMs: 15_000 });
    const version = spec.parse(r.stdout + r.stderr);
    if (r.code !== 0 || !version) {
      return { name, found: true, path, version: null, required: spec.required, error: `Exited with code ${r.code}` };
    }
    return { name, found: true, path, version, required: spec.required };
  } catch (e) {
    return { name, found: true, path, version: null, required: spec.required, error: (e as Error).message };
  }
}

export async function checkAll(): Promise<BinaryStatus[]> {
  return Promise.all((['yt-dlp', 'ffmpeg', 'ffprobe', 'deno'] as const).map(checkBinary));
}

/** Resolve a required binary or throw a typed error the handler maps to BINARY_MISSING. */
export async function requireBinary(name: BinaryName): Promise<string> {
  const p = await locate(name);
  if (!p) throw Object.assign(new Error(`${name} is not installed. Install it with: brew install ${name}`), { code: 'BINARY_MISSING' });
  return p;
}
