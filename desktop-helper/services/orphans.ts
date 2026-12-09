/**
 * If the helper is killed abruptly (crash, force quit), its yt-dlp/ffmpeg children keep running and
 * would collide with a resumed job writing the same .part files. We record child PIDs on disk and,
 * at the next start, terminate any recorded process that is still a yt-dlp/ffmpeg we launched.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const DIR =
  process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'TubeFlow') : join(homedir(), '.local', 'state', 'tubeflow');
const FILE = process.env.TUBEFLOW_STATE_DIR ? join(process.env.TUBEFLOW_STATE_DIR, 'children.json') : join(DIR, 'children.json');

const pids = new Set<number>();

function save() {
  try {
    mkdirSync(join(FILE, '..'), { recursive: true });
    writeFileSync(FILE, JSON.stringify([...pids]));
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

/** Returns the PIDs that were terminated. */
export function reapOrphans(): number[] {
  let recorded: number[] = [];
  try {
    recorded = JSON.parse(readFileSync(FILE, 'utf8')) as number[];
  } catch {
    return [];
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
  const isAlive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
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
  save(); // rewrite with the (empty) current set
  return killed;
}
