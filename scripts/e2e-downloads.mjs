/**
 * Stage 3/4 end-to-end: real downloads driven through the dashboard and popup in Chromium, with the real helper,
 * yt-dlp, FFmpeg and YouTube. Files go to .e2e-downloads/out (removed afterwards).
 * Downloads are rate-limited (TUBEFLOW_TEST_RATE_LIMIT) so pause/cancel/concurrency can be observed.
 * Usage: npm run e2e:downloads [-- --headed]      Screenshots go to $TUBEFLOW_SHOTS when set.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { assert, launch, DASHBOARD, POPUP, reporter, ROOT, ROW_SPOT } from './lib/harness.mjs';

const ZOO = 'https://youtu.be/jNQXAC9IVRw'; // 19 s
const RICK = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ'; // 3:33
const DESPACITO = 'https://www.youtube.com/watch?v=kJQP7kiw5Fk'; // 4:42
const GANGNAM = 'https://www.youtube.com/watch?v=9bZkp7q19f0'; // 4:12
const QUEEN = 'https://youtu.be/fJ9rUzIMcZQ'; // 6:00

const BASE = join(ROOT, '.e2e-downloads');
const OUT = join(BASE, 'out');
const PARTIAL = join(OUT, '.tubeflow-partial');
rmSync(BASE, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const shots = process.env.TUBEFLOW_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const { ctx, cleanup } = await launch('downloads', {
  env: { TUBEFLOW_EXTRA_ROOT: BASE, TUBEFLOW_STATE_DIR: join(BASE, 'state'), TUBEFLOW_TEST_RATE_LIMIT: '600K' },
});
const r = reporter('TubeFlow Stage 3/4 download verification');
const page = await ctx.newPage();
const row = (videoId) => page.locator(`[data-testid=queue-row][data-video-id="${videoId}"]`);
const vid = (url) => /(?:v=|youtu\.be\/)([\w-]{11})/.exec(url)[1];
const send = (msg) => page.evaluate((m) => chrome.runtime.sendMessage(m), msg);
const items = () => page.evaluate(() => chrome.storage.local.get('tf.items').then((s) => s['tf.items'] ?? []));
const item = async (videoId) => (await items()).find((i) => i.videoId === videoId);
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
const waitFor = async (what, pred, timeout = 120000) => {
  const end = Date.now() + timeout;
  for (;;) {
    const all = await items();
    const v = pred(all);
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out: ${what}: ${JSON.stringify(all.map((i) => [i.videoId, i.status, i.progress, i.statusMessage]))}`);
    await sleep(120);
  }
};
const waitItem = (videoId, what, pred, timeout) => waitFor(`${videoId} ${what}`, (all) => { const i = all.find((x) => x.videoId === videoId); return i && pred(i) ? i : null; }, timeout);
const add = async (url) => {
  await page.getByTestId('add-input').fill(url);
  await page.getByTestId('add-input').press('Enter');
  return waitItem(vid(url), 'ready', (i) => i.status === 'ready', 60000);
};
const ffprobe = (f) =>
  JSON.parse(execFileSync('/opt/homebrew/bin/ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,codec_type,bit_rate:stream_disposition=attached_pic:format_tags=title,artist', '-of', 'json', f], { encoding: 'utf8' }));
const shot = async (name, p = page) => {
  if (!shots) return;
  await p.waitForTimeout(400);
  await p.screenshot({ path: join(shots, `${name}.png`) });
};

/** Background sampler of item states, to check what the UI saw over time (progress, concurrency). */
const samples = [];
let sampling = true;
const sampler = (async () => {
  while (sampling) {
    try {
      samples.push({ t: Date.now(), items: (await items()).map(({ videoId, status, progress, phase }) => ({ videoId, status, progress, phase })) });
    } catch {
      /* page navigating */
    }
    await sleep(150);
  }
})();
const seen = (videoId, since = 0) => samples.filter((s) => s.t >= since).flatMap((s) => s.items.filter((i) => i.videoId === videoId));

