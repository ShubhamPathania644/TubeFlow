/** Shared e2e harness: throwaway Chromium profile with the extension loaded and the helper registered inside it. */
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

export const ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const DIST = join(ROOT, 'extension', 'dist');
export const EXTENSION_ID = 'ofmjpjneiaiolchghmakjdemfnkkeooc';
export const DASHBOARD = `chrome-extension://${EXTENSION_ID}/src/dashboard/index.html`;
export const POPUP = `chrome-extension://${EXTENSION_ID}/src/popup/index.html`;
/** Click a queue row on its thumbnail: the middle of a row holds its format menu, which doesn't select the row. */
export const ROW_SPOT = { position: { x: 90, y: 24 } };
const INSTALLER = join(ROOT, 'desktop-helper', 'dist', 'install-host.js');

/**
 * @param hostPermissions  Test-only: extra host permissions for a copy of the extension. Chrome grants
 *   `activeTab` only when a person clicks the toolbar icon, which automation can't do.
 */
export async function launch(name, { headed = process.argv.includes('--headed'), env = {}, hostPermissions = [] } = {}) {
  if (!existsSync(join(DIST, 'manifest.json'))) throw new Error('extension/dist is missing — run `npm run build` first.');
  const profile = join(ROOT, `.e2e-profile-${name}`);
  const hostDir = join(profile, 'NativeMessagingHosts');
  rmSync(profile, { recursive: true, force: true });
  mkdirSync(profile, { recursive: true });
  const register = () => execFileSync(process.execPath, [INSTALLER, '--dir', hostDir], { stdio: 'pipe' });
  const unregister = () => execFileSync(process.execPath, [INSTALLER, '--dir', hostDir, '--uninstall'], { stdio: 'pipe' });
  register();
  let ext = DIST;
  if (hostPermissions.length) {
    ext = join(profile, 'extension');
    cpSync(DIST, ext, { recursive: true });
    const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
    manifest.host_permissions = [...(manifest.host_permissions ?? []), ...hostPermissions];
    writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest, null, 2));
  }
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: !headed,
    viewport: { width: 1280, height: 800 },
    env: { ...process.env, ...env }, // inherited by the native host Chrome launches
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
  });
  const cleanup = async () => {
    await ctx.close().catch(() => {});
    rmSync(profile, { recursive: true, force: true });
  };
  return { ctx, register, unregister, cleanup };
}

export function reporter(title) {
  let failures = 0;
  console.log(`${title}\n`);
  return {
    async step(name, fn) {
      const t = Date.now();
      try {
        const detail = await fn();
        console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - t} ms)`);
      } catch (e) {
        failures++;
        console.log(`  ✘ ${name}\n      ${String(e?.message ?? e).split('\n').slice(0, 8).join('\n      ')}`);
      }
    },
    done() {
      console.log(failures ? `\n${failures} step(s) failed.` : '\nAll checks passed.');
      return failures ? 1 : 0;
    },
  };
}

export function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
