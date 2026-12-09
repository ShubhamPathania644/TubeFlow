import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { delimiter } from 'node:path';
import { forgetChild, rememberChild } from '../services/orphans.ts';

/**
 * Chrome launches native hosts with launchd's minimal PATH, so Homebrew locations are added
 * explicitly. yt-dlp also needs this to find ffmpeg and a JS runtime (deno).
 * PYTHONUNBUFFERED: without it yt-dlp's progress lines sit in a pipe buffer until exit.
 */
export const EXTRA_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

export function childEnv(): NodeJS.ProcessEnv {
  const parts = [...EXTRA_BIN_DIRS, ...(process.env.PATH ?? '').split(delimiter)].filter(Boolean);
  return { ...process.env, PATH: [...new Set(parts)].join(delimiter), PYTHONUNBUFFERED: '1' };
}

const running = new Set<ChildProcess>();

/**
 * Spawn a child in its own process group (so yt-dlp's ffmpeg sub-processes can be signalled together),
 * tracked for cleanup on exit and recorded on disk so a crashed helper's orphans are reaped next start.
 */
export function spawnTracked(cmd: string, args: string[], opts: SpawnOptions = {}): ChildProcess {
  const child = spawn(cmd, args, { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: true, ...opts });
  running.add(child);
  if (child.pid) rememberChild(child.pid);
  child.on('exit', () => {
    running.delete(child);
    if (child.pid) forgetChild(child.pid);
  });
  child.on('error', () => running.delete(child));
  return child;
}

/** Signal a tracked child's whole process group. */
export function signalGroup(child: ChildProcess, signal: NodeJS.Signals) {
  if (!child.pid || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* gone */
    }
  }
}

/** Kill every child we started. Called when Chrome disconnects so no orphan processes remain. */
export function killAllChildren() {
  for (const c of running) signalGroup(c, 'SIGTERM');
}

export interface RunOptions {
  timeoutMs: number;
  maxOutputBytes?: number;
  onStdoutLine?: (line: string) => void;
  onSpawn?: (child: ChildProcess) => void;
}

export interface RunResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export function run(cmd: string, args: string[], opts: RunOptions): Promise<RunResult> {
  const max = opts.maxOutputBytes ?? 16 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    const child = spawnTracked(cmd, args);
    opts.onSpawn?.(child);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outLen = 0;
    let errLen = 0;
    let lineBuf = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      signalGroup(child, 'SIGKILL');
    }, opts.timeoutMs);

    child.stdout!.on('data', (b: Buffer) => {
      if (outLen < max) {
        out.push(b);
        outLen += b.length;
      }
      if (opts.onStdoutLine) {
        lineBuf += b.toString('utf8');
        let i: number;
        while ((i = lineBuf.indexOf('\n')) >= 0) {
          opts.onStdoutLine(lineBuf.slice(0, i).trimEnd());
          lineBuf = lineBuf.slice(i + 1);
        }
      }
    });
    child.stderr!.on('data', (b: Buffer) => {
      if (errLen < max) {
        err.push(b);
        errLen += b.length;
      }
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (lineBuf && opts.onStdoutLine) opts.onStdoutLine(lineBuf.trimEnd());
      if (outLen >= max) return reject(new Error(`${cmd} produced more than ${max} bytes of output`));
      resolve({ code, signal, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8'), timedOut });
    });
  });
}

/** Last meaningful line of stderr, for user-facing error messages. */
export function lastErrorLine(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  const err = [...lines].reverse().find((l) => /^ERROR:/i.test(l));
  return (err ?? lines.at(-1) ?? 'Unknown error')
    .replace(/^ERROR:\s*/i, '')
    .replace(/^\[[^\]]+\]\s*[A-Za-z0-9_-]{11}:\s*/, '')
    .slice(0, 500);
}
