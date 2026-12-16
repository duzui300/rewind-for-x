import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const shared = require('../src/shared.js');
const graphql = require('../src/graphql.js');
const storeMod = require('../src/store.js');
const actionsMod = require('../src/actions.js');
const bgMod = require('../background.js');

test('manifest.json and locale files are valid JSON with required permissions and scripts', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.permissions.includes('storage'));
  assert.ok(manifest.permissions.includes('unlimitedStorage'));
  assert.ok(manifest.permissions.includes('offscreen'));

  const mainScript = manifest.content_scripts.find((c) => c.world === 'MAIN');
  assert.ok(mainScript, 'MAIN world content script must be registered');
  assert.deepEqual(mainScript.js, ['intercept.js']);
  assert.equal(mainScript.run_at, 'document_start');

  const isolated = manifest.content_scripts.find((c) => !c.world);
  assert.ok(isolated, 'isolated content scripts must be registered');
  for (const rel of [...mainScript.js, ...isolated.js]) {
    assert.ok(fs.existsSync(path.join(rootDir, rel)), `missing content script ${rel}`);
  }

  for (const loc of ['en', 'zh_CN']) {
    const msgs = JSON.parse(
      fs.readFileSync(path.join(rootDir, '_locales', loc, 'messages.json'), 'utf8')
    );
    assert.ok(msgs.tabBookmarks?.message);
    assert.ok(msgs.tabFollowing?.message);
    assert.ok(msgs.queueRateLimited?.message);
  }
});

test('shared.routeKind distinguishes home, bookmarks, following, and reserved paths', () => {
  assert.equal(shared.routeKind('/home'), 'home');
  assert.equal(shared.routeKind('/i/bookmarks'), 'bookmarks');
  assert.equal(shared.routeKind('/i/bookmarks/12345'), 'bookmarks');
  assert.equal(shared.routeKind('/yetone/following'), 'following');
  assert.equal(shared.routeKind('/i/following'), 'other');
  assert.equal(shared.routeKind('/settings/following'), 'other');
  assert.equal(shared.routeKind('/alice/status/123'), 'other');
});

test('shared.parseTags deduplicates and trims English and CJK comma-separated tags', () => {
  assert.deepEqual(shared.parseTags(' #AI, 教程，AI ; reading \n #教程 '), ['AI', '教程', 'reading']);
  assert.deepEqual(shared.parseTags(['#dev', 'dev', '']), ['dev']);
});

