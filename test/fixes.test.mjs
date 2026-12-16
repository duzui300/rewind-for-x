import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

let repo = null;
try {
  repo = require('../src/repo.js');
} catch {}

const shared = require('../src/shared.js');
const graphql = require('../src/graphql.js');
const storeMod = require('../src/store.js');
const actions = require('../src/actions.js');

test('repo scopes account keys and applies ordered operations', () => {
  assert.ok(repo, 'repo module missing');
  assert.equal(repo.normAccount('42'), '42');
  assert.equal(repo.normAccount(''), 'anon');
  assert.equal(repo.accountKey('42', 'bookmarks'), 'rw:42:bookmarks');
  assert.equal(repo.cursorKey('42'), 'rw:42:syncCursors');

  let list = repo.applyOps([], 'bookmarks', [
    { op: 'upsert', item: { id: '1', text: 'a' } },
    { op: 'upsert', item: { id: '2', text: 'b' } },
    { op: 'remove', id: '1' },
  ]);
  assert.deepEqual(list.map((x) => x.id), ['2']);
  list = repo.applyOps(list, 'bookmarks', [{ op: 'clear' }]);
  assert.deepEqual(list, []);

  const history = repo.applyOps(
    [],
    'items',
    Array.from({ length: 5 }, (_, i) => ({ op: 'upsert', item: { id: `h${i}`, seenAt: i } }))
  );
  assert.deepEqual(history.map((x) => x.id), ['h4', 'h3', 'h2', 'h1', 'h0']);
  assert.equal(history.length, 5);
  assert.equal(repo.trimHistory(history, 3).length, 3);
});

test('store emits changes and preserves stored Home sightings on reload', () => {
  const events = [];
  const s = storeMod.createStore({ onChange: (e) => events.push(e) });
  const now = 1_800_000_000_000;

  s.upsertFollowing(
    { userId: '1', handle: 'ghost', name: 'Ghost', lastSeenInHomeAt: now - 1000, homeSightings: 42 },
    now
  );
  const fresh = storeMod.createStore();
  fresh.mergeFollowing([...s.following.values()]);
  assert.equal(fresh.following.get('ghost').lastSeenInHomeAt, now - 1000);
  assert.equal(fresh.following.get('ghost').homeSightings, 42);

  s.upsertFollowing({ handle: 'a', name: 'A' }, now - 5000);
  s.upsertHistory({ id: 't1', handle: 'a', text: 'x' }, now - 1000);
  events.length = 0;
  s.upsertHistory({ id: 't1', handle: 'a', text: 'x' }, now);
  assert.ok(
    events.some((e) => e.collection === 'following' && e.op === 'upsert'),
    'a repeat Home sighting must emit a Following update'
  );
  assert.equal(s.following.get('a').homeSightings, 1, 'one appearance must count once');
});

test('store reports bookmark, following, meta, removal, and clear changes', () => {
  const events = [];
  const s = storeMod.createStore({ onChange: (e) => events.push(e) });
  const now = 1_800_000_000_000;

  s.upsertBookmark({ id: 'b1', handle: 'a', text: 'one' }, now);
  s.setBookmarkMeta('b1', { tags: 'AI', note: 'keep' });
  s.removeBookmark('b1');
  s.upsertFollowing({ handle: 'a', name: 'A' }, now);
  s.setFollowingMeta('a', { tags: 'friend' });
  s.removeFollowing('a');
  s.clearCollection('bookmarks');

  assert.ok(events.some((e) => e.collection === 'bookmarks' && e.op === 'upsert'));
  assert.ok(events.some((e) => e.collection === 'bookmarks' && e.op === 'remove' && e.id === 'b1'));
  assert.ok(events.some((e) => e.collection === 'following' && e.op === 'upsert'));
  assert.ok(events.some((e) => e.collection === 'following' && e.op === 'remove' && e.id === 'a'));
  assert.ok(events.some((e) => e.collection === 'bookmarks' && e.op === 'clear'));
});

