/**
 * "On this page" end-to-end: real YouTube search and Mix pages, scanned from the popup and added to the queue.
 * Usage: npm run e2e:page [-- --headed]      Screenshots go to $TUBEFLOW_SHOTS when set.
 *
 * Chrome grants `activeTab` only when a person clicks the toolbar icon, so this run loads a copy of the
 * extension with youtube.com host access instead; the popup code path is otherwise the real one.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { assert, DASHBOARD, launch, POPUP, reporter } from './lib/harness.mjs';

const SEARCH = 'https://www.youtube.com/results?search_query=karan+aujla';
const MIX = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ';
const shots = process.env.TUBEFLOW_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const { ctx, cleanup } = await launch('page', { hostPermissions: ['https://www.youtube.com/*'] });
const r = reporter('TubeFlow "On this page" verification');
const dash = await ctx.newPage();
const yt = await ctx.newPage();
const shot = async (name, p) => {
  if (!shots) return;
  await p.waitForTimeout(300);
  await p.screenshot({ path: join(shots, `${name}.png`) });
};
const state = () => dash.evaluate(() => chrome.storage.local.get(['tf.items', 'tf.batches']).then((s) => ({ items: s['tf.items'] ?? [], batches: s['tf.batches'] ?? [] })));
const ytTabId = () => dash.evaluate(() => chrome.tabs.query({ url: 'https://www.youtube.com/*' }).then((t) => t[0]?.id));
const openPopup = async () => {
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 340, height: 600 });
  await p.goto(`${POPUP}?tabId=${await ytTabId()}`);
  return p;
};

try {
  await r.step('Setup', async () => {
    await dash.goto(DASHBOARD);
    await dash.evaluate(() => chrome.runtime.sendMessage({ kind: 'settings:update', patch: { rightsAcknowledged: true } }));
    await yt.goto(SEARCH, { waitUntil: 'domcontentloaded' });
    await yt.waitForSelector('ytd-search a[href*="/watch?v="]', { timeout: 20000 });
    await yt.waitForTimeout(2500);
  });

  let total = 0;
  await r.step('Search page: lists the songs, toggle shows them, pick and add', async () => {
    const p = await openPopup();
    await p.locator('[data-testid=page-videos][data-kind=search]').waitFor({ timeout: 15000 });
    const title = await p.getByTestId('page-videos-title').innerText();
    assert(/^Search: karan aujla · \d+ songs$/.test(title), title);
    total = Number(/· (\d+)/.exec(title)[1]);
    assert(total >= 5, `only ${total} songs`);
    assert((await p.getByTestId('page-add').innerText()) === `Add all ${total}`, await p.getByTestId('page-add').innerText());
    await shot('p01-search-collapsed', p);
    await p.getByTestId('page-toggle').click();
    const rows = p.getByTestId('page-video');
    assert((await rows.count()) === total, `${await rows.count()} rows`);
    await rows.nth(0).locator('input').uncheck();
    await rows.nth(1).locator('input').uncheck();
    assert((await p.getByTestId('page-add').innerText()) === `Add ${total - 2}`, await p.getByTestId('page-add').innerText());
    await p.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('[data-testid=page-video] img')].slice(0, 4);
      return imgs.length === 4 && imgs.every((i) => i.complete && i.naturalWidth > 0);
    }, null, { timeout: 15000 });
    await shot('p02-search-open', p);
    await p.getByTestId('page-add').click();
    await p.getByText(`Added ${total - 2} songs`).waitFor();
    const s = await state();
    assert(s.items.length === total - 2, `${s.items.length} items`);
    assert(s.batches.some((b) => b.name === 'Search: karan aujla'), JSON.stringify(s.batches.map((b) => b.name)));
    await p.close();
    return `${total} songs; added ${total - 2} as batch “Search: karan aujla”`;
  });

  await r.step('Reopening offers only what isn’t queued yet', async () => {
    const p = await openPopup();
    await p.getByTestId('page-add').waitFor();
    const label = await p.getByTestId('page-add').innerText();
    assert(label === 'Add all 2', label);
    await p.getByTestId('page-add').click();
    await p.getByText('Added 2 songs').waitFor();
    assert((await state()).items.length === total, 'not all added');
    assert((await p.getByTestId('page-add').innerText()) === 'All in queue', 'button should say All in queue');
    await p.close();
  });

  await r.step('Mix page: Mix panel and Up next as separate lists', async () => {
    await yt.goto(MIX, { waitUntil: 'domcontentloaded' });
    await yt.waitForSelector('ytd-playlist-panel-video-renderer a[href*="/watch?v="]', { timeout: 20000 });
    await yt.waitForTimeout(3000);
    const p = await openPopup();
    await p.locator('[data-testid=page-videos][data-kind=playlist]').waitFor({ timeout: 15000 });
    const title = await p.getByTestId('page-videos-title').innerText();
    assert(/^Mix [-–] .+ · \d+ songs$/.test(title), title);
    const mixCount = Number(/· (\d+) songs$/.exec(title)[1]);
    await p.getByTestId('page-tab-related').waitFor();
    await shot('p03-mix', p);
    const before = (await state()).items.length;
    await p.getByTestId('page-add').click();
    await p.getByText(/Added \d+ songs?/).waitFor();
    const s = await state();
    assert(s.items.length - before > 0 && s.items.length - before <= mixCount, `added ${s.items.length - before} of ${mixCount}`);
    assert(s.batches.some((b) => /^Mix [-–] /.test(b.name)), 'no Mix batch');
    await p.getByTestId('page-tab-related').click();
    await p.locator('[data-testid=page-videos][data-kind=related]').waitFor();
    await p.close();
    return `${title}; added ${s.items.length - before}`;
  });

  await r.step('Queue shows the new batches', async () => {
    await dash.reload();
    await dash.getByTestId('queue-row').first().waitFor();
    await dash.waitForTimeout(800);
    await shot('p04-queue', dash);
    return `${await dash.getByTestId('queue-row').count()} rows`;
  });

  await r.step('Non-YouTube tab: no “On this page” card', async () => {
    await yt.goto('https://example.com/');
    const p = await ctx.newPage();
    const id = await dash.evaluate(() => chrome.tabs.query({ url: 'https://example.com/*' }).then((t) => t[0]?.id));
    await p.goto(`${POPUP}?tabId=${id}`);
    await p.getByTestId('popup').waitFor();
    await p.waitForTimeout(1000);
    assert((await p.getByTestId('page-videos').count()) === 0, 'card shown on a non-YouTube page');
    await p.close();
  });
} finally {
  await cleanup();
}
process.exit(r.done());