test('graphql.parseBookmarksResponse parses note_tweet, quoted tweet, media, and bottom cursor', () => {
  const payload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              entries: [
                {
                  content: {
                    itemContent: {
                      tweet_results: {
                        result: {
                          __typename: 'TweetWithVisibilityResults',
                          tweet: {
                            rest_id: '9001',
                            core: {
                              user_results: {
                                result: {
                                  rest_id: '42',
                                  core: { screen_name: 'alice_dev', name: 'Alice' },
                                  avatar: { image_url: 'https://pbs.twimg.com/a.jpg' },
                                },
                              },
                            },
                            note_tweet: {
                              note_tweet_results: { result: { text: 'Full long-form post text' } },
                            },
                            legacy: {
                              full_text: 'Truncated...',
                              created_at: 'Wed Nov 09 10:00:00 +0000 2026',
                              extended_entities: {
                                media: [
                                  { type: 'photo', media_url_https: 'https://pbs.twimg.com/media/p1.jpg' },
                                  { type: 'video', media_url_https: 'https://pbs.twimg.com/ext_tw_video_thumb/v1.jpg' },
                                ],
                              },
                            },
                            quoted_status_result: {
                              result: {
                                rest_id: '8999',
                                core: { user_results: { result: { legacy: { screen_name: 'bob', name: 'Bob' } } } },
                                legacy: { full_text: 'Original quoted take' },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
                {
                  content: { cursorType: 'Bottom', value: 'CURSOR_NEXT_1' },
                },
              ],
            },
          ],
        },
      },
    },
  };

  const { items, cursor } = graphql.parseBookmarksResponse(payload);
  assert.equal(cursor, 'CURSOR_NEXT_1');
  assert.equal(items.length, 1);
  assert.equal(items[0].id, '9001');
  assert.equal(items[0].handle, 'alice_dev');
  assert.equal(items[0].text, 'Full long-form post text');
  assert.equal(items[0].quote.text, 'Original quoted take');
  assert.equal(items[0].media.length, 2);
  assert.ok(shared.isImage(items[0].media[0]));
  assert.ok(shared.isVideo(items[0].media[1]));
});

test('graphql.parseFollowingResponse extracts users, mutual status, and cursor safely', () => {
  const payload = {
    data: {
      user: {
        result: {
          timeline: {
            timeline: {
              instructions: [
                {
                  entries: [
                    {
                      content: {
                        itemContent: {
                          user_results: {
                            result: {
                              rest_id: '777',
                              core: { screen_name: 'karpathy', name: 'Andrej' },
                              relationship_perspectives: { followed_by: true },
                              legacy: {
                                description: 'AI educator',
                                followers_count: 1000000,
                                friends_count: 200,
                                statuses_count: 5000,
                              },
                            },
                          },
                        },
                      },
                    },
                    {
                      content: { cursorType: 'Bottom', value: 'FOLLOW_CURSOR_2' },
                    },
                  ],
                },
              ],
            },
          },
        },
      },
    },
  };

  const { users, cursor } = graphql.parseFollowingResponse(payload);
  assert.equal(cursor, 'FOLLOW_CURSOR_2');
  assert.equal(users.length, 1);
  assert.equal(users[0].userId, '777');
  assert.equal(users[0].handle, 'karpathy');
  assert.equal(users[0].followsYou, true);
  assert.equal(users[0].bio, 'AI educator');

  assert.deepEqual(graphql.parseFollowingResponse(null), { users: [], cursor: null, owner: null });
});

test('store isolates bookmarks and following from 3000-item history FIFO eviction and preserves tags/notes on re-sync', () => {
  const s = storeMod.createStore();
  s.upsertBookmark({ id: 'b1', handle: 'alice', name: 'Alice', text: 'short', media: ['https://img/1.jpg'] }, 1000);
  s.setBookmarkMeta('b1', { tags: 'AI, 教程', note: 'must read' });

  // Re-syncing same bookmark with longer text must keep user tags & note.
  s.upsertBookmark({ id: 'b1', handle: 'alice', name: 'Alice', text: 'much longer full text', media: ['https://img/1.jpg'] }, 2000);
  const b1 = s.bookmarks.get('b1');
  assert.equal(b1.text, 'much longer full text');
  assert.deepEqual(b1.tags, ['AI', '教程']);
  assert.equal(b1.note, 'must read');
  assert.equal(b1.bookmarkedAt, 1000);

  // Adding 3050 history items trims history to 3000 without touching bookmarks.
  for (let i = 0; i < 3050; i++) {
    s.upsertHistory({ id: `h${i}`, handle: 'bob', name: 'Bob', text: `post ${i}`, media: [] }, 1000 + i);
  }
  assert.equal(s.sortedHistory().length, 3000);
  assert.equal(s.bookmarks.size, 1);
});

test('store cross-links Home sightings to Following and filters mutual / inactive / tags / OCR', () => {
  const s = storeMod.createStore();
  const now = 1_800_000_000_000;
  s.upsertFollowing({ userId: '1', handle: 'ActiveUser', name: 'Active', bio: 'ships code', followsYou: true }, now);
  s.upsertFollowing({ userId: '2', handle: 'GhostUser', name: 'Ghost', bio: 'silent', followsYou: false }, now);
  s.setFollowingMeta('GhostUser', { tags: 'cleanup', note: 'check later' });

  // ActiveUser appears on Home timeline recently.
  s.upsertHistory({ id: 't1', handle: 'activeuser', name: 'Active', text: 'hello', media: [] }, now - 1000);
  assert.equal(s.following.get('activeuser').lastSeenInHomeAt, now - 1000);

  assert.deepEqual(
    s.filterFollowing({ filter: 'mutual', now }).map((u) => u.handle),
    ['ActiveUser']
  );
  assert.deepEqual(
    s.filterFollowing({ filter: 'not_mutual', now }).map((u) => u.handle),
    ['GhostUser']
  );
  assert.deepEqual(
    s.filterFollowing({ filter: 'inactive', now }).map((u) => u.handle),
    ['GhostUser']
  );
  assert.deepEqual(
    s.filterFollowing({ tag: 'cleanup', now }).map((u) => u.handle),
    ['GhostUser']
  );

  // Bookmark OCR search matches image text when ocrOn=true.
  s.upsertBookmark({ id: 'b2', handle: 'carol', name: 'Carol', text: 'diagram', media: ['https://img/arch.png'] }, now);
  const ocr = { 'https://img/arch.png': 'Transformer 注意力机制' };
  assert.equal(s.filterBookmarks({ query: '注意力', ocr, ocrOn: false }).length, 0);
  assert.equal(s.filterBookmarks({ query: '注意力', ocr, ocrOn: true }).length, 1);
});

test('export formatters produce valid JSON and Markdown for bookmarks and following', () => {
  const bJson = JSON.parse(
    shared.exportBookmarksJSON([{ id: '1', url: 'https://x.com/a/status/1', handle: 'a', name: 'A', text: 'hi', tags: ['AI'], note: 'n' }])
  );
  assert.equal(bJson.type, 'bookmarks');
  assert.equal(bJson.count, 1);

  const bMd = shared.exportBookmarksMarkdown([
    { id: '1', url: 'https://x.com/a/status/1', handle: 'a', name: 'A', text: 'hi', tags: ['AI'], note: 'n' },
  ]);
  assert.ok(bMd.includes('# X Bookmarks (1)'));
  assert.ok(bMd.includes('#AI'));

  const fMd = shared.exportFollowingMarkdown([
    { handle: 'alice', name: 'Alice', followsYou: true, tags: ['ml'], note: 'good', bio: 'a | b' },
  ]);
  assert.ok(fMd.includes('| Alice | [@alice](https://x.com/alice) | Yes | #ml | good | a \\| b |'));
});

test('ActionQueue enforces sequential pacing, halts immediately on HTTP 429, and supports cancel', async () => {
  const delays = [];
  const executed = [];
  const succeeded = [];

  const q429 = actionsMod.createActionQueue({
    delayRange: [1500, 1500],
    sleep: async (ms) => delays.push(ms),
    execute: async (task) => {
      executed.push(task.id);
      if (task.id === '2') return { ok: false, status: 429, error: 'Too Many Requests' };
      return { ok: true, status: 200 };
    },
    onItemSuccess: (task) => succeeded.push(task.id),
  });

  const res429 = await q429.run([
    { id: '1', kind: 'unfollow', payload: { userId: '1' } },
    { id: '2', kind: 'unfollow', payload: { userId: '2' } },
    { id: '3', kind: 'unfollow', payload: { userId: '3' } },
  ]);
  assert.equal(res429.ok, false);
  assert.equal(res429.state.status, 'rate_limited');
  assert.deepEqual(executed, ['1', '2'], 'must not attempt task 3 after HTTP 429');
  assert.deepEqual(succeeded, ['1'], 'only confirmed HTTP 200 items mutate local state');
  assert.deepEqual(delays, [1500]);

  // Cancellation stops before remaining items run.
  const ranCancel = [];
  let qRef;
  qRef = actionsMod.createActionQueue({
    delayRange: [10, 10],
    sleep: async () => {
      qRef.cancel();
    },
    execute: async (task) => {
      ranCancel.push(task.id);
      return { ok: true, status: 200 };
    },
  });
  const resCancel = await qRef.run([
    { id: 'a', kind: 'unbookmark', payload: { tweetId: 'a' } },
    { id: 'b', kind: 'unbookmark', payload: { tweetId: 'b' } },
  ]);
  assert.equal(resCancel.state.status, 'cancelled');
  assert.deepEqual(ranCancel, ['a']);
});

test('background.computeOcrPlan retains bookmark images even after history evicts them', () => {
  const { keep, todo, pruned } = bgMod.computeOcrPlan(
    [{ id: 'h1', media: ['https://img/hist.jpg'] }],
    [{ id: 'b1', media: ['https://img/bm.jpg'] }],
    { 'https://img/bm.jpg': 'cached text', 'https://img/stale.jpg': 'old' }
  );
  assert.ok(keep.has('https://img/bm.jpg'));
  assert.ok(keep.has('https://img/hist.jpg'));
  assert.deepEqual(todo, ['https://img/hist.jpg']);
  assert.deepEqual(pruned, ['https://img/stale.jpg']);
});

test('regression: replaceBookmarksSnapshot and replaceFollowingSnapshot prevent cross-tab deletion/tag/note resurrection', () => {
  const s = storeMod.createStore();
  s.upsertBookmark({ id: 'b1', handle: 'a', name: 'A', text: '1', tags: ['AI', 'old'], note: 'v1' }, 1000);
  s.upsertBookmark({ id: 'b2', handle: 'b', name: 'B', text: '2' }, 1000);

  // Another tab deletes b2, removes tag 'old' from b1, and clears b1's note.
  s.replaceBookmarksSnapshot([{ id: 'b1', handle: 'a', name: 'A', text: '1', tags: ['AI'], note: '', bookmarkedAt: 1000 }]);
  assert.equal(s.bookmarks.has('b2'), false, 'deleted bookmark must not resurrect');
  assert.deepEqual(s.bookmarks.get('b1').tags, ['AI'], 'removed tag must not resurrect');
  assert.equal(s.bookmarks.get('b1').note, '', 'cleared note must stay cleared');

  s.upsertFollowing({ userId: '1', handle: 'alice', name: 'Alice', tags: ['old'], note: 'v1' }, 1000);
  s.upsertFollowing({ userId: '2', handle: 'bob', name: 'Bob' }, 1000);
  s.replaceFollowingSnapshot([{ userId: '1', handle: 'alice', name: 'Alice', tags: ['new'], note: 'v2', syncedAt: 1000 }]);
  assert.equal(s.following.has('bob'), false, 'unfollowed user must not resurrect');
  assert.deepEqual(s.following.get('alice').tags, ['new']);
  assert.equal(s.following.get('alice').note, 'v2');
});

test('regression: evaluateGraphqlResponse catches HTTP 200 GraphQL rate limits and auth errors', () => {
  const rl = actionsMod.evaluateGraphqlResponse(200, { errors: [{ code: 88, message: 'Rate limit exceeded' }], data: {} }, 'DeleteBookmark');
  assert.equal(rl.ok, false);
  assert.equal(rl.status, 429);

  const auth = actionsMod.evaluateGraphqlResponse(200, { errors: [{ code: 32, message: 'Could not authenticate you' }] }, 'DeleteBookmark');
  assert.equal(auth.ok, false);
  assert.equal(auth.status, 401);

  const ok = actionsMod.evaluateGraphqlResponse(200, { data: { tweet_bookmark_delete: 'Done' } }, 'DeleteBookmark');
  assert.equal(ok.ok, true);
  assert.equal(ok.status, 200);
});

test('regression: exportFollowingMarkdown escapes backslashes before pipes', () => {
  const md = shared.exportFollowingMarkdown([
    { handle: 'alice', name: 'Alice', followsYou: true, tags: [], note: '', bio: 'path\\|pipe' },
  ]);
  assert.ok(md.includes('path\\\\\\|pipe'));
});

test('regression: intercept.js is strictly passive read-only (no MAIN-world command execution) and manifest declares minimum_chrome_version', () => {
  const interceptSrc = fs.readFileSync(path.join(rootDir, 'intercept.js'), 'utf8');
  assert.ok(!interceptSrc.includes('runCommand('), 'MAIN world must not execute privileged commands from postMessage');
  assert.ok(interceptSrc.includes('selfUserId'), 'Following interception must filter by authenticated selfUserId');
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, 'manifest.json'), 'utf8'));
  assert.ok(Number(manifest.minimum_chrome_version) >= 116);
});
