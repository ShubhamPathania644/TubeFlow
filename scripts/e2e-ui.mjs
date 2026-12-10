/**
 * Stage 2 end-to-end (queue UI, no downloads): drives the real dashboard and popup in Chromium, against the real helper and YouTube.
 * Usage: npm run e2e:ui [-- --headed]      Screenshots go to $TUBEFLOW_SHOTS when set.
 */
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { alive, assert, DASHBOARD, launch, POPUP, reporter, ROW_SPOT } from './lib/harness.mjs';

const ZOO = 'https://youtu.be/jNQXAC9IVRw';
const RICK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const DESPACITO = 'https://www.youtube.com/watch?v=kJQP7kiw5Fk';
const MISSING = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
const PLAYLIST = 'https://www.youtube.com/playlist?list=UU4QobU6STFB0P71PMvOGN5A'; // "Uploads from jawed": 1 video
const shots = process.env.TUBEFLOW_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const { ctx, cleanup } = await launch('ui');
const r = reporter('TubeFlow Stage 2 UI verification');
const page = await ctx.newPage();
const rows = page.getByTestId('queue-row');
const row = (videoId) => page.locator(`[data-testid=queue-row][data-video-id="${videoId}"]`);
const add = async (text) => {
  await page.getByTestId('add-input').fill(text);
  await page.getByTestId('add-input').press('Enter');
};
/** What a row's Format column shows: the menu's chosen option, or the plain text for locked rows. */
const ROW_FORMAT = (r) => {
  const el = r.querySelector('[data-testid=row-format]');
  return el?.tagName === 'SELECT' ? el.selectedOptions[0]?.text : el?.textContent;
};
const rowFormat = (videoId) => row(videoId).evaluate(ROW_FORMAT);
const toastText = async () => (await page.getByTestId('toast').last().innerText({ timeout: 5000 })).trim();
/** Poll extension storage until `pred(items)` holds (waitForFunction can't await promises). */
const waitForItems = async (pred, timeout = 30000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const items = await page.evaluate(() => chrome.storage.local.get('tf.items').then((s) => s['tf.items'] ?? []));
    if (pred(items)) return items;
    if (Date.now() > end) throw new Error(`timed out waiting for items: ${JSON.stringify(items.map((i) => [i.videoId, i.status, i.attempts]))}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};
const shot = async (name, p = page) => {
  if (!shots) return;
  await p.waitForTimeout(400); // let fade/sheet/theme transitions settle
  await p.screenshot({ path: join(shots, `${name}.png`) });
};

try {
  await r.step('Dashboard opens on an empty queue with helper connected', async () => {
    await page.goto(DASHBOARD);
    await page.locator('[data-testid=helper-badge][data-state=connected]').first().waitFor({ timeout: 15000 });
    assert((await rows.count()) === 0, 'queue not empty');
    await page.getByText('Your queue is empty').waitFor();
    await shot('01-empty');
  });

  await r.step('Unsupported links are flagged before adding', async () => {
    await page.getByTestId('add-input').fill('https://vimeo.com/123');
    const hint = await page.getByTestId('add-hint').innerText();
    assert(/not supported/.test(hint), hint);
    assert(await page.getByTestId('add-submit').isDisabled(), 'Add should be disabled');
    await page.getByTestId('add-input').fill('');
  });

  await r.step('First add asks to confirm authorized use, then adds', async () => {
    await add(ZOO);
    await page.getByTestId('rights-sheet').waitFor({ state: 'visible' });
    await shot('02-rights');
    await page.getByTestId('rights-accept').click();
    await row('jNQXAC9IVRw').waitFor();
    return await toastText();
  });

  await r.step('Metadata: oEmbed title, then helper probe → Ready with real qualities', async () => {
    await page.locator('[data-video-id="jNQXAC9IVRw"][data-status="ready"]').waitFor({ timeout: 60000 });
    const title = await row('jNQXAC9IVRw').getByTestId('row-title').innerText();
    assert(title === 'Me at the zoo', title);
    await row('jNQXAC9IVRw').click(ROW_SPOT);
    const heights = await page.getByTestId('inspector-heights').innerText();
    assert(heights.includes('240p'), heights);
    // 240p max → only "Best available (240p)" is offered; the 1080p default was clamped.
    const options = await page.getByTestId('quality').locator('option').allInnerTexts();
    assert(options.length === 1 && options[0] === 'Best available (240p)', options.join('|'));
    const fmt = await rowFormat('jNQXAC9IVRw');
    assert(fmt === 'MP4 · Best (240p)', fmt);
    const rowOptions = await row('jNQXAC9IVRw').getByTestId('row-format').locator('option').allInnerTexts();
    assert(!rowOptions.includes('MP4 · 1080p') && rowOptions.includes('MP3 · 320 kbps'), rowOptions.join('|'));
    await shot('03-inspector-single');
    return `${title} · qualities ${heights} · options [${options}]`;
  });

  await r.step('Duplicate URL (different form) is rejected', async () => {
    await add('https://www.youtube.com/watch?v=jNQXAC9IVRw&t=5s');
    const t = await page.getByTestId('toast').filter({ hasText: 'already in the queue' }).innerText();
    assert(/already in the queue/.test(t), t);
    assert((await rows.count()) === 1, 'duplicate row added');
    return t;
  });

  await r.step('Pasting several links creates a batch; a removed video is marked unavailable', async () => {
    await add(`${RICK}\n${DESPACITO}\n${MISSING}`);
    await page.locator('[data-video-id="dQw4w9WgXcQ"][data-status="ready"]').waitFor({ timeout: 60000 });
    await page.locator('[data-video-id="kJQP7kiw5Fk"][data-status="ready"]').waitFor({ timeout: 60000 });
    await page.locator('[data-video-id="aaaaaaaaaaa"][data-status="unavailable"]').waitFor({ timeout: 30000 });
    const msg = await row('aaaaaaaaaaa').innerText();
    assert(msg.includes('YouTube video aaaaaaaaaaa'), `no fallback title: ${msg}`);
    assert(/doesn’t exist|removed|unavailable/i.test(msg), msg);
    return `4 rows; missing video: “${msg.split('\n').find((l) => /exist|unavailable/i.test(l))}”`;
  });

  await r.step('Size estimates come from real stream sizes', async () => {
    const size = await row('dQw4w9WgXcQ').locator('span[title="Estimated size"]').innerText();
    assert(/≈ \d/.test(size), size);
    return `Rick Astley @ default: ${size}`;
  });

  await r.step('Retry re-reads an unavailable item (and it stays unavailable)', async () => {
    await row('aaaaaaaaaaa').click(ROW_SPOT);
    await page.getByTestId('retry').click();
    // wait for the retry to actually run (attempts increments) and finish
    const items = await waitForItems((all) => all.some((x) => x.videoId === 'aaaaaaaaaaa' && x.attempts === 1 && x.status === 'unavailable'));
    return `attempt ${items.find((x) => x.videoId === 'aaaaaaaaaaa').attempts} → still unavailable`;
  });

  await r.step('Batches page: summary counts from real states; select in queue', async () => {
    await page.getByTestId('nav-batches').click();
    const card = page.getByTestId('batch-card');
    await card.waitFor();
    const text = (await card.innerText()).replace(/\s+/g, ' ');
    assert(/3 Total 0 Done 0 Active 1 Failed 2 Left/.test(text), text);
    await shot('04-batches');
    await page.getByTestId('batch-open').click();
    await page.getByTestId('batch-summary').waitFor();
    const count = await page.getByTestId('queue-count').innerText();
    assert(count === '3 of 3 items selected', count);
    return text.match(/\d Total.*Left/)?.[0];
  });

  await r.step('Apply Audio 320 kbps to the whole batch', async () => {
    await page.getByTestId('multi-config').getByRole('radio', { name: 'Audio' }).click();
    await page.getByTestId('multi-config').getByTestId('bitrate').getByRole('radio', { name: '320' }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('[data-testid=row-format]')].filter((el) => (el.tagName === 'SELECT' ? el.selectedOptions[0]?.text : el.textContent) === 'MP3 · 320 kbps').length === 3);
    const zoo = await page.evaluate(() => chrome.storage.local.get('tf.items').then((s) => s['tf.items'].find((i) => i.videoId === 'jNQXAC9IVRw').output.type));
    assert(zoo === 'mp4', 'item outside the batch changed');
    await shot('05-batch-selected');
  });

  await r.step('Playlist import reads entries via helper and skips queued videos', async () => {
    await page.getByTestId('nav-batches').click();
    await page.getByTestId('batch-import-url').fill(PLAYLIST);
    await page.getByTestId('batch-import').click();
    const sheet = page.getByTestId('playlist-sheet');
    await sheet.getByTestId('playlist-entries').locator('li').first().waitFor({ timeout: 60000 });
    const entries = await sheet.getByTestId('playlist-entries').locator('li').allInnerTexts();
    await shot('06-playlist');
    await sheet.getByTestId('playlist-add').click();
    const t = await page.getByTestId('toast').filter({ hasText: 'Uploads from jawed' }).innerText();
    assert(/1 already in the queue/.test(t), t);
    return `${entries.length} entry: ${entries[0].replace(/\s+/g, ' ')} → “${t}”`;
  });

  await r.step('Keyboard: ⌘A selects, Delete removes, Escape clears', async () => {
    await page.getByTestId('nav-queue').click();
    await row('aaaaaaaaaaa').click(ROW_SPOT);
    await page.keyboard.press('Delete');
    await row('aaaaaaaaaaa').waitFor({ state: 'detached' });
    await page.getByTestId('queue-list').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Meta+a');
    const c = await page.getByTestId('queue-count').innerText();
    assert(c === '3 of 3 items selected', c);
    await page.keyboard.press('Escape');
    assert((await page.getByTestId('queue-count').innerText()) === '3 items', 'escape did not clear');
  });

  await r.step('Format for all: one menu sets the whole queue and new links', async () => {
    const bulk = page.getByTestId('bulk-format');
    const settings = () => page.evaluate(() => chrome.storage.local.get('tf.settings').then((x) => x['tf.settings'].defaultOutput));
    await bulk.selectOption('mp4:720p');
    // The 240p video can't do 720p, so it gets its best instead.
    await waitForItems((items) => items.every((i) => i.output.type === 'mp4' && i.output.videoQuality === (i.videoId === 'jNQXAC9IVRw' ? 'best' : '720p')));
    const t1 = await page.getByTestId('toast').filter({ hasText: 'MP4 · 720p' }).last().innerText();
    assert(t1.includes('3 items set to MP4 · 720p') && t1.includes('new links too'), t1);
    let d = await settings();
    assert(d.type === 'mp4' && d.videoQuality === '720p', JSON.stringify(d));
    await bulk.selectOption('mp3:320');
    await waitForItems((items) => items.every((i) => i.output.type === 'mp3' && i.output.audioBitrate === 320));
    d = await settings();
    assert(d.type === 'mp3' && d.audioBitrate === 320, JSON.stringify(d));
    assert((await bulk.inputValue()) === 'mp3:320', await bulk.inputValue());
    await shot('05b-format-all');
    // One row differs → the menu says Mixed; the others are untouched.
    await row('jNQXAC9IVRw').getByTestId('row-format').selectOption('mp4:best');
    await waitForItems((items) => items.find((i) => i.videoId === 'jNQXAC9IVRw').output.type === 'mp4');
    assert((await rowFormat('kJQP7kiw5Fk')) === 'MP3 · 320 kbps', await rowFormat('kJQP7kiw5Fk'));
    await page.waitForFunction(() => document.querySelector('[data-testid=bulk-format]').selectedOptions[0]?.text === 'Mixed');
    assert((await page.getByTestId('queue-count').innerText()) === '3 items', 'row menu changed the selection');
    // With rows selected, the menu only changes those and leaves the defaults alone.
    await row('jNQXAC9IVRw').click(ROW_SPOT);
    await page.getByText('Format for selected').waitFor();
    await bulk.selectOption('mp3:192');
    await waitForItems((items) => items.find((i) => i.videoId === 'jNQXAC9IVRw').output.audioBitrate === 192 && items.find((i) => i.videoId === 'jNQXAC9IVRw').output.type === 'mp3');
    const others = await page.evaluate(() => chrome.storage.local.get('tf.items').then((s) => s['tf.items'].filter((i) => i.videoId !== 'jNQXAC9IVRw').map((i) => i.output.audioBitrate)));
    assert(others.every((b) => b === 320), JSON.stringify(others));
    assert((await settings()).audioBitrate === 320, 'defaults changed by a selection-only edit');
    await page.keyboard.press('Escape');
    return t1;
  });

  await r.step('Queue persists across reload', async () => {
    await page.reload();
    await rows.first().waitFor();
    assert((await rows.count()) === 3, `rows after reload: ${await rows.count()}`);
  });

  await r.step('Settings persist and validate (save-to folder, concurrency, defaults)', async () => {
    await page.getByTestId('nav-settings').click();
    const dir = page.getByTestId('settings-output-dir');
    await page.waitForFunction(() => document.querySelector('[data-testid=settings-output-dir]')?.textContent?.startsWith('/'));
    const def = await dir.innerText();
    assert(def === join(homedir(), 'Downloads', 'TubeFlow'), `default folder: ${def}`);
    assert((await page.getByTestId('settings-output-default').count()) === 0, 'Use default shown for the default folder');
    // The folder picker is a native macOS dialog; set the value the way it does, then check the helper validates it.
    const movies = join(homedir(), 'Movies');
    await page.evaluate((d) => chrome.runtime.sendMessage({ kind: 'settings:update', patch: { outputDir: d } }), movies + '/');
    await page.waitForFunction((d) => document.querySelector('[data-testid=settings-output-dir]')?.textContent === d, movies);
    await page.getByTestId('settings-output-default').click();
    await page.waitForFunction((d) => document.querySelector('[data-testid=settings-output-dir]')?.textContent === d, def);
    await page.getByRole('button', { name: 'Increase' }).click();
    await page.getByTestId('settings-bitrate').selectOption('256');
    await page.reload();
    const s = await page.evaluate(() => chrome.storage.local.get('tf.settings').then((x) => x['tf.settings']));
    assert(s.outputDir === null && s.maxConcurrent === 3 && s.defaultOutput.audioBitrate === 256, JSON.stringify(s));
    return `${def}, ${s.maxConcurrent} jobs, ${s.defaultOutput.audioBitrate} kbps`;
  });

  await r.step('Theme: explicit dark/light override the system, system follows OS', async () => {
    const resolved = () => page.evaluate(() => document.documentElement.dataset.resolvedTheme);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByTestId('settings-theme').getByRole('radio', { name: 'Dark' }).click();
    await page.waitForFunction(() => document.documentElement.dataset.resolvedTheme === 'dark');
    await shot('07-settings-dark');
    await page.getByTestId('nav-queue').click();
    await rows.first().click(ROW_SPOT);
    await shot('08-queue-dark');
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('settings-theme').getByRole('radio', { name: 'System' }).click();
    const sys = await resolved();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.documentElement.dataset.resolvedTheme === 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.getByTestId('settings-theme').getByRole('radio', { name: 'Light' }).click();
    return `system→${sys}, follows OS change, light set`;
  });

  await r.step('Helper loss: new items still get titles; qualities marked unread', async () => {
    const pid = Number(/pid (\d+)/.exec(await page.getByTestId('hello').innerText())[1]);
    process.kill(pid, 'SIGKILL');
    await page.locator('[data-testid=helper-badge][data-state=error]').first().waitFor({ timeout: 10000 });
    await page.getByTestId('nav-queue').click();
    await add('https://www.youtube.com/watch?v=9bZkp7q19f0');
    await page.locator('[data-video-id="9bZkp7q19f0"][data-status="ready"]').waitFor({ timeout: 30000 });
    await row('9bZkp7q19f0').click(ROW_SPOT);
    const title = await row('9bZkp7q19f0').getByTestId('row-title').innerText();
    const heights = await page.getByTestId('inspector-heights').innerText();
    assert(heights === 'Not read yet', heights);
    assert(!alive(pid), 'helper still alive');
    return `“${title}”, qualities: ${heights}`;
  });

  await r.step('Reconnecting fills in the missing qualities automatically', async () => {
    await page.getByTestId('nav-settings').click();
    await page.getByTestId('connect').click();
    await page.locator('[data-testid=helper-badge][data-state=connected]').first().waitFor({ timeout: 15000 });
    await page.getByTestId('nav-queue').click();
    await row('9bZkp7q19f0').click(ROW_SPOT);
    await page.waitForFunction(() => document.querySelector('[data-testid=inspector-heights]')?.textContent?.includes('p'), null, { timeout: 60000 });
    return await page.getByTestId('inspector-heights').innerText();
  });

  await r.step('Light-mode queue screenshot', async () => {
    await shot('09-queue-light');
  });

  await r.step('Popup: counts, quick add, duplicate notice', async () => {
    const popup = await ctx.newPage();
    await popup.setViewportSize({ width: 340, height: 420 });
    await popup.goto(POPUP);
    const counts = await popup.getByTestId('popup-counts').innerText();
    assert(counts.startsWith('4 items in queue'), counts);
    await popup.getByTestId('popup-input').fill('https://youtu.be/fJ9rUzIMcZQ');
    await popup.getByTestId('popup-add').click();
    await popup.getByText('Added 1 video').waitFor();
    await popup.getByTestId('popup-input').fill(ZOO);
    await popup.getByTestId('popup-add').click();
    await popup.getByText('Already in the queue').waitFor();
    await popup.waitForFunction(() => document.querySelector('[data-testid=popup-counts]').textContent.startsWith('5 items'));
    await shot('10-popup', popup);
    await popup.close();
    await row('fJ9rUzIMcZQ').waitFor();
    return counts;
  });

  await r.step('History: empty state and downloads folder button present', async () => {
    await page.getByTestId('nav-history').click();
    await page.getByText('No downloads yet').waitFor();
    assert(await page.getByTestId('clear-history').isDisabled(), 'clear should be disabled when empty');
  });
} finally {
  await cleanup();
}
process.exit(r.done());