test('DeleteBookmark requires an explicit Done result', () => {
  for (const json of [null, {}, { data: {} }, { data: { tweet_bookmark_delete: false } }]) {
    const r = actions.evaluateGraphqlResponse(200, json, 'DeleteBookmark');
    assert.equal(r.ok, false, `must reject ${JSON.stringify(json)}`);
  }
  const ok = actions.evaluateGraphqlResponse(200, { data: { tweet_bookmark_delete: 'Done' } }, 'DeleteBookmark');
  assert.equal(ok.ok, true);
});

test('GraphQL rate limit and auth codes are read from extensions too', () => {
  const rl = actions.evaluateGraphqlResponse(
    200,
    { errors: [{ extensions: { code: 88 }, message: 'rate limit' }] },
    'DeleteBookmark'
  );
  assert.equal(rl.status, 429);
  const auth = actions.evaluateGraphqlResponse(
    200,
    { errors: [{ extensions: { code: 326 }, message: 'locked' }] },
    'DeleteBookmark'
  );
  assert.equal(auth.status, 401);
});

test('unfollow accepts only a matching confirmed user', () => {
  assert.equal(typeof actions.evaluateUnfollowResponse, 'function');
  assert.equal(actions.evaluateUnfollowResponse(200, null, { userId: '1' }).ok, false);
  assert.equal(actions.evaluateUnfollowResponse(200, {}, { userId: '1' }).ok, false);
  assert.equal(actions.evaluateUnfollowResponse(200, { id_str: '1', screen_name: 'a' }, { userId: '1' }).ok, true);
  assert.equal(actions.evaluateUnfollowResponse(200, { id_str: '2', screen_name: 'b' }, { userId: '1' }).ok, false);
  assert.equal(
    actions.evaluateUnfollowResponse(200, { id_str: '', screen_name: 'a' }, { handle: 'a' }).ok,
    true
  );
});

test('Following parser returns the list owner and walks module items', () => {
  const payload = {
    data: {
      user: {
        result: {
          rest_id: '42',
          core: { screen_name: 'me' },
          timeline: { timeline: { instructions: [] } },
        },
      },
    },
  };
  const parsed = graphql.parseFollowingResponse(payload);
  assert.deepEqual(parsed.owner, { userId: '42', handle: 'me' });

  const modulePayload = {
    data: {
      bookmark_timeline_v2: {
        timeline: {
          instructions: [
            {
              moduleItems: [
                {
                  item: {
                    content: {
                      itemContent: {
                        tweet_results: {
                          result: {
                            rest_id: '77',
                            core: { user_results: { result: { core: { screen_name: 'ann' } } } },
                            legacy: { full_text: 'module post', created_at: 'Wed Nov 09 10:00:00 +0000 2026' },
                          },
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  };
  assert.equal(graphql.parseBookmarksResponse(modulePayload).items.length, 1);
});

test('shared.followingHandle rejects reserved and non-following routes', () => {
  assert.equal(shared.followingHandle('/alice/following'), 'alice');
  assert.equal(shared.followingHandle('/alice/following/'), 'alice');
  assert.equal(shared.followingHandle('/i/following'), '');
  assert.equal(shared.followingHandle('/settings/following'), '');
  assert.equal(shared.followingHandle('/alice/status/1'), '');
});

test('following AI clearing round-trips through store events and repo ops', () => {
  const events = [];
  const s = storeMod.createStore({ onChange: (e) => events.push(e) });
  s.upsertFollowing({ handle: 'Bob', name: 'Bob', bio: 'bio', tags: ['friend'] }, 1);
  assert.equal(s.setFollowingAI('bob', { tags: ['AI'], summary: '', at: 5 }), true);
  events.length = 0;
  assert.equal(s.clearFollowingAI('bob'), true);
  assert.equal(s.following.get('bob').ai, undefined);
  assert.deepEqual(events[0], { collection: 'following', op: 'clearAI', id: 'bob' });

  let list = [
    { handle: 'bob', ai: { tags: ['AI'], summary: '', at: 5 }, tags: ['friend'] },
    { handle: 'alice', ai: { tags: ['Music'], summary: 'x', at: 2 } },
  ];
  list = repo.applyOps(list, 'following', events);
  assert.equal(list[0].ai, undefined);
  assert.deepEqual(list[0].tags, ['friend']);
  assert.deepEqual(list[1].ai, { tags: ['Music'], summary: 'x', at: 2 });
});
