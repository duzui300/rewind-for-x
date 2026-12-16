// Behaviour checks for the account-scoped storage, Following self-filter,
// tag rendering, sync resume, and confirmed unbookmark.
//   node test/features.mjs   (needs Playwright with Chromium)
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const ext = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS || path.join(ext, 'test', 'out');
fs.mkdirSync(shots, { recursive: true });

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; background: #fff; color: #000; }
  [data-testid="UserCell"] { height: 40px; }
</style></head><body>
  <button data-testid="SideNav_AccountSwitcher_Button">@me</button>
  <div id="cells"></div>
</body></html>`;

const tweet = (id, handle, text) => ({
  rest_id: id,
  core: {
    user_results: {
      result: {
        rest_id: `u-${id}`,
        core: { screen_name: handle, name: handle },
        avatar: { image_url: '' },
      },
    },
  },
  legacy: {
    full_text: text,
    created_at: 'Wed Nov 09 10:00:00 +0000 2026',
    extended_entities: { media: [] },
  },
});

const user = (id, handle, name) => ({
  rest_id: id,
  core: { screen_name: handle, name },
  legacy: { description: `${name} bio`, followers_count: 1 },
  relationship_perspectives: { followed_by: true },
});

const bookmarksData = (items, cursor) => {
  const entries = items.map((item) => ({
    content: { itemContent: { tweet_results: { result: item } } },
  }));
  if (cursor) entries.push({ content: { cursorType: 'Bottom', value: cursor } });
  return { data: { bookmark_timeline_v2: { timeline: { instructions: [{ entries }] } } } };
};

const followingData = (ownerId, ownerHandle, users) => ({
  data: {
    user: {
      result: {
        ...(ownerId ? { rest_id: ownerId, core: { screen_name: ownerHandle } } : {}),
        timeline: {
          timeline: {
            instructions: [
              {
                entries: users.map((u) => ({
                  content: { itemContent: { user_results: { result: u } } },
                })),
              },
            ],
          },
        },
      },
    },
  },
});

const userCell = (id, handle, name) => `<div data-testid="UserCell">
  <a href="/${handle}"><img src=""></a>
  <a href="/${handle}">${name}</a>
  <a href="/${handle}">@${handle}</a>
  <div data-testid="UserDescription">${name} bio</div>
  <button data-testid="${id}-unfollow">Following</button>
