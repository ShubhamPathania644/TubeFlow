/**
 * End-to-end Native Messaging verification in a real Chromium (Chrome for Testing via Playwright):
 *
 *   1. Loads extension/dist unpacked and checks the pinned extension ID.
 *   2. Registers the native host inside the throwaway test profile (<profile>/NativeMessagingHosts),
 *      so the test never touches your real browser's configuration.
 *   3. Dashboard → service worker → connectNative → helper "hello" handshake.
 *   4. Diagnostics through the full chain (binaries + real FFmpeg MP3 encode).
 *   5. yt-dlp metadata probe of a real YouTube video (skip with --no-network).
 *   6. Kills the helper process mid-session → UI reports the disconnect → reconnect gets a new process.
 *   7. Unregisters the host → UI reports "not installed" → re-registers → connects again.
 *   8. Popup shows the connected state. Screenshots (light + dark) go to the directory in $TUBEFLOW_SHOTS.
 *
 * Usage: npm run verify:e2e [-- --no-network] [-- --headed]
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'extension', 'dist');
const PROFILE = join(ROOT, '.e2e-profile-native');
const EXPECTED_ID = 'ofmjpjneiaiolchghmakjdemfnkkeooc';
const HOST_DIR = join(PROFILE, 'NativeMessagingHosts');
const INSTALLER = join(ROOT, 'desktop-helper', 'dist', 'install-host.js');
const network = !process.argv.includes('--no-network');
const headed = process.argv.includes('--headed');
const shots = process.env.TUBEFLOW_SHOTS;

const register = () => execFileSync(process.execPath, [INSTALLER, '--dir', HOST_DIR], { stdio: 'pipe' });
const unregister = () => execFileSync(process.execPath, [INSTALLER, '--dir', HOST_DIR, '--uninstall'], { stdio: 'pipe' });

let failures = 0;
async function step(name, fn) {
  const t = Date.now();
  try {
    const detail = await fn();
    console.log(`  ✔ ${name}${detail ? ` — ${detail}` : ''} (${Date.now() - t} ms)`);
  } catch (e) {
    failures++;
    console.log(`  ✘ ${name}\n      ${String(e?.message ?? e).split('\n').join('\n      ')}`);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

if (!existsSync(join(DIST, 'manifest.json'))) {
  console.error('extension/dist is missing — run `npm run build` first.');
  process.exit(1);
}
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(PROFILE, { recursive: true });
register();

const ctx = await chromium.launchPersistentContext(PROFILE, {
  channel: 'chromium',
  headless: !headed,
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});

try {
  console.log('TubeFlow native messaging verification\n');
  let extId;
  await step('Extension loads with the pinned ID', async () => {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 15_000 }));
    extId = new URL(sw.url()).host;
    assert(extId === EXPECTED_ID, `got ${extId}`);
    return extId;
  });

  const page = await ctx.newPage();
  const dashboard = `chrome-extension://${EXPECTED_ID}/src/dashboard/index.html#/settings`;
  const badge = page.getByTestId('helper-badge');
  const pidOf = async () => Number(/pid (\d+)/.exec(await page.getByTestId('hello').innerText())?.[1]);
  const waitState = (s, timeout = 15_000) => page.locator(`[data-testid=helper-badge][data-state=${s}]`).first().waitFor({ timeout });

  let pid;
  await step('Handshake: dashboard → service worker → native host', async () => {
    await page.goto(dashboard);
    await waitState('connected');
    pid = await pidOf();
    assert(pid > 0, 'no helper pid shown');
    const alive = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
    assert(alive, `helper pid ${pid} is not a running process`);
    return `helper pid ${pid}, ${(await page.getByTestId('hello').innerText()).replace(/\s+/g, ' ')}`;
  });

  await step('Diagnostics: yt-dlp, FFmpeg, ffprobe + real MP3 encode via the extension', async () => {
    await page.getByTestId('run-diagnostics').click();
    const d = page.getByTestId('diagnostics');
    await d.waitFor({ timeout: 60_000 });
    const ready = await d.getAttribute('data-ready');
    const text = (await d.innerText()).replace(/\s+/g, ' ');
    assert(ready === 'true', `not ready: ${text}`);
    return text.match(/MP3 conversion test:.*$/)?.[0];
  });

  if (network) {
    await step('yt-dlp metadata probe of a real YouTube video (page → background → helper)', async () => {
      const r = await page.evaluate(() => chrome.runtime.sendMessage({ kind: 'helper:call', request: { type: 'probe', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw' } }));
      assert(r.ok && r.value.ok, JSON.stringify(r));
      const p = r.value.result;
      assert(p.title === 'Me at the zoo' && p.videoHeights.length > 0, JSON.stringify(p));
      return `${p.title} · ${p.channel} · ${p.durationSec}s · ${p.videoHeights.map((h) => h + 'p').join(', ')}`;
    });
  }

  if (shots) {
    mkdirSync(shots, { recursive: true });
    // Fresh page per scheme: toggling emulateMedia on an already-rendered page leaves stale form-control styles.
    for (const scheme of ['light', 'dark']) {
      const shot = await ctx.newPage();
      await shot.emulateMedia({ colorScheme: scheme });
      await shot.goto(dashboard);
      await shot.locator('[data-testid=helper-badge][data-state=connected]').first().waitFor({ timeout: 15_000 });
      await shot.screenshot({ path: join(shots, `dashboard-${scheme}.png`), fullPage: true });
      await shot.close();
    }
  }

  await step('Helper crash is detected and surfaced', async () => {
    process.kill(pid, 'SIGKILL');
    await waitState('error');
    const problem = await page.getByTestId('helper-error').getAttribute('data-problem');
    const msg = (await page.getByTestId('helper-error').innerText()).split('\n').at(-1);
    assert(problem === 'exited', `problem=${problem}`);
    return msg;
  });

  await step('Reconnect starts a fresh helper process', async () => {
    await page.getByTestId('connect').click();
    await waitState('connected');
    const newPid = await pidOf();
    assert(newPid > 0 && newPid !== pid, `pid ${newPid} vs old ${pid}`);
    pid = newPid;
    return `new pid ${newPid}`;
  });

  await step('Reconnect while connected replaces the process (button is not a no-op)', async () => {
    await page.getByTestId('connect').click();
    await page.waitForFunction((old) => /pid (\d+)/.exec(document.querySelector('[data-testid=hello]')?.textContent ?? '')?.[1] !== String(old), pid, { timeout: 15_000 });
    const newPid = await pidOf();
    await new Promise((r) => setTimeout(r, 500));
    const oldAlive = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
    assert(!oldAlive, `old helper ${pid} still running after reconnect`);
    pid = newPid;
    return `old process exited, new pid ${newPid}`;
  });

  await step('Unregistered host is reported as "not installed" with instructions', async () => {
    process.kill(pid, 'SIGKILL');
    await waitState('error');
    unregister();
    await page.getByTestId('connect').click();
    await page.locator('[data-testid=helper-error][data-problem=not-installed]').waitFor({ timeout: 15_000 });
    const text = await page.getByTestId('helper-error').innerText();
    assert(text.includes('install.sh') && (await page.getByTestId('copy-install').isVisible()), 'one-step install command missing');
    return text.split('\n')[1];
  });

  await step('Re-registering the host restores the connection', async () => {
    register();
    await page.getByTestId('connect').click();
    await waitState('connected');
    pid = await pidOf();
    return `pid ${pid}`;
  });

  await step('Popup shows helper status', async () => {
    const popup = await ctx.newPage();
    await popup.setViewportSize({ width: 320, height: 120 });
    await popup.goto(`chrome-extension://${EXPECTED_ID}/src/popup/index.html`);
    // The popup doesn't launch the helper; it reports the background's live connection.
    await popup.locator('[data-testid=helper-badge][data-state=connected]').waitFor({ timeout: 15_000 });
    if (shots) await popup.screenshot({ path: join(shots, 'popup.png') });
    await popup.close();
  });

  await step('Closing the browser terminates the helper', async () => {
    await ctx.close();
    await new Promise((r) => setTimeout(r, 1000));
    const alive = (() => { try { process.kill(pid, 0); return true; } catch { return false; } })();
    assert(!alive, `helper pid ${pid} survived browser shutdown`);
  });
} finally {
  await ctx.close().catch(() => {});
  rmSync(PROFILE, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} step(s) failed.` : '\nAll native messaging checks passed.');
process.exit(failures ? 1 : 0);