try {
  await r.step('Dashboard connects; output folder set to the test folder', async () => {
    await page.goto(DASHBOARD);
    await page.locator('[data-testid=helper-badge][data-state=connected]').first().waitFor({ timeout: 15000 });
    const s = await send({ kind: 'settings:update', patch: { rightsAcknowledged: true, outputDir: OUT, maxConcurrent: 2, defaultOutput: { type: 'mp4', videoQuality: '360p', audioBitrate: 192 } } });
    assert(s.ok && s.value.outputDir === OUT, JSON.stringify(s));
    await page.getByTestId('nav-settings').click();
    await page.waitForFunction((d) => document.querySelector('[data-testid=settings-output-dir]')?.textContent === d, OUT);
    await page.getByTestId('nav-queue').click();
    return OUT.replace(ROOT, '');
  });

  await r.step('MP4: real progress, H.264/AAC file, history entry', async () => {
    const t0 = Date.now();
    await add(ZOO);
    await row(vid(ZOO)).getByTestId('row-download').click();
    await waitItem(vid(ZOO), 'downloading', (i) => i.status === 'downloading');
    await row(vid(ZOO)).click(ROW_SPOT);
    await shot('d01-mp4-downloading');
    const done = await waitItem(vid(ZOO), 'completed', (i) => i.status === 'completed' || i.status === 'failed');
    assert(done.status === 'completed', `failed: ${done.statusMessage}`);
    const progress = seen(vid(ZOO), t0).filter((i) => i.status === 'downloading' && i.progress !== null && i.progress > 0 && i.progress < 1);
    assert(progress.length > 0, 'no intermediate progress observed');
    assert(done.outputPath.startsWith(OUT + '/') && existsSync(done.outputPath), done.outputPath);
    const all = ffprobe(done.outputPath).streams;
    const streams = all.filter((s) => !s.disposition.attached_pic).map((s) => s.codec_name).sort().join('+');
    assert(streams === 'aac+h264', streams);
    assert(all.some((s) => s.disposition.attached_pic && s.codec_name === 'mjpeg'), 'no cover art in the MP4');
    const detail = await row(vid(ZOO)).getByTestId('row-detail').innerText();
    assert(detail === done.outputPath.split('/').pop(), detail);
    assert(!existsSync(join(PARTIAL, done.jobId)), 'work dir left behind');
    await row(vid(ZOO)).getByTestId('row-reveal').waitFor();
    await page.getByTestId('inspector-open').waitFor();
    await shot('d02-mp4-done');
    return `${detail}, ${streams}, ${progress.length} progress samples`;
  });

  await r.step('MP3 with pause and resume continuing from the partial file', async () => {
    await send({ kind: 'settings:update', patch: { defaultOutput: { type: 'mp3', videoQuality: '360p', audioBitrate: 192 } } });
    await add(RICK);
    const id = vid(RICK);
    await row(id).getByTestId('row-download').click();
    await waitItem(id, '≥ 25%', (i) => i.status === 'downloading' && i.progress >= 0.25);
    await row(id).getByTestId('row-pause').click();
    const paused = await waitItem(id, 'paused', (i) => i.status === 'paused');
    const parts = readdirSync(join(PARTIAL, paused.jobId)).filter((f) => f.endsWith('.part'));
    assert(parts.length > 0, 'no .part file kept');
    const onDisk = parts.reduce((n, f) => n + statSync(join(PARTIAL, paused.jobId, f)).size, 0);
    // The paused position shown is what's really on disk (yt-dlp's own last line can trail by a read block).
    assert(Math.abs(onDisk - paused.bytesDone) < 64 * 1024, `paused shows ${paused.bytesDone} B, ${onDisk} B on disk`);
    await row(id).click(ROW_SPOT);
    await shot('d03-paused');
    const t1 = Date.now();
    await row(id).getByTestId('row-resume').click();
    // Wait for the first fresh progress event (bytes moved); a restart from zero would show as a drop.
    const firstAfter = await waitItem(id, 'fresh progress', (i) => i.status === 'downloading' && i.bytesDone !== paused.bytesDone, 60000);
    assert(firstAfter.jobId === paused.jobId, 'resume used a new job');
    assert(firstAfter.bytesDone >= onDisk, `restarted: ${firstAfter.bytesDone} B after pausing with ${onDisk} B on disk`);
    await waitItem(id, 'converting', (i) => i.status === 'converting' || i.status === 'completed');
    const done = await waitItem(id, 'completed', (i) => i.status === 'completed' || i.status === 'failed');
    assert(done.status === 'completed', `failed: ${done.statusMessage}`);
    assert(seen(id, t1).some((i) => i.status === 'converting' && i.progress > 0 && i.progress < 1), 'no conversion progress seen');
    const probe = ffprobe(done.outputPath);
    const a = probe.streams[0];
    assert(a.codec_name === 'mp3' && Math.round(a.bit_rate / 1000) === 192, JSON.stringify(a));
    assert(probe.format.tags?.title, 'no ID3 title');
    assert(probe.streams.some((s) => s.disposition.attached_pic && s.codec_name === 'mjpeg'), 'no cover art in the MP3');
    return `paused at ${Math.round(paused.progress * 100)}%, resumed at ${Math.round(firstAfter.progress * 100)}%, ${done.outputPath.split('/').pop()} @ 192 kbps`;
  });

  await r.step('Cancel stops the job and removes its partial files', async () => {
    await add(DESPACITO);
    const id = vid(DESPACITO);
    await row(id).getByTestId('row-download').click();
    const running = await waitItem(id, 'progress', (i) => i.status === 'downloading' && i.progress > 0.05);
    await row(id).getByTestId('row-cancel').click();
    const c = await waitItem(id, 'canceled', (i) => i.status === 'canceled');
    assert(c.jobId === null && c.progress === null, JSON.stringify(c));
    const end = Date.now() + 5000;
    while (existsSync(join(PARTIAL, running.jobId)) && Date.now() < end) await sleep(100);
    assert(!existsSync(join(PARTIAL, running.jobId)), 'partial files left after cancel');
    assert(!readdirSync(OUT).some((f) => /Despacito/i.test(f)), 'a file was written');
    return 'canceled at ' + Math.round(running.progress * 100) + '%';
  });

  await r.step('Concurrency limit: with 1 slot, the second job waits, then runs', async () => {
    await send({ kind: 'settings:update', patch: { maxConcurrent: 1 } });
    await add(GANGNAM);
    await add(QUEEN);
    const t0 = Date.now();
    await row(vid(GANGNAM)).click(ROW_SPOT);
    await row(vid(QUEEN)).click({ ...ROW_SPOT, modifiers: ['Meta'] });
    const label = await page.getByTestId('download').innerText();
    assert(label.trim() === 'Download 2', label);
    await page.getByTestId('download').click();
    // Clear the selection so the toolbar shows queue activity (Escape is handled by the focused queue pane).
    for (let k = 0; k < 10 && /selected/.test(await page.getByTestId('queue-count').innerText()); k++) {
      await row(vid(QUEEN)).locator('[data-testid=row-title]').click();
      await page.keyboard.press('Escape');
      await sleep(100);
    }
    await waitFor('one running, one queued', (all) => {
      const g = all.find((i) => i.videoId === vid(GANGNAM));
      const q = all.find((i) => i.videoId === vid(QUEEN));
      return ['downloading', 'converting'].includes(g?.status) && q?.status === 'queued';
    });
    await page.getByTestId('activity').waitFor();
    await shot('d04-concurrency');

    const popup = await ctx.newPage();
    await popup.setViewportSize({ width: 340, height: 480 });
    await popup.goto(POPUP);
    await popup.getByTestId('popup-running').waitFor();
    const counts = await popup.getByTestId('popup-counts').innerText();
    assert(/1 downloading/.test(counts) && /1 waiting/.test(counts), counts);
    await shot('d05-popup-running', popup);
    await popup.close();

    for (const u of [GANGNAM, QUEEN]) {
      const d = await waitItem(vid(u), 'completed', (i) => i.status === 'completed' || i.status === 'failed', 180000);
      assert(d.status === 'completed', `${u} failed: ${d.statusMessage}`);
    }
    const max = Math.max(...samples.filter((s) => s.t >= t0).map((s) => s.items.filter((i) => ['downloading', 'converting'].includes(i.status)).length));
    assert(max === 1, `${max} ran at once`);
    return `${counts}; max ${max} running`;
  });

  await r.step('Helper loss mid-download: paused with a reason, resumes from the partial file', async () => {
    const id = vid(DESPACITO);
    await row(id).getByRole('button', { name: 'Retry' }).click(); // canceled → queued with a fresh job
    const before = await waitItem(id, '≥ 15%', (i) => i.status === 'downloading' && i.progress >= 0.15);
    const status = await send({ kind: 'helper:getStatus' });
    process.kill(status.value.hello.pid, 'SIGKILL');
    const interrupted = await waitItem(id, 'interrupted', (i) => i.status === 'paused', 15000);
    assert(interrupted.statusMessage, 'no reason given');
    assert(interrupted.jobId === before.jobId, 'job id changed');
    const detail = await row(id).getByTestId('row-detail').innerText();
    await shot('d06-interrupted');
    await row(id).getByTestId('row-resume').click();
    await page.locator('[data-testid=helper-badge][data-state=connected]').first().waitFor({ timeout: 15000 });
    const first = await waitItem(id, 'fresh progress', (i) => i.status === 'downloading' && i.bytesDone !== interrupted.bytesDone, 60000);
    assert(first.progress >= interrupted.progress - 0.02, `restarted from ${first.progress}`);
    const done = await waitItem(id, 'completed', (i) => i.status === 'completed' || i.status === 'failed', 180000);
    assert(done.status === 'completed', `failed: ${done.statusMessage}`);
    return `“${detail}”; resumed at ${Math.round(first.progress * 100)}%`;
  });

  await r.step('History lists every finished file and notices deleted ones', async () => {
    await page.getByTestId('nav-history').click();
    const hrows = page.locator('[data-testid=history-row][data-status=completed]');
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=history-row][data-status=completed]').length === 5);
    await page.locator('[data-testid=history-reveal]').nth(4).waitFor();
    assert((await page.getByTestId('history-open').count()) === 5, 'open buttons');
    await shot('d07-history');
    const zoo = await item(vid(ZOO));
    rmSync(zoo.outputPath);
    await page.reload();
    await page.getByText('File moved or deleted').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => document.querySelectorAll('[data-testid=history-open]').length === 4);
    return `${await hrows.count()} completed entries; deleted file flagged`;
  });

  await r.step('Helper refuses to open paths outside allowed folders', async () => {
    const res = await send({ kind: 'helper:call', request: { type: 'openPath', path: '/etc/hosts', reveal: false } });
    assert(res.ok && !res.value.ok && res.value.error.code === 'INVALID_PATH', JSON.stringify(res));
    return res.value.error.message;
  });
} finally {
  sampling = false;
  await sampler;
  await cleanup();
  rmSync(BASE, { recursive: true, force: true });
}
process.exit(r.done());