</div>`;

const errors = [];
let lastFollowingUserId = '';
let lastFollowingMethod = '';
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  viewport: { width: 1280, height: 800 },
  locale: 'en-US',
  args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--lang=en-US'],
});

await ctx.addCookies([
  { name: 'twid', value: 'u%3D42', domain: '.x.com', path: '/' },
  { name: 'ct0', value: 'test', domain: '.x.com', path: '/' },
]);

await ctx.route(/^https:\/\/x\.com\//, (route) => {
  const u = new URL(route.request().url());
  if (u.pathname.startsWith('/i/api/graphql/')) {
    let graphqlVars = {};
    try {
      graphqlVars = JSON.parse(u.searchParams.get('variables') || '{}');
    } catch {}
    if (!graphqlVars || typeof graphqlVars !== 'object' || !Object.keys(graphqlVars).length) {
      try {
        graphqlVars = route.request().postDataJSON()?.variables || {};
      } catch {}
    }
    if (u.pathname.endsWith('/Following')) {
      const vars = graphqlVars;
      lastFollowingMethod = route.request().method();
      const ownerParam = u.searchParams.get('owner');
      const owner = String(vars.userId || ownerParam || '42');
      const syncing = !ownerParam && Boolean(vars.userId);
      lastFollowingUserId = syncing ? String(vars.userId) : '';
      // Real Following responses contain only the timeline, with no owner
      // block. Auto-Sync must accept that shape.
      const body = followingData(
        syncing ? null : owner,
        syncing ? '' : owner === '42' ? 'me' : 'someone',
        [user(`i${owner}`, `${syncing ? 'synced' : 'intercepted'}${owner}`, syncing ? 'Synced' : 'Intercepted')]
      );
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    }
    if (u.pathname.endsWith('/Bookmarks')) {
      const vars = JSON.parse(u.searchParams.get('variables') || '{}');
      const body =
        vars.cursor === 'C1'
          ? bookmarksData([tweet('s2', 'sync2', 'second sync page')], null)
          : bookmarksData([tweet('s1', 'sync1', 'first sync page')], 'C1');
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    }
    if (u.pathname.endsWith('/DeleteBookmark')) {
      let id = '';
      try {
        id = route.request().postDataJSON()?.variables?.tweet_id || '';
      } catch {}
      const body =
        id === 'c2'
          ? { data: {} }
          : { data: { tweet_bookmark_delete: 'Done' } };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  }
  return route.fulfill({ contentType: 'text/html', body: PAGE });
});

const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker'));
const read = async (key) => (await sw.evaluate((k) => chrome.storage.local.get(k), key))[key];
const bookmarks = async () => (await read('rw:42:bookmarks')) || [];
const following = async () => (await read('rw:42:following')) || [];

const waitFor = async (fn, timeout = 8000) => {
  const started = Date.now();
  for (;;) {
    if (await fn()) return;
    if (Date.now() - started > timeout) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 100));
  }
};

const post = (page, msg) => page.evaluate((m) => window.postMessage(m, location.origin), msg);

const page = await ctx.newPage();
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto('https://x.com/home');
await page.waitForFunction(() => document.getElementById('x-rewind'));

// 1. Two tabs add different bookmarks; neither may be lost.
const page2 = await ctx.newPage();
await page2.goto('https://x.com/home');
await page2.waitForFunction(() => document.getElementById('x-rewind'));
await post(page, { source: 'rewindxm-main', type: 'graphql', op: 'Bookmarks', data: bookmarksData([tweet('b1', 'alice', 'one')], null) });
await post(page2, { source: 'rewindxm-main', type: 'graphql', op: 'Bookmarks', data: bookmarksData([tweet('b2', 'bob', 'two')], null) });
await waitFor(async () => {
  const ids = (await bookmarks()).map((i) => i.id);
  return ids.includes('b1') && ids.includes('b2');
});
console.log('ok  concurrent tabs keep both bookmarks');
await page2.close();

// 2. Following accepts only requests targeting the signed-in account, and the DOM fallback only self pages.
await post(page, {
  source: 'rewindxm-main',
  type: 'graphql',
  op: 'Following',
  variables: { userId: '42' },
  data: followingData('42', 'me', [user('u1', 'alice', 'Alice')]),
});
await post(page, {
  source: 'rewindxm-main',
  type: 'graphql',
  op: 'Following',
  variables: { userId: '42' },
  data: followingData('43', 'someone', [user('u2', 'stranger', 'Stranger')]),
});
await post(page, {
  source: 'rewindxm-main',
  type: 'graphql',
  op: 'Following',
  variables: { userId: '43' },
  data: followingData(null, '', [user('u3', 'otherpage', 'Other Page')]),
});
await post(page, {
  source: 'rewindxm-main',
  type: 'graphql',
  op: 'Following',
  variables: { userId: '42' },
  data: followingData(null, '', [user('u4', 'modern', 'Modern')]),
});
await waitFor(async () => (await following()).some((u) => u.handle === 'alice'));
await waitFor(async () => (await following()).some((u) => u.handle === 'modern'));
await page.waitForTimeout(400);
assert.ok(!(await following()).some((u) => u.handle === 'stranger'));
assert.ok(!(await following()).some((u) => u.handle === 'someone'));
assert.ok(!(await following()).some((u) => u.handle === 'otherpage'));

// The MAIN-world interceptor must apply the same request-target check to X's own fetch.
const followingFetch = (userId, owner) =>
  page.evaluate(
    ([uid, own]) =>
      fetch(
        '/i/api/graphql/q1/Following?owner=' +
          own +
          '&variables=' +
          encodeURIComponent(JSON.stringify({ userId: uid }))
      ),
    [userId, owner]
  );
await followingFetch('43', '43');
await page.waitForTimeout(600);
assert.ok(!(await following()).some((u) => u.handle === 'intercepted43'));
await followingFetch('42', '42');
await waitFor(async () => (await following()).some((u) => u.handle === 'intercepted42'));

await page.evaluate(() => history.pushState({}, '', '/other/following'));
await page.evaluate((html) => {
  document.getElementById('cells').innerHTML = html;
}, userCell('9001', 'stranger', 'Stranger'));
await page.waitForTimeout(700);
assert.ok(!(await following()).some((u) => u.handle === 'stranger'));

await page.evaluate(() => history.pushState({}, '', '/me/following'));
await page.evaluate((html) => {
  document.getElementById('cells').innerHTML = html;
}, userCell('9002', 'friend', 'Friend'));
await waitFor(async () => (await following()).some((u) => u.handle === 'friend'));
console.log('ok  Following self-filter covers GraphQL and DOM');

// Auto-Sync must replace a stale stranger userId with the signed-in user.
await post(page, {
  source: 'rewindxm-main',
  type: 'opTemplate',
  op: 'Following',
  template: { queryId: 'qfollow', variables: { userId: '43', count: 20 }, features: { f: true }, method: 'POST' },
  auth: '',
});
await page.locator('#x-rewind .fab').click();
await page.locator('#x-rewind .tab[data-tab="following"]').click();
await page.locator('#x-rewind [data-act="sync"]').click();
await waitFor(async () => (await following()).some((u) => u.handle === 'synced42'));
assert.equal(lastFollowingUserId, '42');
assert.equal(lastFollowingMethod, 'POST', 'Auto-Sync replays the captured HTTP method');
assert.ok(!(await following()).some((u) => u.handle === 'synced43'));
console.log('ok  Following Auto-Sync forces the signed-in userId');

// 3. Tags render as text, never as HTML.
await page.evaluate(() => history.pushState({}, '', '/i/bookmarks'));
await page.waitForTimeout(400);
if (!(await page.locator('#x-rewind .panel.open').count())) {
  await page.locator('#x-rewind .fab').click();
}
await page.locator('#x-rewind .tab[data-tab="bookmarks"]').click();
await page.locator('#x-rewind [data-edit="b1"]').click();
await page.locator('#x-rewind .ed-tags').fill('<img src=x onerror=window.__xss=1>');
await page.locator('#x-rewind [data-ed-save="b1"]').click();
assert.equal(await page.locator('#x-rewind .tagbar img').count(), 0);
assert.equal(await page.evaluate(() => window.__xss), undefined);
console.log('ok  tag text cannot become HTML');

// 4. Sync resumes from its saved cursor instead of restarting page 1.
await post(page, {
  source: 'rewindxm-main',
  type: 'opTemplate',
  op: 'Bookmarks',
  template: { queryId: 'qsync', variables: { count: 20 }, features: { f: true } },
  auth: '',
});
await post(page, {
  source: 'rewindxm-main',
  type: 'opTemplate',
  op: 'DeleteBookmark',
  template: { queryId: 'qdel', variables: {}, features: {} },
  auth: '',
});
await page.locator('#x-rewind .tab[data-tab="bookmarks"]').click();
await page.locator('#x-rewind [data-act="sync"]').click();
await waitFor(async () => (await read('rw:42:syncCursors'))?.Bookmarks === 'C1');
await page.locator('#x-rewind .sb-stop').click();
await waitFor(async () => (await page.locator('#x-rewind [data-act="sync"]').count()) === 1);
assert.ok((await bookmarks()).some((i) => i.id === 's1'));
assert.ok(!(await bookmarks()).some((i) => i.id === 's2'));

await page.locator('#x-rewind [data-act="sync"]').click();
await waitFor(async () => (await bookmarks()).some((i) => i.id === 's2'));
await waitFor(async () => (await read('rw:42:syncCursors'))?.Bookmarks === '');
console.log('ok  sync stops after page 1 and resumes at cursor C1');

// 5. Unbookmark removes only after an explicit Done; a malformed 200 keeps the row.
await post(page, {
  source: 'rewindxm-main',
  type: 'graphql',
  op: 'Bookmarks',
  data: bookmarksData([tweet('c1', 'carol', 'remove me'), tweet('c2', 'dave', 'keep me')], null),
});
await waitFor(async () => (await bookmarks()).some((i) => i.id === 'c1'));

await page.locator('#x-rewind [data-single="c1"]').click();
await page.locator('#x-rewind [data-single="c1"]').click();
await waitFor(async () => !(await bookmarks()).some((i) => i.id === 'c1'));
assert.ok((await bookmarks()).some((i) => i.id === 'b1'));

await page.waitForTimeout(1800);
await page.locator('#x-rewind [data-single="c2"]').click();
await page.locator('#x-rewind [data-single="c2"]').click();
await page.waitForTimeout(1800);
assert.ok((await bookmarks()).some((i) => i.id === 'c2'));
console.log('ok  unbookmark requires a confirmed server result');

await page.screenshot({ path: `${shots}/features.png` });
assert.deepEqual(errors, []);
await ctx.close();
console.log('all passed');
