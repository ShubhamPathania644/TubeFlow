/** Desktop integration: open/reveal files and a native folder picker. macOS first, Linux best effort. */
import { lastErrorLine, run } from '../utils/exec.ts';

export async function openPath(path: string, reveal: boolean) {
  const [cmd, args] =
    process.platform === 'darwin' ? ['/usr/bin/open', reveal ? ['-R', path] : [path]] : ['xdg-open', [reveal ? path.replace(/\/[^/]*$/, '') || '/' : path]];
  const r = await run(cmd as string, args as string[], { timeoutMs: 15_000 });
  if (r.code !== 0) throw Object.assign(new Error(lastErrorLine(r.stderr) || 'Couldn’t open the file.'), { code: 'PROCESS_FAILED' });
}

const appleString = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

/** Shows the system folder picker. Returns null if the user cancels. */
export async function chooseFolder(current: string | null): Promise<string | null> {
  if (process.platform !== 'darwin') {
    throw Object.assign(new Error('The folder picker is only available on macOS. Type the path instead.'), { code: 'BAD_REQUEST' });
  }
  const loc = current ? ` default location (POSIX file ${appleString(current)})` : '';
  const script = `tell me to activate\nPOSIX path of (choose folder with prompt "Choose where TubeFlow saves downloads"${loc})`;
  const r = await run('/usr/bin/osascript', ['-e', script], { timeoutMs: 10 * 60_000 });
  if (r.code !== 0) {
    if (/-128/.test(r.stderr)) return null; // user canceled
    throw Object.assign(new Error(lastErrorLine(r.stderr)), { code: 'PROCESS_FAILED' });
  }
  return r.stdout.trim().replace(/\/$/, '') || null;
}
