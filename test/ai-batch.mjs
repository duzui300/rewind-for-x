// Checks that AI Tags rotates through untagged accounts instead of retrying
// the same first 200 items on every click.
//   node test/ai-batch.mjs   (needs Playwright with Chromium)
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

const decisionBodies = [];
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (chunk) => (raw += chunk));
  req.on('end', () => {
    if (req.url === '/v1/systemone') {
      let body = {};
      try {
        body = JSON.parse(raw || '{}');
      } catch {}
      decisionBodies.push(body);
      const answers = {};
      for (const name of Object.keys(body.questions || {})) {
        answers[name] = {
          type: 'choice',
          choice: 'AI',
          confidence: 1,
          probabilities: { AI: 1 },
        };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ answers }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;

const tmpExt = fs.mkdtempSync(path.join(os.tmpdir(), 'rw-ai-batch-'));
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

const waitFor = async (fn, timeout = 20000) => {
  const started = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - started > timeout) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
};

const handlesOfAll = () => {
  const handles = [];
  for (const body of decisionBodies) {
    for (const item of Object.values(body.questions || {})) {
      const match = String(item.instructions || '').match(/@(u\d+)/);
      if (match) handles.push(match[1]);
    }
  }
  return handles;
};

try {
  const total = 205;
  const seeded = Array.from({ length: total }, (_, i) => {
    const handle = `u${String(i).padStart(3, '0')}`;
    return {
      userId: `id-${handle}`,
      handle,
      name: `User ${handle}`,
      bio: `bio for ${handle}`,
      bioKnown: true,
      followsYou: true,
      tags: [],
      note: '',
      syncedAt: Date.now() - i,
    };
  });

  await ctx.addCookies([{ name: 'twid', value: 'u%3D42', domain: '.x.com', path: '/' }]);
  await ctx.route(/^https:\/\/x\.com\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: PAGE })
  );

  const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
  await sw.evaluate(
    async ({ following, base }) => {
      await chrome.storage.local.set({
        activeAccount: '42',
        'rw:42:following': following,
        'rw:42:bookmarks': [],
        aiEngine: 'decision',
        decisionApiBase: base,
        decisionApiModel: 'test-decision',
        decisionApiKey: '',
      });
    },
    { following: seeded, base: `http://127.0.0.1:${port}/v1` }
  );

  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('https://x.com/i/bookmarks');
  await page.waitForFunction(() => document.getElementById('x-rewind'));
  await page.locator('#x-rewind .fab').click();
  await page.locator('#x-rewind .tab[data-tab="following"]').click();
  await page.locator('#x-rewind [data-act="ai-tags"]').waitFor();
  await waitFor(() => page.locator('#x-rewind [data-act="ai-tags"]').isEnabled());

  const storedFollowing = async () =>
    (await sw.evaluate(() => chrome.storage.local.get('rw:42:following')))['rw:42:following'] || [];
  const tagged = async () => (await storedFollowing()).filter((u) => u.ai);
  const handles = (start, end) => handlesOfAll().slice(start, end);
  const uHandles = (count) =>
    Array.from({ length: count }, (_, i) => `u${String(i).padStart(3, '0')}`);

  // First run selects the first 200 untagged accounts in shown order.
  await page.locator('#x-rewind [data-act="ai-tags"]').click();
  await waitFor(async () => (await tagged()).length === 200);
  assert.equal(decisionBodies.length, 10);
  assert.deepEqual(handles(0, 20), uHandles(20));

  // Second run selects only the 5 remaining untagged accounts.
  await waitFor(() => page.locator('#x-rewind [data-act="ai-tags"]').isEnabled());
  await page.locator('#x-rewind [data-act="ai-tags"]').click();
  await waitFor(async () => (await tagged()).length === total);
  assert.equal(decisionBodies.length, 11, 'second click should tag only the 5 remaining items');
  assert.deepEqual(handles(200, 205), ['u200', 'u201', 'u202', 'u203', 'u204']);
  assert.ok((await tagged()).every((u) => u.ai.tags[0] === 'AI' && u.ai.summary === ''));

  // Third run rotates in the oldest AI timestamps once all items are tagged.
  await waitFor(() => page.locator('#x-rewind [data-act="ai-tags"]').isEnabled());
  await page.waitForTimeout(25);
  const thirdStart = Date.now();
  const beforeThird = decisionBodies.length;
  await page.locator('#x-rewind [data-act="ai-tags"]').click();
  await waitFor(
    async () => (await storedFollowing()).filter((u) => (u.ai?.at || 0) >= thirdStart).length === 200
  );
  assert.equal(decisionBodies.length, beforeThird + 10);
  assert.deepEqual(handles(205, 405), uHandles(200));

  // Fourth run: even identical results refresh ai.at, so the second batch
  // moves to the front instead of sticking on the first 200.
  await waitFor(() => page.locator('#x-rewind [data-act="ai-tags"]').isEnabled());
  await page.waitForTimeout(25);
  const fourthStart = Date.now();
  const beforeFourth = decisionBodies.length;
  await page.locator('#x-rewind [data-act="ai-tags"]').click();
  await waitFor(() => decisionBodies.length === beforeFourth + 10);
  await waitFor(
    async () =>
      (await storedFollowing())
        .filter((u) => ['u200', 'u201', 'u202', 'u203', 'u204'].includes(u.handle))
        .every((u) => (u.ai?.at || 0) >= fourthStart)
  );
  assert.equal(decisionBodies.length, beforeFourth + 10);
  assert.deepEqual(handles(405, 410), ['u200', 'u201', 'u202', 'u203', 'u204']);

  assert.deepEqual(errors, []);
  console.log('ok  AI Tags rotates through untagged accounts and then oldest AI tags');
} finally {
  await ctx.close();
  server.close();
  fs.rmSync(tmpExt, { recursive: true, force: true });
}
