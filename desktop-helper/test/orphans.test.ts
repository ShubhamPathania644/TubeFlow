/**
 * Leftover yt-dlp/FFmpeg processes: only those of helpers that are gone are stopped. A helper still running
 * (TubeFlow open in another Chrome profile) keeps its downloads.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { forgetChild, rememberChild, reapOrphans } from '../services/orphans.ts';

const dir = mkdtempSync(join(tmpdir(), 'tubeflow-orphans-'));
process.env.TUBEFLOW_STATE_DIR = dir;
const started: ChildProcess[] = [];
/** A long-running ffmpeg, like a download's. */
const ffmpeg = () => {
  const c = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'quiet', '-re', '-f', 'lavfi', '-i', 'anullsrc', '-t', '60', '-f', 'null', '-'], { stdio: 'ignore', detached: true });
  started.push(c);
  return c.pid!;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const exited = (pid: number) => new Promise<void>((r) => started.find((c) => c.pid === pid)!.once('exit', () => r()));
afterAll(() => started.forEach((c) => c.kill('SIGKILL')));

describe('orphan cleanup', () => {
  it('stops a dead helper’s processes and leaves a running helper’s alone', async () => {
    const deadOwner = spawnSync('true').pid!; // has exited
    const liveOwner = spawn('sleep', ['60'], { stdio: 'ignore' });
    started.push(liveOwner);
    const orphan = ffmpeg();
    const busy = ffmpeg();
    const legacy = ffmpeg();
    writeFileSync(join(dir, `children-${deadOwner}.json`), JSON.stringify([orphan]));
    writeFileSync(join(dir, `children-${liveOwner.pid}.json`), JSON.stringify([busy]));
    writeFileSync(join(dir, 'children.json'), JSON.stringify([legacy])); // written by older versions
    await new Promise((r) => setTimeout(r, 300));

    const gone = Promise.all([exited(orphan), exited(legacy)]);
    expect(reapOrphans().sort()).toEqual([orphan, legacy].sort());
    await gone;
    expect(alive(busy)).toBe(true);
    expect(existsSync(join(dir, `children-${deadOwner}.json`))).toBe(false);
    expect(existsSync(join(dir, 'children.json'))).toBe(false);
    expect(existsSync(join(dir, `children-${liveOwner.pid}.json`))).toBe(true);
  });

  it('keeps its own list only while it has children', () => {
    const own = join(dir, `children-${process.pid}.json`);
    rememberChild(123456);
    expect(existsSync(own)).toBe(true);
    expect(reapOrphans()).toEqual([]); // never reaps itself
    forgetChild(123456);
    expect(existsSync(own)).toBe(false);
  });
});
