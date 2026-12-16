// End-to-end check for opt-in AI tagging: the drawer sends only public item
// fields to the configured endpoint, stores the result, and leaves user tags
// and notes alone.
//   node test/ai-ui.mjs   (needs Playwright with Chromium)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const PAGE = `<!doctype html><html><head><meta charset="utf-8"></head>
<body><button data-testid="SideNav_AccountSwitcher_Button">@me</button></body></html>`;

let request = null;
let requests = 0;
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    let body = {};
    try {
      body = JSON.parse(raw || '{}');
    } catch {}
    request = { url: req.url, headers: req.headers, body };
    requests++;
    const user = (body.messages || []).find((m) => m.role === 'user')?.content || '';
    const itemsText = user.slice(user.indexOf('['));
    let items = [];
    try {
      items = JSON.parse(itemsText);
    } catch {}
    const content = JSON.stringify({
      items: items.map((it) => ({
        id: it.id,
        tags: ['AI', 'topic'],
        summary: `AI summary for ${it.handle || it.id}`,
      })),
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

// Chrome cannot answer a host-permission prompt in a headless test. Copy the
// extension and grant the test endpoint up front.
const tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ai-'));
fs.cpSync(ext, tmpExt, { recursive: true });
const manifestPath = path.join(tmpExt, 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
manifest.host_permissions = ['http://127.0.0.1/*'];
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

const errors = [];
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  locale: 'en-US',
  args: [`--disable-extensions-except=${tmpExt}`, `--load-extension=${tmpExt}`, '--lang=en-US'],
});

const waitFor = async (fn, timeout = 15000) => {
  const started = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - started > timeout) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

try {
  await ctx.addCookies([{ name: 'twid', value: 'u%3D42', domain: '.x.com', path: '/' }]);
  await ctx.route(/^https:\/\/x\.com\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: PAGE })
  );

  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  await sw.evaluate(
    async (settings) => {
      await chrome.storage.local.set({
        'rw:42:bookmarks': [
          {
            id: 'b1',
            url: 'https://x.com/alice/status/b1',
            handle: 'alice',
            name: 'Alice',
            text: 'post about machine learning',
            bookmarkedAt: Date.now() - 1000,
            tags: ['manual'],
            note: 'private note',
          },
        ],
        'rw:42:following': [
          {
            userId: 'u2',
            handle: 'bob',
            name: 'Bob',
            bio: 'builds databases',
            followsYou: true,
            tags: ['friend'],
            note: 'following private',
            syncedAt: Date.now() - 1000,
          },
        ],
        aiApiBase: settings.base,
        aiApiModel: 'test-model',
        aiApiKey: 'sk-test',
      });
    },
    { base: `http://127.0.0.1:${port}/v1` }
  );

  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://x.com/i/bookmarks');
  await page.waitForFunction(() => document.getElementById('x-rewind'));

  await page.locator('#x-rewind .fab').click();
  await page.locator('#x-rewind .tab[data-tab="bookmarks"]').click();
  await page.locator('#x-rewind [data-act="ai-tags"]').click();

  const storedBookmarks = async () =>
    (await sw.evaluate(() => chrome.storage.local.get('rw:42:bookmarks')))['rw:42:bookmarks'] || [];
  await waitFor(async () => (await storedBookmarks())[0]?.ai);

  assert.ok(request, 'the AI endpoint must be called');
  assert.equal(request.headers.authorization, 'Bearer sk-test');
  assert.equal(request.body.model, 'test-model');
  const user = request.body.messages.find((m) => m.role === 'user')?.content || '';
  assert.ok(user.includes('post about machine learning'));
  assert.ok(!user.includes('private note'), 'user note must not be sent');
  assert.ok(!user.includes('manual'), 'user tags must not be sent');
  assert.ok(!user.includes('https://x.com/alice/status/b1'), 'the item URL must not be sent');

  const saved = (await storedBookmarks())[0];
  assert.deepEqual(saved.ai.tags, ['AI', 'topic']);
  assert.equal(saved.ai.summary, 'AI summary for alice');
  assert.deepEqual(saved.tags, ['manual']);
  assert.equal(saved.note, 'private note');

  await page.locator('#x-rewind .tag-chip.ai').first().waitFor();
  await page.locator('#x-rewind .pill.ai').first().waitFor();
  assert.ok((await page.locator('#x-rewind .pill.ai').count()) > 0);

  const extensionId = new URL(sw.url()).host;
  const optionsPage = await ctx.newPage();
  optionsPage.on('pageerror', (e) => errors.push(e.message));
  await optionsPage.goto(`chrome-extension://${extensionId}/options.html`);
  await optionsPage.waitForFunction(() => document.getElementById('base')?.value);
  assert.equal(await optionsPage.locator('#base').inputValue(), `http://127.0.0.1:${port}/v1`);
  assert.equal(await optionsPage.locator('#model').inputValue(), 'test-model');
  assert.equal(await optionsPage.locator('#key').inputValue(), 'sk-test');
  await optionsPage.waitForFunction(() => document.getElementById('perm')?.textContent.trim());
  assert.match(await optionsPage.locator('#perm').textContent(), /allowed/i);
  assert.ok((await optionsPage.locator('#privacy').textContent()).includes('post ID'));

  await page.bringToFront();
  await page.locator('#x-rewind .tab[data-tab="following"]').click();
  await page.locator('#x-rewind .card .name', { hasText: 'Bob' }).waitFor();
  await page.locator('#x-rewind [data-act="ai-tags"]').waitFor();
  await waitFor(() => page.locator('#x-rewind [data-act="ai-tags"]').isEnabled());

  const storedFollowing = async () =>
    (await sw.evaluate(() => chrome.storage.local.get('rw:42:following')))['rw:42:following'] || [];

  // Records captured before the bio parser store no bioKnown flag. AI Tags
  // must stop and ask for one Auto-Sync instead of calling the model with an
  // empty bio.
  const beforeGuard = requests;
  await page.locator('#x-rewind [data-act="ai-tags"]').click();
  await page.locator('#x-rewind .status-banner.error', { hasText: 'Profile bios are missing' }).waitFor();
  await page.waitForTimeout(200);
  assert.equal(requests, beforeGuard, 'AI must not be called while bios are unknown');
  assert.equal((await storedFollowing())[0].ai, undefined);

  // Auto-Sync (or a live Following capture) marks the bio as loaded.
  await sw.evaluate(async () => {
    const key = 'rw:42:following';
    const got = await chrome.storage.local.get(key);
    const list = got[key] || [];
    if (list[0]) list[0].bioKnown = true;
    await chrome.storage.local.set({ [key]: list });
  });
  await page.waitForTimeout(400);

  await page.locator('#x-rewind [data-act="ai-tags"]').click();
  await waitFor(async () => (await storedFollowing())[0]?.ai);

  const system = request.body.messages.find((m) => m.role === 'system')?.content || '';
  assert.ok(system.includes('from this exact list'), 'following prompt must constrain tags to the fixed list');
  assert.ok(system.includes('Machine Learning'));
  const followingBody = request.body.messages.find((m) => m.role === 'user')?.content || '';
  assert.ok(followingBody.includes('"bio":"builds databases"'), 'the account bio must reach the AI');
  assert.ok(followingBody.includes('"handle":"bob"'));
  assert.ok(!followingBody.includes('followsYou'), 'the relationship flag must not be sent');
  assert.ok(!followingBody.includes('following private'), 'the user note must not be sent');
  assert.ok(!followingBody.includes('friend'), 'user tags must not be sent');
  const savedFollowing = (await storedFollowing())[0];
  assert.deepEqual(savedFollowing.ai.tags, ['AI'], 'off-list tags are dropped for following');
  assert.deepEqual(savedFollowing.tags, ['friend']);
  assert.equal(savedFollowing.note, 'following private');

  assert.deepEqual(errors, []);
  console.log('ok  opt-in AI tags use only public fields, persist, render, and load in settings');
  console.log('ok  AI Tags blocks on unknown bios and follows the fixed 31-tag vocabulary');
} finally {
  await ctx.close();
  server.close();
  fs.rmSync(tmpExt, { recursive: true, force: true });
}
