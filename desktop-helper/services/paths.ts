/**
 * Where the helper may write and what it may open. Everything the extension sends is re-validated here:
 * output folders must be inside the user's home folder or an external volume, and only existing media
 * files (or folders, when revealing) can be opened.
 */
import { access, constants, mkdir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, extname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { MEDIA_EXTENSIONS, type OutputDirInfo } from '@tubeflow/shared';

export const DEFAULT_OUTPUT_DIR = join(homedir(), 'Downloads', 'TubeFlow');
export const PARTIAL_DIR_NAME = '.tubeflow-partial';

export class PathError extends Error {
  readonly code = 'INVALID_PATH' as const;
}

async function roots(): Promise<string[]> {
  const list = [homedir(), '/Volumes'];
  if (process.env.TUBEFLOW_EXTRA_ROOT) list.push(process.env.TUBEFLOW_EXTRA_ROOT); // tests only
  return Promise.all(list.map((r) => realpath(r).catch(() => r)));
}

function isWithin(child: string, parent: string) {
  const rel = relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** realpath of the deepest existing ancestor, plus the not-yet-existing remainder. */
async function resolveReal(p: string): Promise<string> {
  let cur = p;
  const rest: string[] = [];
  for (;;) {
    try {
      return join(await realpath(cur), ...rest.reverse());
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return p;
      rest.push(cur.slice(parent.length).replace(/^\/+/, ''));
      cur = parent;
    }
  }
}

async function assertAllowed(p: string) {
  if (!isAbsolute(p)) throw new PathError('Path must be absolute.');
  const real = await resolveReal(normalize(p));
  const allowed = await roots();
  if (!allowed.some((r) => isWithin(real, r))) throw new PathError('Choose a folder inside your home folder or on an external drive.');
  if (real.split(sep).includes(PARTIAL_DIR_NAME)) throw new PathError('That folder is reserved for partial downloads.');
  return real;
}

export async function resolveOutputDir(input: string | null, create: boolean): Promise<string> {
  const real = await assertAllowed(input ?? DEFAULT_OUTPUT_DIR);
  if (create) await mkdir(real, { recursive: true });
  return real;
}

export async function describeOutputDir(input: string | null): Promise<OutputDirInfo> {
  const path = await resolveOutputDir(input, false);
  let exists = false;
  let writable = false;
  try {
    exists = (await stat(path)).isDirectory();
    await access(path, constants.W_OK);
    writable = exists;
  } catch {
    // A missing default folder is created on first download; check its parent instead.
    if (!exists) writable = await access(dirname(path), constants.W_OK).then(() => true, () => false);
  }
  return { path, isDefault: input === null, exists, writable };
}

export function partialDirFor(outputDir: string, jobId: string) {
  return join(outputDir, PARTIAL_DIR_NAME, jobId);
}

/** Validate a path before `open`ing it: must exist inside allowed roots; plain opens are limited to media files and folders. */
export async function assertOpenable(p: string, reveal: boolean): Promise<string> {
  const real = await assertAllowed(p);
  let s;
  try {
    s = await stat(real);
  } catch {
    throw Object.assign(new Error('The file no longer exists. It may have been moved or deleted.'), { code: 'NOT_FOUND' });
  }
  if (!reveal && s.isFile() && !MEDIA_EXTENSIONS.includes(extname(real).slice(1).toLowerCase())) {
    throw new PathError('Only media files can be opened.');
  }
  return real;
}

export async function existsMany(paths: string[]): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  await Promise.all(
    paths.map(async (p) => {
      out[p] = await stat(p).then((s) => s.isFile() || s.isDirectory(), () => false);
    }),
  );
  return out;
}
