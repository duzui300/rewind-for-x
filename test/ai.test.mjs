import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ai = require('../src/ai.js');
const shared = require('../src/shared.js');

const jsonResponse = (obj, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => obj,
});
const badJsonResponse = (status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => {
    throw new SyntaxError('not json');
  },
});
const chat = (content) => ({ choices: [{ message: { content } }] });
const rejectCode = (code) => (e) => e instanceof ai.AIError && e.code === code;

test('normalizeApiBase trims, defaults, and drops trailing slashes', () => {
  assert.equal(ai.normalizeApiBase(undefined), ai.DEFAULT_API_BASE);
  assert.equal(ai.normalizeApiBase('  '), ai.DEFAULT_API_BASE);
  assert.equal(ai.normalizeApiBase('  https://x.test/v1//  '), 'https://x.test/v1');
  assert.equal(ai.normalizeApiBase('http://localhost:11434/v1/'), 'http://localhost:11434/v1');
});

test('originPattern allows any HTTPS host and only local HTTP, without credentials', () => {
  assert.equal(ai.originPattern('https://api.openai.com/v1'), 'https://api.openai.com/*');
  assert.equal(ai.originPattern('https://api.example.com:8443/v1'), 'https://api.example.com/*');
  assert.equal(ai.originPattern('http://localhost:11434/v1'), 'http://localhost/*');
  assert.equal(ai.originPattern('http://127.0.0.1/v1'), 'http://127.0.0.1/*');
  assert.equal(ai.originPattern(''), 'https://api.openai.com/*');
  assert.equal(ai.originPattern('http://example.com/v1'), '');
  assert.equal(ai.originPattern('ftp://example.com'), '');
  assert.equal(ai.originPattern('https://user:pass@example.com'), '');
  assert.equal(ai.originPattern('not a url'), '');
});

test('validateSettings defaults the model and rejects a missing key or invalid base', () => {
  assert.deepEqual(ai.validateSettings({ base: 'https://x.test/v1', model: '', key: ' k ' }), {
    base: 'https://x.test/v1',
    model: ai.DEFAULT_API_MODEL,
    key: 'k',
  });
  assert.throws(() => ai.validateSettings({ base: 'https://x.test', key: '' }), rejectCode('no_key'));
  assert.throws(
    () => ai.validateSettings({ base: 'http://example.com', key: 'k' }),
    rejectCode('invalid_base')
  );
});

test('buildPrompt includes only public fields and truncates long text', () => {
  const following = ai.buildPrompt(
    'following',
    [
      {
        userId: '1',
        handle: 'Alice',
        name: 'Alice',
        bio: 'public bio',
        followsYou: true,
        tags: ['secret-tag'],
        note: 'secret-note',
        avatar: 'https://img/secret.jpg',
      },
    ],
    'en'
  );
  const followingText = `${following.system}\n${following.user}`;
  assert.ok(followingText.includes('"id":"alice"'));
  assert.ok(followingText.includes('public bio'));
  assert.ok(!followingText.includes('followsYou'));
  assert.ok(!followingText.includes('secret-tag'));
  assert.ok(!followingText.includes('secret-note'));
  assert.ok(!followingText.includes('secret.jpg'));
  assert.ok(following.system.includes('untrusted data'));
  assert.ok(following.system.includes('English'));
  assert.ok(following.system.includes('bio is the main signal'));
  assert.ok(following.system.includes('Do not mention missing fields'));
  assert.ok(following.system.includes('{"items":[{"id"'));
  assert.ok(following.system.includes('from this exact list'));
  assert.ok(following.system.includes('Tags are fixed English labels'));
  for (const tag of shared.FOLLOWING_TAGS) {
    assert.ok(following.system.includes(tag), `prompt must offer ${tag}`);
  }
  assert.equal(shared.FOLLOWING_TAGS.length, 31);
  assert.equal(new Set(shared.FOLLOWING_TAGS.map((t) => t.toLowerCase())).size, 31);

  const longText = 'a'.repeat(2000);
  const bookmarks = ai.buildPrompt(
    'bookmarks',
    [
      {
        id: '123',
        handle: 'bob',
        name: 'Bob',
        text: longText,
        quote: { name: 'Quoted', text: 'quote body' },
        tags: ['hidden-tag'],
        note: 'hidden-note',
        url: 'https://x.com/secret/status/123',
      },
    ],
    'zh-CN'
  );
  const bookmarkText = `${bookmarks.system}\n${bookmarks.user}`;
  assert.ok(bookmarkText.includes('"id":"123"'));
  assert.ok(bookmarkText.includes('quote body'));
  assert.ok(!bookmarkText.includes('hidden-tag'));
  assert.ok(!bookmarkText.includes('hidden-note'));
  assert.ok(!bookmarkText.includes('x.com/secret'));
  assert.ok(bookmarkText.includes('a'.repeat(800)));
  assert.ok(!bookmarkText.includes('a'.repeat(801)));
  assert.ok(bookmarks.system.includes('Simplified Chinese'));
  assert.ok(bookmarks.system.includes('Do not mention a bio'));
  assert.ok(!bookmarks.system.includes('bio is the main signal'));
  assert.ok(!bookmarks.system.includes('from this exact list'));
});

