/**
 * Registers (or removes) the TubeFlow native messaging host for the current user.
 * This is the ONLY step that writes outside the repository, and it only runs when you invoke it:
 *
 *   npm run helper:install                     # Google Chrome (default)
 *   npm run helper:install -- --browser all    # Chrome, Chromium, Chrome for Testing, Brave, Edge
 *   npm run helper:install -- --dir <path>     # a custom NativeMessagingHosts directory
 *   npm run helper:uninstall [-- same flags]
 */
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXTENSION_ID, HOST_NAME } from '@tubeflow/shared';

const MAC: Record<string, string> = {
  chrome: 'Google/Chrome',
  chromium: 'Chromium',
  'chrome-for-testing': 'Google/Chrome for Testing',
  brave: 'BraveSoftware/Brave-Browser',
  edge: 'Microsoft Edge',
};
const LINUX: Record<string, string> = {
  chrome: 'google-chrome',
  chromium: 'chromium',
  'chrome-for-testing': 'google-chrome-for-testing',
  brave: 'BraveSoftware/Brave-Browser',
  edge: 'microsoft-edge',
};

function hostDirs(browser: string): string[] {
  const table = process.platform === 'darwin' ? MAC : process.platform === 'linux' ? LINUX : null;
  if (!table) {
    console.error('Automatic registration supports macOS and Linux. On Windows, add a registry key under');
    console.error(`HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME} pointing at the manifest.`);
    process.exit(1);
  }
  const base = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support') : join(homedir(), '.config');
  const names = browser === 'all' ? Object.keys(table) : [browser];
  return names.map((n) => {
    const sub = table[n];
    if (!sub) {
      console.error(`Unknown browser "${n}". Use one of: ${Object.keys(table).join(', ')}, all`);
      process.exit(1);
    }
    return join(base, sub, 'NativeMessagingHosts');
  });
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const uninstall = args.includes('--uninstall');
const customDir = flag('--dir');
const dirs = customDir ? [resolve(customDir)] : hostDirs(flag('--browser') ?? 'chrome');

const distDir = dirname(fileURLToPath(import.meta.url));
const mainJs = join(distDir, 'main.js');
const launcher = join(distDir, 'tubeflow-host');
const manifestName = `${HOST_NAME}.json`;

if (uninstall) {
  for (const d of dirs) {
    const p = join(d, manifestName);
    if (existsSync(p)) {
      rmSync(p);
      console.log(`Removed ${p}`);
    } else console.log(`Not registered in ${d}`);
  }
  process.exit(0);
}

if (!existsSync(mainJs)) {
  console.error(`${mainJs} is missing. Run "npm run build -w desktop-helper" first.`);
  process.exit(1);
}

/**
 * Chrome executes `path` directly with a minimal environment, so pin an absolute Node binary.
 * Prefer Homebrew's version-independent opt/ symlink over the versioned Cellar path,
 * so a `brew upgrade node` doesn't break the launcher.
 */
function stableNodePath(): string {
  const m = /^(.*)\/Cellar\/([^/]+)\/[^/]+\/bin\/node$/.exec(process.execPath);
  const opt = m ? `${m[1]}/opt/${m[2]}/bin/node` : null;
  return opt && existsSync(opt) ? opt : process.execPath;
}
const node = stableNodePath();
// If that Node disappears (e.g. Homebrew removes or relinks a versioned node@NN), fall back to any Node 20+
// in the usual places rather than failing every time Chrome starts the helper.
const launcherScript = `#!/bin/sh
for n in "${node}" /opt/homebrew/opt/node/bin/node /opt/homebrew/bin/node /usr/local/opt/node/bin/node /usr/local/bin/node; do
  if [ -x "$n" ] && "$n" -e 'process.exit(+process.versions.node.split(".")[0] >= 20 ? 0 : 1)' 2>/dev/null; then
    exec "$n" "${mainJs}" "$@"
  fi
done
echo "TubeFlow helper: no Node.js 20+ found (tried ${node}). Install it with: brew install node" >&2
exit 127
`;
writeFileSync(launcher, launcherScript);
chmodSync(launcher, 0o755);
console.log(`Launcher:  ${launcher}`);
console.log(`  runs:    ${node} ${mainJs}`);

const manifest = {
  name: HOST_NAME,
  description: 'TubeFlow desktop helper (yt-dlp + FFmpeg)',
  path: launcher,
  type: 'stdio',
  allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
};
for (const d of dirs) {
  mkdirSync(d, { recursive: true });
  const p = join(d, manifestName);
  writeFileSync(p, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Registered ${p}`);
}
console.log(`\nOnly extension ${EXTENSION_ID} may connect. Restart the browser if it was already running.`);
