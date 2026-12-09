import { spawn, type ChildProcess } from 'node:child_process';
import { delimiter } from 'node:path';

/**
 * Chrome launches native hosts with launchd's minimal PATH, so Homebrew locations are added
 * explicitly. yt-dlp also needs this to find ffmpeg and a JS runtime (deno).
 */
export const EXTRA_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

export function childEnv(): NodeJS.ProcessEnv {
  const parts = [...EXTRA_BIN_DIRS, ...(process.env.PATH ?? '').split(delimiter)].filter(Boolean);
  return { ...process.env, PATH: [...new Set(parts)].join(delimiter) };
}

const running = new Set<ChildProcess>();

/** Kill every child we started. Called when Chrome disconnects so no orphan processes remain. */
export function killAllChildren() {
  for (const c of running) c.kill('SIGTERM');
}

export interface RunOptions {
  timeoutMs: number;
  maxOutputBytes?: number;
  onStdoutLine?: (line: string) => void;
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
    const child = spawn(cmd, args, { env: childEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outLen = 0;
    let errLen = 0;
    let lineBuf = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, opts.timeoutMs);

    child.stdout.on('data', (b: Buffer) => {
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
    child.stderr.on('data', (b: Buffer) => {
      if (errLen < max) {
        err.push(b);
        errLen += b.length;
      }
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      running.delete(child);
      reject(e);
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      running.delete(child);
      if (outLen >= max) return reject(new Error(`${cmd} produced more than ${max} bytes of output`));
      resolve({
        code,
        signal,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        timedOut,
      });
    });
  });
}

/** Last meaningful line of stderr, for user-facing error messages. */
export function lastErrorLine(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter(Boolean);
  const err = [...lines].reverse().find((l) => /^ERROR:/i.test(l));
  return (err ?? lines.at(-1) ?? 'Unknown error').replace(/^ERROR:\s*/i, '').slice(0, 500);
}