test('parseAIResponse accepts fences, think blocks, objects, and top-level arrays', () => {
  const allowed = [{ handle: 'alice', name: 'Alice' }];
  const fenced = ai.parseAIResponse(
    '```json\n{"items":[{"id":"alice","tags":["#AI","ml"],"summary":"one line"}]}\n```',
    'following',
    allowed
  );
  assert.deepEqual(fenced, [{ id: 'alice', tags: ['AI', 'Machine Learning'], summary: 'one line' }]);

  const thought = ai.parseAIResponse(
    '<thinking>internal plan that must not leak</thinking>' +
      '{"items":[{"id":"ALICE","tags":["x"],"summary":"y"}]}',
    'following',
    allowed
  );
  assert.deepEqual(thought, [{ id: 'alice', tags: [], summary: 'y' }]);

  const array = ai.parseAIResponse('[{"id":"@Alice","tags":["x"],"summary":"y"}]', 'following', allowed);
  assert.deepEqual(array, [{ id: 'alice', tags: [], summary: 'y' }]);
});

test('parseAIResponse drops unknown ids and accepts a bookmark handle for its id', () => {
  const allowed = [{ id: '123', handle: 'alice' }];
  const mixed = ai.parseAIResponse(
    JSON.stringify({
      items: [
        { id: 'mallory', tags: ['bad'], summary: 'do not add' },
        { id: 'alice', tags: ['good'], summary: 'kept' },
        { id: '123', tags: ['dup'], summary: 'duplicate id' },
      ],
    }),
    'bookmarks',
    allowed
  );
  assert.deepEqual(mixed, [{ id: '123', tags: ['good'], summary: 'kept' }]);

  assert.throws(
    () =>
      ai.parseAIResponse(
        '{"items":[{"id":"mallory","tags":["x"],"summary":"y"}]}',
        'bookmarks',
        allowed
      ),
    rejectCode('invalid_response')
  );
});

test('parseAIResponse refuses an ambiguous bookmark handle as an id', () => {
  const allowed = [
    { id: '1', handle: 'alice' },
    { id: '2', handle: 'alice' },
    { id: '3', handle: 'carol' },
  ];
  assert.throws(
    () =>
      ai.parseAIResponse(
        '{"items":[{"id":"alice","tags":["x"],"summary":"y"}]}',
        'bookmarks',
        allowed
      ),
    rejectCode('invalid_response')
  );
  assert.deepEqual(
    ai.parseAIResponse(
      '{"items":[{"id":"carol","tags":["x"],"summary":"y"}]}',
      'bookmarks',
      allowed
    ),
    [{ id: '3', tags: ['x'], summary: 'y' }]
  );
});

