/**
 * If the helper is killed abruptly (crash, force quit), its yt-dlp/ffmpeg children keep running and
 * would collide with a resumed job writing the same .part files. Each helper records its child PIDs in its own
 * file (children-<helper pid>.json); at start, a helper terminates the recorded processes of helpers that are no
 * longer running. Helpers that are still running (TubeFlow open in another Chrome profile) are left alone.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const stateDir = () =>
  process.env.TUBEFLOW_STATE_DIR ??
  (process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'TubeFlow') : join(homedir(), '.local', 'state', 'tubeflow'));
const ownFile = () => join(stateDir(), `children-${process.pid}.json`);

const pids = new Set<number>();

function save() {
  try {
    if (!pids.size) {
      rmSync(ownFile(), { force: true });
      return;
    }
    mkdirSync(stateDir(), { recursive: true });
    writeFileSync(ownFile(), JSON.stringify([...pids]));
  } catch {
    /* best effort */
  }
}

export function rememberChild(pid: number) {
  pids.add(pid);
  save();
}

export function forgetChild(pid: number) {
  if (pids.delete(pid)) save();
}

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** Child lists left by helpers that are gone. `children.json` is the single shared list older versions wrote. */
function orphanLists(): string[] {
  let names: string[];
  try {
    names = readdirSync(stateDir());
  } catch {
    return [];
  }
  return names
    .filter((n) => {
      if (n === 'children.json') return true;
      const owner = /^children-(\d+)\.json$/.exec(n)?.[1];
      return owner !== undefined && Number(owner) !== process.pid && !isAlive(Number(owner));
    })
    .map((n) => join(stateDir(), n));
}

/** Returns the PIDs that were terminated. */
export function reapOrphans(): number[] {
  const lists = orphanLists();
  const recorded: number[] = [];
  for (const f of lists) {
    try {
      recorded.push(...(JSON.parse(readFileSync(f, 'utf8')) as number[]));
    } catch {
      /* unreadable: nothing to do */
    }
  }
  const killed: number[] = [];
  for (const pid of recorded) {
    if (!Number.isInteger(pid) || pid <= 1) continue;
    let command = '';
    try {
      command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' }).trim();
    } catch {
      continue; // not running
    }
    // Only touch processes that are still ours (PIDs get reused).
    if (!/yt-dlp|ffmpeg|ffprobe/.test(command)) continue;
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        continue;
      }
    }
    killed.push(pid);
  }
  // Wait for them to actually exit so a resumed job never shares .part files with a dying process.
  const deadline = Date.now() + 2000;
  while (killed.some(isAlive) && Date.now() < deadline) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  for (const pid of killed.filter(isAlive)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        /* gone */
      }
    }
  }
  for (const f of lists) rmSync(f, { force: true });
  return killed;
}