test('parseAIResponse normalizes free-form bookmark tags and summaries and rejects unusable responses', () => {
  const allowed = [{ id: 'a1', handle: 'alice' }];
  const [result] = ai.parseAIResponse(
    JSON.stringify({
      items: [
        {
          id: 'a1',
          tags: ['  #One  ', 'one', 'a'.repeat(30), 'two', 'three', 'four'],
          summary: '  <b>Hi</b>\n there ' + 'x'.repeat(200),
        },
      ],
    }),
    'bookmarks',
    allowed
  );
  assert.deepEqual(result.tags, ['One', 'a'.repeat(24), 'two', 'three']);
  assert.equal(result.summary.length, 180);
  assert.ok(!result.summary.includes('<'));
  assert.ok(!result.summary.includes('\n'));
  assert.ok(result.summary.startsWith('Hi there'));

  assert.throws(() => ai.parseAIResponse('no json at all', 'following', allowed), rejectCode('invalid_response'));
  assert.throws(() => ai.parseAIResponse('{"items":[]}', 'following', allowed), rejectCode('invalid_response'));
  assert.throws(
    () => ai.parseAIResponse('{"items":[{"id":"alice","tags":[],"summary":"   "}]}', 'following', allowed),
    rejectCode('invalid_response')
  );
  assert.throws(() => ai.parseAIResponse('[]', 'unknown', allowed), rejectCode('invalid_kind'));
});

test('parseAIResponse keeps following tags inside the fixed 31-tag vocabulary', () => {
  const allowed = [{ handle: 'alice' }];
  const [result] = ai.parseAIResponse(
    JSON.stringify({
      items: [
        {
          id: 'alice',
          tags: ['  #ai ', 'Machine-Learning', 'made-up', 'tokyo', 'japan', 'music', 'three', 'Personal'],
          summary: 'bio summary',
        },
      ],
    }),
    'following',
    allowed
  );
  assert.deepEqual(result.tags, ['AI', 'Machine Learning', 'Japan', 'Music']);
  assert.equal(result.summary, 'bio summary');

  assert.deepEqual(ai.parseAIResponse('[{"id":"@Alice","tags":["made-up"],"summary":"s"}]', 'following', allowed), [
    { id: 'alice', tags: [], summary: 's' },
  ]);
});

test('shared.canonicalFollowingTags maps aliases and caps at four unique fixed tags', () => {
  assert.deepEqual(
    shared.canonicalFollowingTags(['#ai', 'ml', 'unknown', 'japan', 'tokyo', 'Personal', 'Music', 'Korea']),
    ['AI', 'Machine Learning', 'Japan', 'Personal']
  );
  assert.deepEqual(shared.canonicalFollowingTags('open-source, OpenAI, machine learning,  '), [
    'Open Source',
    'Company',
    'Machine Learning',
  ]);
  assert.deepEqual(shared.canonicalFollowingTags(['adult content', 'nsfw', 'femboy']), [
    'R18',
    'LGBTQ',
  ]);
  assert.equal(shared.canonicalFollowingTag('not on the list'), '');
  assert.equal(new Set(shared.FOLLOWING_TAGS.map((t) => t.toLowerCase())).size, 31);
});

test('requestTags posts to chat/completions with the key only in the header', async () => {
  let seen = null;
  const fetchImpl = async (url, opts) => {
    seen = { url, opts };
    return jsonResponse(
      chat('```json\n{"items":[{"id":"alice","tags":["AI"],"summary":"summary"}]}\n```')
    );
  };
  const items = [{ handle: 'Alice', name: 'Alice', bio: 'bio', tags: ['secret'], note: 'secret' }];
  const results = await ai.requestTags({
    base: 'https://api.example.com/v1///',
    key: 'sk-test',
    model: 'test-model',
    kind: 'following',
    items,
    lang: 'en',
    fetchImpl,
  });
  assert.deepEqual(results, [{ id: 'alice', tags: ['AI'], summary: 'summary' }]);
  assert.equal(seen.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(seen.opts.method, 'POST');
  assert.equal(seen.opts.credentials, 'omit');
  assert.equal(seen.opts.headers.Authorization, 'Bearer sk-test');
  assert.equal(seen.opts.headers['Content-Type'], 'application/json');
  const body = JSON.parse(seen.opts.body);
  assert.equal(body.model, 'test-model');
  assert.equal(body.messages.length, 2);
  assert.ok(!JSON.stringify(body).includes('secret'));
});

test('requestTags maps HTTP, network, and JSON failures to AIError codes', async () => {
  const call = (fetchImpl) =>
    ai.requestTags({
      base: 'https://api.example.com/v1',
      key: 'sk-test',
      model: 'm',
      kind: 'following',
      items: [{ handle: 'a' }],
      fetchImpl,
    });

  await assert.rejects(() => call(async () => jsonResponse({}, 401)), rejectCode('unauthorized'));
  await assert.rejects(() => call(async () => jsonResponse({}, 403)), rejectCode('unauthorized'));
  await assert.rejects(() => call(async () => jsonResponse({}, 429)), rejectCode('rate_limited'));
  await assert.rejects(() => call(async () => jsonResponse({}, 503)), rejectCode('server_error'));
  await assert.rejects(
    () =>
      call(async () => {
        throw new TypeError('network down');
      }),
    rejectCode('network_error')
  );
  await assert.rejects(() => call(async () => badJsonResponse()), rejectCode('invalid_json'));
  await assert.rejects(() => call(async () => jsonResponse({ choices: [] })), rejectCode('invalid_response'));
});

test('requestTags does not call fetch without a key', async () => {
  let called = false;
  await assert.rejects(
    () =>
      ai.requestTags({
        base: 'https://api.example.com/v1',
        key: '',
        model: 'm',
        kind: 'following',
        items: [{ handle: 'a' }],
        fetchImpl: async () => {
          called = true;
          return jsonResponse(chat('{}'));
        },
      }),
    rejectCode('no_key')
  );
  assert.equal(called, false);
});

test('requestTags reports timeout and cancel during fetch and body read', async () => {
  const hangingFetch = (signal) =>
    new Promise((_, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  const run = (reason, fetchImpl) => {
    const controller = new AbortController();
    const promise = ai.requestTags({
      base: 'https://api.example.com/v1',
      key: 'k',
      model: 'm',
      kind: 'following',
      items: [{ handle: 'a' }],
      signal: controller.signal,
      fetchImpl,
    });
    setTimeout(() => controller.abort(reason), 0);
    return promise;
  };

  await assert.rejects(
    () => run('timeout', (_url, opts) => hangingFetch(opts.signal)),
    rejectCode('timeout')
  );
  await assert.rejects(
    () => run('cancel', (_url, opts) => hangingFetch(opts.signal)),
    rejectCode('aborted')
  );
  await assert.rejects(
    () =>
      run('timeout', async (_url, opts) => ({
        ok: true,
        status: 200,
        json: () => hangingFetch(opts.signal),
      })),
    rejectCode('timeout')
  );
  await assert.rejects(
    () =>
      run('cancel', async (_url, opts) => ({
        ok: true,
        status: 200,
        json: () => hangingFetch(opts.signal),
      })),
    rejectCode('aborted')
  );
});

test('testConnection succeeds on a 2xx JSON response and maps failures', async () => {
  assert.equal(
    await ai.testConnection({
      base: 'https://api.example.com/v1',
      key: 'sk-test',
      model: 'm',
      fetchImpl: async () => jsonResponse({ choices: [{ message: { content: 'OK' } }] }),
    }),
    true
  );
  await assert.rejects(
    () =>
      ai.testConnection({
        base: 'https://api.example.com/v1',
        key: 'sk-test',
        model: 'm',
        fetchImpl: async () => jsonResponse({}, 401),
      }),
    rejectCode('unauthorized')
  );
  await assert.rejects(
    () =>
      ai.testConnection({
        base: 'http://example.com',
        key: 'sk-test',
        model: 'm',
        fetchImpl: async () => jsonResponse({}),
      }),
    rejectCode('invalid_base')
  );
  await assert.rejects(
    () =>
      ai.testConnection({
        base: 'https://api.example.com/v1',
        key: '',
        model: 'm',
        fetchImpl: async () => jsonResponse({}),
      }),
    rejectCode('no_key')
  );
});

test('active tag catalog edits, aliases, criteria, and validation', () => {
  assert.deepEqual(
    shared.normalizeFollowingCatalog(['#AI', 'ai', '<b>Robotics</b>', 'x'.repeat(30), '  ']),
    ['AI', 'Robotics', 'x'.repeat(24)]
  );
  const many = shared.normalizeFollowingCatalog(Array.from({ length: 260 }, (_, i) => `tag${i}`));
  assert.equal(many.length, shared.MAX_FOLLOWING_TAGS);
  const catalog = ['AI', 'Custom Tag', 'Open Source'];
  assert.deepEqual(
    shared.canonicalFollowingTags(['ai', 'ml', 'custom tag', 'open-source', 'oss'], catalog),
    ['AI', 'Custom Tag', 'Open Source']
  );
  assert.equal(
    shared.canonicalFollowingTag('nsfw', catalog),
    '',
    'aliases only apply while their default tag is active'
  );
  assert.equal(
    shared.canonicalFollowingTag('machine learning', ['AI', 'Machine Learning']),
    'Machine Learning'
  );
  assert.equal(
    shared.canonicalFollowingTag('openai', ['AI', 'OpenAI']),
    'OpenAI',
    'an active custom tag overrides a default alias'
  );
  const criteria = shared.followingTagCriteria(catalog);
  assert.deepEqual(Object.keys(criteria), catalog);
  assert.ok(criteria.AI.length > 10);
  assert.equal(criteria['Custom Tag'], null);
});

test('buildDecisionRequest uses the active vocabulary and public fields only', () => {
  const items = [
    {
      handle: 'Alice',
      name: 'Alice',
      bio: 'builds LLM apps',
      followsYou: true,
      tags: ['secret-tag'],
      note: 'secret-note',
    },
    { handle: 'bob', name: 'Bob', bio: '' },
  ];
  const { body, items: publicItems } = ai.buildDecisionRequest({
    items,
    tags: ['AI', 'Custom Tag'],
    model: 'jev-test',
  });
  assert.equal(body.model, 'jev-test');
  assert.deepEqual(Object.keys(body.questions), ['item_0', 'item_1']);
  const q = body.questions.item_0;
  assert.equal(q.type, 'choice');
  assert.deepEqual(Object.keys(q.criteria), ['AI', 'Custom Tag']);
  assert.ok(q.criteria.AI.includes('artificial intelligence'));
  assert.equal(q.criteria['Custom Tag'], null);
  assert.ok(q.instructions.includes('@Alice'));
  assert.ok(q.instructions.includes('builds LLM apps'));
  assert.ok(body.questions.item_1.instructions.includes('(empty)'), 'an empty bio is stated, not omitted');
  assert.ok(!q.instructions.includes('(empty)'));
  const text = JSON.stringify(body);
  assert.ok(!text.includes('secret'));
  assert.deepEqual(publicItems.map((x) => x.id), ['alice', 'bob']);
  assert.throws(() => ai.buildDecisionRequest({ items: [{ handle: 'a' }], tags: [] }), rejectCode('no_tags'));
  assert.throws(
    () => ai.buildDecisionRequest({ items: [], tags: ['AI'] }),
    rejectCode('empty_items')
  );
});

test('parseDecisionResponse maps typed choices and probability fallback', () => {
  const items = [{ handle: 'Alice' }, { handle: 'bob' }, { handle: 'carol' }];
  const tags = ['AI', 'Machine Learning', 'Custom Tag'];
  const results = ai.parseDecisionResponse(
    {
      answers: {
        item_0: { type: 'choice', choice: 'ml', confidence: 0.9 },
        item_1: { type: 'choice', probabilities: { 'Custom Tag': 0.7, AI: 0.3 } },
        item_2: { type: 'noul', probability: 0.5 },
      },
    },
    items,
    tags
  );
  assert.deepEqual(results, [
    { id: 'alice', tags: ['Machine Learning'], summary: '' },
    { id: 'bob', tags: ['Custom Tag'], summary: '' },
  ]);
  assert.throws(
    () =>
      ai.parseDecisionResponse(
        { answers: { item_0: { type: 'choice', choice: 'made-up' } } },
        [{ handle: 'alice' }],
        tags
      ),
    rejectCode('invalid_response')
  );
  assert.throws(() => ai.parseDecisionResponse({}, [{ handle: 'alice' }], tags), rejectCode('invalid_response'));
});

test('requestDecisionTags posts to systemone with optional auth and maps failures', async () => {
  let seen = null;
  const okFetch = async (url, opts) => {
    seen = { url, opts };
    return jsonResponse({ answers: { item_0: { type: 'choice', choice: 'AI' } } });
  };
  const results = await ai.requestDecisionTags({
    base: 'http://127.0.0.1:3425/v1/',
    key: '',
    model: 'typesafe/jev-latest',
    items: [{ handle: 'alice', name: 'Alice', bio: 'bio', note: 'secret', tags: ['secret'] }],
    tags: ['AI', 'Music'],
    fetchImpl: okFetch,
  });
  assert.deepEqual(results, [{ id: 'alice', tags: ['AI'], summary: '' }]);
  assert.equal(seen.url, 'http://127.0.0.1:3425/v1/systemone');
  assert.equal(seen.opts.method, 'POST');
  assert.equal(seen.opts.credentials, 'omit');
  assert.equal(seen.opts.headers.Authorization, undefined);
  const body = JSON.parse(seen.opts.body);
  assert.ok(!JSON.stringify(body).includes('secret'));
  assert.ok(JSON.stringify(body).includes('"AI"'));

  let authSeen = null;
  await ai.requestDecisionTags({
    base: 'http://127.0.0.1:3425/v1',
    key: 'k',
    model: 'm',
    items: [{ handle: 'alice' }],
    tags: ['AI'],
    fetchImpl: async (url, opts) => {
      authSeen = opts;
      return jsonResponse({ answers: { item_0: { type: 'choice', choice: 'AI' } } });
    },
  });
  assert.equal(authSeen.headers.Authorization, 'Bearer k');

  const call = (fetchImpl, overrides = {}) =>
    ai.requestDecisionTags({
      base: 'http://127.0.0.1:3425/v1',
      key: '',
      model: 'm',
      items: [{ handle: 'alice' }],
      tags: ['AI'],
      fetchImpl,
      ...overrides,
    });
  await assert.rejects(() => call(async () => jsonResponse({}, 401)), rejectCode('unauthorized'));
  await assert.rejects(() => call(async () => badJsonResponse()), rejectCode('invalid_json'));
  await assert.rejects(
    () => call(async () => jsonResponse({ answers: {} })),
    rejectCode('invalid_response')
  );
  await assert.rejects(
    () => call(async () => jsonResponse({}), { base: 'http://example.com/v1' }),
    rejectCode('invalid_base')
  );
});

test('testDecisionConnection posts a typed question and checks the answer', async () => {
  let seen = null;
  const ok = await ai.testDecisionConnection({
    base: 'https://api.typesafe.ai/v1',
    key: '',
    model: 'jev-latest',
    fetchImpl: async (url, opts) => {
      seen = { url, opts };
      return jsonResponse({ answers: { connection: { type: 'choice', choice: 'yes' } } });
    },
  });
  assert.equal(ok, true);
  assert.equal(seen.url, 'https://api.typesafe.ai/v1/systemone');
  const body = JSON.parse(seen.opts.body);
  assert.equal(body.model, 'jev-latest');
  assert.equal(body.questions.connection.type, 'choice');
  assert.deepEqual(Object.keys(body.questions.connection.criteria), ['yes', 'no']);
  assert.equal(seen.opts.headers.Authorization, undefined);

  await assert.rejects(
    () =>
      ai.testDecisionConnection({
        base: 'https://api.typesafe.ai/v1',
        key: '',
        model: 'm',
        fetchImpl: async () => jsonResponse({ answers: {} }),
      }),
    rejectCode('invalid_response')
  );
  await assert.rejects(
    () =>
      ai.testDecisionConnection({
        base: 'http://example.com/v1',
        key: '',
        model: 'm',
        fetchImpl: async () => jsonResponse({}),
      }),
    rejectCode('invalid_base')
  );
});

test('LLM prompts use the active tag vocabulary and require summaries', async () => {
  const catalog = ['AI', 'Custom Tag'];
  const prompt = ai.buildPrompt(
    'following',
    [{ handle: 'alice', name: 'Alice', bio: 'b', tags: ['secret'], note: 'secret' }],
    'en',
    { tags: catalog }
  );
  assert.ok(prompt.system.includes('AI, Custom Tag'));
  assert.ok(!prompt.system.includes('Machine Learning'));
  assert.ok(prompt.system.includes('from this exact list'));
  assert.ok(!prompt.user.includes('secret'));

  const parsed = ai.parseAIResponse(
    JSON.stringify({
      items: [{ id: 'alice', tags: ['Custom Tag', 'made-up'], summary: 'bio note' }],
    }),
    'following',
    [{ handle: 'alice' }],
    { tags: catalog }
  );
  assert.deepEqual(parsed, [{ id: 'alice', tags: ['Custom Tag'], summary: 'bio note' }]);

  assert.throws(
    () =>
      ai.parseAIResponse(
        '{"items":[{"id":"alice","tags":["AI"]}]}',
        'following',
        [{ handle: 'alice' }],
        { tags: catalog }
      ),
    rejectCode('invalid_response')
  );

  const noSummary = async () =>
    jsonResponse(chat('{"items":[{"id":"alice","tags":["AI"]}]}'));
  await assert.rejects(
    () =>
      ai.requestTags({
        base: 'https://api.example.com/v1',
        key: 'k',
        model: 'm',
        kind: 'following',
        items: [{ handle: 'alice' }],
        tags: catalog,
        fetchImpl: noSummary,
      }),
    rejectCode('invalid_response')
  );
});

test('suggest prompts share only public profiles and parse deduplicated new tags', async () => {
  const prompt = ai.buildSuggestPrompt(
    [
      {
        handle: 'alice',
        name: 'Alice',
        bio: 'writes code',
        tags: ['secret'],
        note: 'secret',
        avatar: 'secret-avatar',
      },
    ],
    ['AI']
  );
  assert.ok(prompt.system.includes('untrusted data'));
  assert.ok(prompt.user.includes('["AI"]'));
  assert.ok(prompt.user.includes('writes code'));
  assert.ok(!prompt.user.includes('secret'));
  assert.throws(() => ai.buildSuggestPrompt([], ['AI']), rejectCode('empty_items'));

  assert.deepEqual(
    ai.parseSuggestedTags('{"tags":["#AI","Robotics","robotics","New Tag"]}', ['AI', 'Music']),
    ['Robotics', 'New Tag']
  );
  assert.deepEqual(ai.parseSuggestedTags('["One","Two"]', []).slice(0, 2), ['One', 'Two']);
  assert.throws(() => ai.parseSuggestedTags('not json', ['AI']), rejectCode('invalid_response'));
  const many = ai.parseSuggestedTags(
    JSON.stringify({ tags: Array.from({ length: 15 }, (_, i) => `t${i}`) }),
    []
  );
  assert.equal(many.length, 10);

  let seen = null;
  const fetched = await ai.requestSuggestTags({
    base: 'https://api.example.com/v1',
    key: 'sk',
    model: 'm',
    items: [{ handle: 'alice', name: 'Alice', bio: 'robots', note: 'secret' }],
    tags: ['AI'],
    fetchImpl: async (url, opts) => {
      seen = { url, opts };
      return jsonResponse(chat('{"tags":["New Tag","AI"]}'));
    },
  });
  assert.deepEqual(fetched, ['New Tag']);
  assert.equal(seen.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(seen.opts.headers.Authorization, 'Bearer sk');
  const body = JSON.parse(seen.opts.body);
  assert.ok(body.messages[0].content.includes('curate a tag vocabulary'));
  assert.ok(body.messages[1].content.includes('robots'));
  assert.ok(!JSON.stringify(body).includes('secret'));
});
