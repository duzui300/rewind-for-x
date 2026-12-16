(() => {
  'use strict';

  const { shared, repo, graphql, store: storeMod, actions: actionsMod, extract, ui } = globalThis.RewindXM || {};
  if (!shared || !repo || !graphql || !storeMod || !actionsMod || !extract || !ui) return;

  const PAGE = 80;
  const SESSION_GAP = 10 * 60 * 1000;
  const TWEET_SEL = 'article[data-testid="tweet"]';
  const USER_CELL_SEL = '[data-testid="UserCell"]';

  const t = (k, ...subs) => chrome.i18n.getMessage(k, subs.map(String)) || k;
  const alive = () => {
    try { return !!chrome.runtime?.id; } catch { return false; }
  };
  const currentRoute = () => shared.routeKind(location.pathname);

  const store = storeMod.createStore({ onChange: (event) => onStoreChange(event) });
  const pendingBookmarks = new Map();

  // ----------------------------------------------------------- MAIN observer + ISOLATED V2 API

  const ORIGIN = window.location.origin;
  const PUBLIC_BEARER =
    'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';

  const observed = {
    auth: '',
    ops: Object.create(null),
  };

  function getCookie(name) {
    try {
      const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
      return m ? decodeURIComponent(m[1]) : '';
    } catch {
      return '';
    }
  }

  function selfUserId() {
    const twid = getCookie('twid');
    const m = twid.match(/u=(\d+)/);
    return m ? m[1] : '';
  }

  function selfHandleFromDom() {
    try {
      const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
      const m = String(btn?.innerText || '').match(/@([A-Za-z0-9_]{1,30})/);
      return m ? repo.keyOfHandle(m[1]) : '';
    } catch {
      return '';
    }
  }

  const ME = selfUserId();
  const ACCOUNT = repo.normAccount(ME);
  let selfHandle = selfHandleFromDom();

  function followingTargetsSelf(vars) {
    if (!vars || typeof vars !== 'object') return false;
    if (vars.userId != null && String(vars.userId) !== '') return String(vars.userId) === String(ME);
    const handle = repo.keyOfHandle(vars.screenName || '');
    return !!handle && !!selfHandle && handle === selfHandle;
  }

  function buildHeaders(contentType) {
    const h = {
      authorization: observed.auth || PUBLIC_BEARER,
      'x-csrf-token': getCookie('ct0'),
      'x-twitter-active-user': 'yes',
      'x-twitter-auth-type': 'OAuth2Session',
    };
    if (contentType) h['content-type'] = contentType;
    return h;
  }

  async function discoverQueryId(opName) {
    if (observed.ops[opName]?.queryId) return observed.ops[opName].queryId;
    const scripts = [...document.querySelectorAll('script[src]')]
      .map((s) => s.src)
      .filter((s) => /twimg\.com\/responsive-web\/client-web/.test(s));
    const reA = new RegExp(`queryId:["']([^"']+)["'][^}]{0,120}operationName:["']${opName}["']`);
    const reB = new RegExp(`operationName:["']${opName}["'][^}]{0,120}queryId:["']([^"']+)["']`);
    for (const src of scripts) {
      try {
        const res = await fetch(src, { credentials: 'omit' });
        if (!res.ok) continue;
        const txt = await res.text();
        const m = txt.match(reA) || txt.match(reB);
        if (m) {
          observed.ops[opName] = { ...(observed.ops[opName] || {}), queryId: m[1] };
          return m[1];
        }
      } catch {}
    }
    return '';
  }

  async function executeIsolatedApi(cmd, payload = {}, signal) {
    const ct0 = getCookie('ct0');
    if (!ct0) {
      return { ok: false, status: 401, error: 'Missing X session token (ct0). Please sign in to X.' };
    }

    if (cmd === 'unfollow') {
      const params = new URLSearchParams();
      if (payload?.userId) params.set('user_id', String(payload.userId));
      else if (payload?.handle) params.set('screen_name', String(payload.handle).replace(/^@/, ''));
      else return { ok: false, status: 400, error: 'Missing userId/handle' };

      const res = await fetch(`${ORIGIN}/i/api/1.1/friendships/destroy.json`, {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('application/x-www-form-urlencoded'),
        body: params.toString(),
        signal,
      });
      const json = await res.json().catch(() => null);
      return actionsMod.evaluateUnfollowResponse(res.status, json, payload);
    }

    if (cmd === 'unbookmark') {
      const tweetId = String(payload?.tweetId || '');
      if (!tweetId) return { ok: false, status: 400, error: 'Missing tweetId' };
      const qid = await discoverQueryId('DeleteBookmark');
      if (!qid) {
        return {
          ok: false,
          status: 0,
          error: 'DeleteBookmark endpoint not calibrated yet; unbookmark one post on X to auto-detect.',
        };
      }
      const res = await fetch(`${ORIGIN}/i/api/graphql/${qid}/DeleteBookmark`, {
        method: 'POST',
        credentials: 'include',
        headers: buildHeaders('application/json'),
        body: JSON.stringify({ variables: { tweet_id: tweetId }, queryId: qid }),
        signal,
      });
      const json = await res.json().catch(() => null);
      return actionsMod.evaluateGraphqlResponse(res.status, json, 'DeleteBookmark');
    }

    if (cmd === 'syncPage') {
      const op = payload?.op === 'Following' ? 'Following' : 'Bookmarks';
      const tmpl = observed.ops[op];
      if (!tmpl?.queryId || !tmpl?.features) {
        return {
          ok: false,
          status: 0,
          error: `Open X ${op === 'Following' ? 'Following' : 'Bookmarks'} page once to calibrate sync.`,
        };
      }
      const vars = { ...(tmpl.variables || {}), count: 40 };
      if (op === 'Following') {
        if (!ME) return { ok: false, status: 401, error: 'Sign in to X to sync Following.' };
        // Following takes a numeric userId. Always target the signed-in
        // account so a stale template cannot fetch someone else's list.
        vars.userId = ME;
        if ('screenName' in vars) {
          if (selfHandle) vars.screenName = selfHandle;
          else delete vars.screenName;
        }
      }
      if (payload?.cursor) vars.cursor = payload.cursor;
      else delete vars.cursor;

      const path = `${ORIGIN}/i/api/graphql/${tmpl.queryId}/${op}`;
      let res;
      if (String(tmpl.method || 'GET').toUpperCase() === 'POST') {
        res = await fetch(path, {
          method: 'POST',
          credentials: 'include',
          headers: buildHeaders('application/json'),
          body: JSON.stringify({ variables: vars, features: tmpl.features, queryId: tmpl.queryId }),
          signal,
        });
      } else {
        const u = new URL(path);
        u.searchParams.set('variables', JSON.stringify(vars));
        u.searchParams.set('features', JSON.stringify(tmpl.features));
        res = await fetch(u.href, {
          method: 'GET',
          credentials: 'include',
          headers: buildHeaders(),
          signal,
        });
      }
      const json = await res.json().catch(() => null);
      return actionsMod.evaluateGraphqlResponse(res.status, json, op);
    }

    return { ok: false, status: 400, error: `Unknown command: ${cmd}` };
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const msg = event.data;
    if (!msg || msg.source !== 'rewindxm-main') return;

    if (msg.type === 'opTemplate' && msg.op && msg.template) {
      observed.ops[msg.op] = msg.template;
      if (msg.auth && String(msg.auth).startsWith('Bearer ')) observed.auth = msg.auth;
      return;
    }

    if (msg.type === 'graphql') {
      if (msg.op === 'Bookmarks') {
        const { items } = graphql.parseBookmarksResponse(msg.data);
        let changed = false;
        for (const it of items) {
          if (store.upsertBookmark(it)) changed = true;
        }
        if (changed) {
          if (open && activeTab === 'bookmarks') scheduleRender();
          updateTabBadges();
        }
      } else if (msg.op === 'Following') {
        if (!ME || !followingTargetsSelf(msg.variables)) return;
        const parsed = graphql.parseFollowingResponse(msg.data);
        const ownerId = String(parsed.owner?.userId || '');
        const ownerHandle = repo.keyOfHandle(parsed.owner?.handle || '');
        if (ownerId && ownerId !== String(ME)) return;
        if (!ownerId && ownerHandle && selfHandle && ownerHandle !== selfHandle) return;
        if (parsed.owner?.handle) {
          const nextHandle = repo.keyOfHandle(parsed.owner.handle);
          if (nextHandle && nextHandle !== selfHandle) {
            selfHandle = nextHandle;
            scan();
          }
        }
        let changed = false;
        for (const u of parsed.users) {
          if (store.upsertFollowing(u)) changed = true;
        }
        if (changed) {
          if (open && activeTab === 'following') scheduleRender();
          updateTabBadges();
        }
      }
      return;
    }

    if (msg.type === 'mutation') {
      if (msg.op === 'CreateBookmark' && msg.tweetId) {
        const id = String(msg.tweetId);
        const data = pendingBookmarks.get(id) || bookmarkFromArticle(id);
        pendingBookmarks.delete(id);
        if (data && store.upsertBookmark(data)) {
          if (open && activeTab === 'bookmarks') scheduleRender();
          updateTabBadges();
        }
      } else if (msg.op === 'DeleteBookmark' && msg.tweetId) {
        const id = String(msg.tweetId);
        pendingBookmarks.delete(id);
        if (store.removeBookmark(id)) {
          if (open && activeTab === 'bookmarks') scheduleRender();
          updateTabBadges();
        }
      } else if (msg.op === 'Unfollow' && (msg.handle || msg.userId)) {
        if (store.removeFollowing(msg.handle || msg.userId)) {
          if (open && activeTab === 'following') scheduleRender();
          updateTabBadges();
        }
      }
    }
  });

  function bookmarkFromArticle(id) {
    try {
      const safe = String(id).replace(/[^0-9A-Za-z_]/g, '');
      const link = document.querySelector(`a[href*="/status/${safe}"]`);
      const article = link?.closest(TWEET_SEL);
      return article ? extract.extractTweet(article) : null;
    } catch {
      return null;
    }
  }

  window.postMessage({ source: 'rewindxm-isolated', cmd: 'ready' }, ORIGIN);

  // ------------------------------------------------------------------ storage

  let ready = false;
  let applyingRemote = false;
  let pendingOps = [];
  let inflight = [];
  let repoRetries = 0;
  let cursors = {};
  const flushTimers = { items: 0, bookmarks: 0, following: 0 };

  function onStoreChange(event) {
    if (!ready || applyingRemote) return;
    const { collection, op } = event;
    if (op === 'upsert' && event.item) {
      pendingOps.push({ collection, op, item: event.item });
    } else if (op === 'remove' && event.id != null) {
      pendingOps.push({ collection, op, id: event.id });
    } else if (op === 'clearAI' && event.id != null) {
      pendingOps.push({ collection, op, id: event.id });
    } else if (op === 'clear') {
      pendingOps.push({ collection, op });
    } else {
      return;
    }
    scheduleFlush(collection, collection === 'items' && op !== 'clear' ? 700 : 0);
    if (collection === 'following' && open && activeTab === 'following') scheduleRender();
    else if (collection === 'bookmarks' && open && activeTab === 'bookmarks') scheduleRender();
    updateTabBadges();
  }

  function scheduleFlush(collection, delay) {
    clearTimeout(flushTimers[collection]);
    flushTimers[collection] = setTimeout(() => flushCollection(collection), delay);
  }

  function flushCollection(collection) {
    if (!alive()) return;
    const ops = [];
    pendingOps = pendingOps.filter((op) => {
      if (op.collection !== collection) return true;
      ops.push(op);
      return false;
    });
    if (!ops.length) return;
    const batch = { collection, ops };
    inflight.push(batch);
    chrome.runtime
      .sendMessage({ type: 'repo', account: ACCOUNT, collection, ops })
      .then((res) => {
        inflight = inflight.filter((b) => b !== batch);
        if (res?.ok) repoRetries = 0;
        else retryBatch(batch);
      })
      .catch(() => retryBatch(batch));
  }

  function retryBatch(batch) {
    pendingOps = [
      ...batch.ops.map((op) => ({ collection: batch.collection, ...op })),
      ...pendingOps,
    ];
    if (!alive()) return;
    repoRetries = Math.min(repoRetries + 1, 5);
    scheduleFlush(batch.collection, 1000 * repoRetries);
  }

  function flushAll() {
    for (const collection of ['items', 'bookmarks', 'following']) {
      clearTimeout(flushTimers[collection]);
      flushCollection(collection);
    }
  }

  function saveCursors() {
    if (!alive()) return;
    chrome.storage.local.set({ [repo.cursorKey(ACCOUNT)]: cursors }).catch(() => {});
  }

  function applyOpToStore(collection, op) {
    if (op.op === 'clear') {
      store.clearCollection(collection);
      return;
    }
    if (collection === 'items') {
      if (op.op === 'upsert' && op.item) store.upsertHistory(op.item);
      else if (op.op === 'remove' && op.id != null) store.history.delete(String(op.id));
    } else if (collection === 'bookmarks') {
      if (op.op === 'upsert' && op.item) store.upsertBookmark(op.item);
      else if (op.op === 'remove' && op.id != null) store.removeBookmark(op.id);
    } else if (collection === 'following') {
      if (op.op === 'upsert' && op.item) store.upsertFollowing(op.item);
      else if (op.op === 'remove' && op.id != null) store.removeFollowing(op.id);
      else if (op.op === 'clearAI' && op.id != null) store.clearFollowingAI(op.id);
    }
  }

  function replayOps(collection) {
    const ops = [];
    for (const batch of inflight) {
      if (batch.collection === collection) ops.push(...batch.ops);
    }
    for (const op of pendingOps) {
      if (op.collection === collection) ops.push(op);
    }
    if (!ops.length) return;
    const prev = applyingRemote;
    applyingRemote = true;
    try {
      for (const op of ops) applyOpToStore(collection, op);
    } finally {
      applyingRemote = prev;
    }
  }

  addEventListener('pagehide', flushAll);
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushAll();
  });

  // ----------------------------------------------------------- DOM watching

  function recordTweetEl(article) {
    if (!alive()) return;
    const route = currentRoute();
    if (route !== 'home' && route !== 'bookmarks') return;
    if (article.dataset.rwRoute && article.dataset.rwRoute !== route) return;
    if (!article.dataset.rwRoute) article.dataset.rwRoute = route;
    const data = extract.extractTweet(article);
    if (!data) return;

    if (route === 'home') {
      if (store.upsertHistory(data)) {
        if (open && activeTab === 'rewind') scheduleRender();
        updateTabBadges();
      }
    } else if (route === 'bookmarks') {
      if (store.upsertBookmark(data)) {
        if (open && activeTab === 'bookmarks') scheduleRender();
        updateTabBadges();
      }
    }
  }

  function isSelfFollowingPage() {
    const handle = shared.followingHandle(location.pathname);
    if (!handle) return false;
    if (!selfHandle) selfHandle = selfHandleFromDom();
    return !!selfHandle && repo.keyOfHandle(handle) === selfHandle;
  }

  function recordUserCellEl(cell) {
    if (!alive() || !isSelfFollowingPage()) return false;
    const u = extract.extractUserCell(cell);
    if (!u) return false;
    if (store.upsertFollowing(u)) {
      if (open && activeTab === 'following') scheduleRender();
      updateTabBadges();
    }
    return true;
  }

  const io = new IntersectionObserver(
    (entries) => {
      const route = currentRoute();
      if (route !== 'home' && route !== 'bookmarks') return;
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const shown = e.intersectionRect.height;
        if (shown >= Math.min(e.boundingClientRect.height * 0.5, innerHeight * 0.4)) {
          recordTweetEl(e.target);
          const el = e.target;
          setTimeout(() => el.isConnected && recordTweetEl(el), 1500);
        }
      }
    },
    { threshold: [0, 0.25, 0.5, 0.75, 1] }
  );

  const observedTweets = new Set();
  const observedUsers = new WeakSet();
  let scanQueued = false;

  function scan() {
    scanQueued = false;
    for (const el of observedTweets) {
      if (!el.isConnected) {
        io.unobserve(el);
        observedTweets.delete(el);
      }
    }
    const route = currentRoute();
    for (const el of document.querySelectorAll(TWEET_SEL)) {
      const time = el.querySelector('a[href*="/status/"] time');
      const href = time?.closest('a')?.getAttribute('href') || '';
      const id = href.match(/\/status\/(\d+)/)?.[1] || '';
      if (el.dataset.rwId && el.dataset.rwId !== id) el.dataset.rwRoute = route;
      if (!el.dataset.rwRoute) el.dataset.rwRoute = route;
      if (id) el.dataset.rwId = id;
    }
    if (route === 'home' || route === 'bookmarks') {
      for (const el of document.querySelectorAll(TWEET_SEL)) {
        if (!observedTweets.has(el)) {
          observedTweets.add(el);
          io.observe(el);
        }
      }
    } else if (route === 'following') {
      if (!isSelfFollowingPage()) return;
      for (const cell of document.querySelectorAll(USER_CELL_SEL)) {
        if (!observedUsers.has(cell)) {
          if (recordUserCellEl(cell)) observedUsers.add(cell);
        }
      }
    }
  }

  const mo = new MutationObserver(() => {
    if (!alive()) {
      mo.disconnect();
      io.disconnect();
      return;
    }
    if (!scanQueued) {
      scanQueued = true;
      requestAnimationFrame(scan);
    }
  });

  // Capture live bookmark / removeBookmark clicks on any X page.
  document.addEventListener(
    'click',
    (e) => {
      if (!alive()) return;
      const btn = e.target?.closest?.('[data-testid="bookmark"], [data-testid="removeBookmark"]');
      if (!btn) return;
      const article = btn.closest(TWEET_SEL);
      if (!article) return;
      const data = extract.extractTweet(article);
      if (!data) return;
      if (btn.getAttribute('data-testid') === 'bookmark') {
        pendingBookmarks.set(data.id, data);
        setTimeout(() => pendingBookmarks.delete(data.id), 30000);
      } else {
        pendingBookmarks.delete(data.id);
      }
    },
    true
  );

  // ----------------------------------------------------------- V2 Actions & Sync

  let syncAborted = false;
  let syncing = false;
  let queueBusy = false;
  let aiRunning = false;
  let aiRunId = '';
  let aiAbortReq = false;
  let syncAbort = null;
  let actionAbort = null;
  let bannerMsg = null;

  const queue = actionsMod.createActionQueue({
    delayRange: [1500, 2800],
    execute: (task) => {
      actionAbort = new AbortController();
      return executeIsolatedApi(task.kind, task.payload, actionAbort.signal);
    },
    onItemSuccess: (task) => {
      if (task.kind === 'unbookmark') {
        store.removeBookmark(task.id);
        selectedIds.delete(task.id);
      } else if (task.kind === 'unfollow') {
        store.removeFollowing(task.id);
        selectedIds.delete(task.id);
      }
      updateTabBadges();
      if (open) scheduleRender();
    },
    onProgress: (st) => {
      queueBusy = st.status === 'running';
      if (st.status === 'running') {
        bannerMsg = { kind: 'info', text: t('queueRunning', st.completed, st.total), cancellable: 'queue' };
      } else if (st.status === 'rate_limited') {
        bannerMsg = { kind: 'error', text: t('queueRateLimited', st.succeeded), cancellable: false };
      } else if (st.status === 'auth_error') {
        bannerMsg = { kind: 'error', text: st.error || 'Auth error', cancellable: false };
      } else if (st.status === 'network_error') {
        bannerMsg = { kind: 'error', text: t('queueNetworkError'), cancellable: false };
      } else if (st.status === 'cancelled') {
        bannerMsg = { kind: 'info', text: t('queueCancelled', st.succeeded), cancellable: false };
      } else if (st.status === 'done') {
        bannerMsg = { kind: st.failed ? 'error' : 'ok', text: t('queueDone', st.succeeded, st.failed), cancellable: false };
      }
      renderBanner();
      renderToolbar();
    },
  });

  function startQueue(tasks) {
    if (syncing) {
      bannerMsg = { kind: 'error', text: t('busySync'), cancellable: false };
      renderBanner();
      return;
    }
    if (aiRunning) {
      bannerMsg = { kind: 'error', text: t('aiRunningStop'), cancellable: false };
      renderBanner();
      return;
    }
    if (queueBusy) return;
    queue.run(tasks);
  }

  function stopQueue() {
    actionAbort?.abort();
    queue.cancel();
  }

  // ------------------------------------------------------------------ AI tags
  //
  // This path never calls X. It asks the background worker to call the user's
  // own AI endpoint and writes the result through the store.

  const AI_MAX_ITEMS = 200;
  const AI_CHUNK_SIZE = { following: 20, bookmarks: 10 };
  // Bump when the following parser starts reading a field that older records
  // never stored. The first launch after an upgrade resets the Following sync
  // cursor so Auto-Sync fetches from the top and backfills the field.
  const FOLLOWING_SCHEMA_VERSION = 2;
  const FOLLOWING_TAG_VERSION = 3;
  let followingCatalog = shared.FOLLOWING_TAGS.slice();

  function catalogFromStorage(raw) {
    const defaults = shared.normalizeFollowingCatalog(shared.FOLLOWING_TAGS);
    if (!Array.isArray(raw)) return defaults;
    const list = shared.normalizeFollowingCatalog(raw);
    return list.length ? list : defaults;
  }

  function pruneFollowingAI() {
    for (const u of [...store.following.values()]) {
      const prev = u.ai;
      if (!prev) continue;
      const prevTags = Array.isArray(prev.tags) ? prev.tags : [];
      const tags = shared.canonicalFollowingTags(prevTags, followingCatalog);
      const summary = String(prev.summary || '');
      if (!tags.length && !summary) {
        store.clearFollowingAI(u.handle);
        continue;
      }
      if (JSON.stringify(tags) === JSON.stringify(prevTags)) continue;
      store.setFollowingAI(u.handle, { tags, summary, at: prev.at });
    }
  }

  const AI_ERROR_KEYS = {
    no_key: 'aiErrNoKey',
    no_permission: 'aiErrNoPermission',
    unauthorized: 'aiErrUnauthorized',
    rate_limited: 'aiErrRateLimited',
    server_error: 'aiErrServer',
    network_error: 'aiErrNetwork',
    timeout: 'aiErrTimeout',
    aborted: 'aiErrAborted',
    invalid_json: 'aiErrInvalid',
    invalid_response: 'aiErrInvalid',
    invalid_base: 'aiErrInvalidBase',
    no_tags: 'aiErrNoTags',
  };

  function aiErrorText(code, fallback) {
    const key = AI_ERROR_KEYS[code];
    if (key) return t(key);
    return fallback ? String(fallback).slice(0, 300) : t('aiErrGeneric');
  }

  function openAIOptions() {
    if (!alive()) return;
    try {
      chrome.runtime.sendMessage({ type: 'ai', op: 'options' }).catch(() => {});
    } catch {}
  }

  function stopAI() {
    if (!aiRunning) return;
    aiAbortReq = true;
    if (alive() && aiRunId) {
      try {
        chrome.runtime.sendMessage({ type: 'ai', op: 'cancel', runId: aiRunId }).catch(() => {});
      } catch {}
    }
  }

  // Only public profile fields or the post itself ever leave the browser.
  function aiPublicItem(kind, it) {
    if (kind === 'following') {
      return {
        id: storeMod.keyOfHandle(it.handle),
        name: it.name || '',
        handle: it.handle || '',
        bio: it.bio || '',
      };
    }
    return {
      id: String(it.id || ''),
      handle: it.handle || '',
      name: it.name || '',
      text: it.text || '',
      quote: it.quote ? { name: it.quote.name || '', text: it.quote.text || '' } : null,
    };
  }

  // Prefer items that have never been AI-tagged. Once all items are tagged,
  // rotate from the oldest ai.at so repeated runs cover the whole list.
  function aiBatchSelection(list) {
    const untagged = [];
    const tagged = [];
    for (const it of list) {
      if (it?.ai) tagged.push(it);
      else untagged.push(it);
    }
    if (untagged.length) return untagged;
    return tagged
      .map((it, index) => ({ it, index, at: Number(it.ai?.at) || 0 }))
      .sort((a, b) => a.at - b.at || a.index - b.index)
      .map((entry) => entry.it);
  }

  async function runAITags() {
    if (aiRunning) return;
    if (syncing || queueBusy) {
      bannerMsg = { kind: 'error', text: t('aiBusy'), cancellable: false };
      renderBanner();
      return;
    }
    const kind = activeTab;
    if (kind !== 'bookmarks' && kind !== 'following') return;

    let items;
    if (selectMode && selectedIds.size > 0) {
      items = [];
      for (const id of selectedIds) {
        const it = kind === 'bookmarks' ? store.bookmarks.get(id) : store.following.get(id);
        if (it) items.push(it);
      }
    } else {
      const current = shown.map((it) => {
        if (kind === 'bookmarks') return store.bookmarks.get(String(it.id)) || it;
        return store.following.get(storeMod.keyOfHandle(it.handle)) || it;
      });
      items = aiBatchSelection(current);
    }
    if (!items.length) return;

    const capped = items.length > AI_MAX_ITEMS;
    if (capped) items = items.slice(0, AI_MAX_ITEMS);
    const total = items.length;
    const chunkSize = AI_CHUNK_SIZE[kind];
    const progressKey = capped ? 'aiRunningCapped' : 'aiRunning';

    // Records captured before FOLLOWING_SCHEMA_VERSION have no bio yet.
    // Tagging them would ignore the bio and waste an AI call, so ask for the
    // one-time backfill first.
    const unknownBio =
      kind === 'following' ? items.filter((u) => u.bioKnown !== true).length : 0;
    if (unknownBio > 0) {
      bannerMsg = { kind: 'error', text: t('aiBioMissing', unknownBio), cancellable: false };
      renderBanner();
      return;
    }

    aiRunning = true;
    aiAbortReq = false;
    aiRunId = `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    let applied = 0;
    let processed = 0;
    let outcome = 'done';
    let errorText = '';
    renderToolbar();
    bannerMsg = { kind: 'info', text: t(progressKey, 0, total), cancellable: 'ai' };
    renderBanner();

    try {
      let status = null;
      try {
        status = await chrome.runtime.sendMessage({ type: 'ai', op: 'status', kind });
      } catch {
        status = null;
      }
      if (!status?.ok) {
        outcome = 'error';
        errorText = t('aiErrGeneric');
        openAIOptions();
        return;
      }
      if (!status.configured) {
        outcome = 'error';
        errorText = t(
          status.missingKey
            ? 'aiErrNoKey'
            : status.baseValid
              ? 'aiErrGeneric'
              : 'aiErrInvalidBase'
        );
        openAIOptions();
        return;
      }
      if (!status.permission) {
        outcome = 'error';
        errorText = t('aiErrNoPermission');
        openAIOptions();
        return;
      }

      for (let offset = 0; offset < items.length; offset += chunkSize) {
        if (aiAbortReq) {
          outcome = 'cancelled';
          break;
        }
        const chunk = items.slice(offset, offset + chunkSize);
        let res;
        try {
          res = await chrome.runtime.sendMessage({
            type: 'ai',
            op: 'tag',
            runId: aiRunId,
            kind,
            items: chunk.map((it) => aiPublicItem(kind, it)),
            lang: chrome.i18n.getUILanguage(),
          });
        } catch (e) {
          res = { ok: false, code: 'network_error', error: String(e?.message || e) };
        }
        if (!res?.ok) {
          if (aiAbortReq || res?.code === 'aborted') {
            outcome = 'cancelled';
          } else {
            outcome = 'error';
            errorText = aiErrorText(res?.code, res?.error);
            if (
              res?.code === 'no_key' ||
              res?.code === 'no_permission' ||
              res?.code === 'no_tags'
            ) {
              openAIOptions();
            }
          }
          break;
        }

        for (const result of res.results || []) {
          const at = Date.now();
          const changed =
            kind === 'bookmarks'
              ? store.setBookmarkAI(result.id, { tags: result.tags, summary: result.summary, at })
              : store.setFollowingAI(result.id, { tags: result.tags, summary: result.summary, at });
          if (changed) applied++;
        }

        processed += chunk.length;
        bannerMsg = { kind: 'info', text: t(progressKey, processed, total), cancellable: 'ai' };
        renderBanner();
        renderTagbar();
        updateTabBadges();
        if (open) scheduleRender();
      }
    } catch (e) {
      outcome = 'error';
      errorText = aiErrorText(e?.code, String(e?.message || e));
    } finally {
      aiRunning = false;
      aiRunId = '';
      if (outcome === 'cancelled') {
        bannerMsg = { kind: 'info', text: t('aiCancelled', applied), cancellable: false };
      } else if (outcome === 'error') {
        bannerMsg = {
          kind: 'error',
          text: t('aiError', errorText || t('aiErrGeneric')),
          cancellable: false,
        };
      } else {
        bannerMsg = { kind: 'ok', text: t('aiDone', applied), cancellable: false };
      }
      renderBanner();
      renderToolbar();
      renderTagbar();
      updateTabBadges();
      if (open) scheduleRender();
    }
  }

  async function runAutoSync(op) {
    if (syncing) return;
    if (aiRunning) {
      bannerMsg = { kind: 'error', text: t('aiRunningStop'), cancellable: false };
      renderBanner();
      return;
    }
    if (queueBusy) {
      bannerMsg = { kind: 'error', text: t('busyQueue'), cancellable: false };
      renderBanner();
      return;
    }
    syncing = true;
    syncAborted = false;
    syncAbort = new AbortController();
    bannerMsg = { kind: 'info', text: t('syncing'), cancellable: 'sync' };
    renderBanner();
    renderToolbar();

    let cursor = cursors[op] || null;
    const seenCursors = new Set(cursor ? [cursor] : []);
    const MAX_PAGES = 25;
    let totalAdded = 0;
    let pagesFetched = 0;
    let outcome = '';

    try {
      while (!syncAborted && pagesFetched < MAX_PAGES) {
        const res = await executeIsolatedApi('syncPage', { op, cursor }, syncAbort.signal);
        if (syncAborted) {
          outcome = 'cancelled';
          break;
        }
        if (!res.ok) {
          outcome = 'error';
          bannerMsg = { kind: 'error', text: res.error || `HTTP ${res.status}`, cancellable: false };
          break;
        }
        pagesFetched++;
        let pageAdded = 0;
        let count = 0;
        let nextCursor = null;
        if (op === 'Bookmarks') {
          const parsed = graphql.parseBookmarksResponse(res.data);
          for (const it of parsed.items) if (store.upsertBookmark(it)) pageAdded++;
          count = parsed.items.length;
          nextCursor = parsed.cursor;
        } else {
          const parsed = graphql.parseFollowingResponse(res.data);
          const result = res.data?.data?.user?.result;
          const hasTimeline = Boolean(result?.timeline?.timeline || result?.timeline_v2?.timeline);
          if (!hasTimeline) {
            outcome = 'error';
            bannerMsg = { kind: 'error', text: t('syncBadFollowing'), cancellable: false };
            break;
          }
          const ownerId = String(parsed.owner?.userId || '');
          const ownerHandle = repo.keyOfHandle(parsed.owner?.handle || '');
          // Current Following responses have no owner block, only a timeline.
          // The request itself was forced to the signed-in userId, so reject
          // only an explicit and different owner.
          const wrongOwner =
            (ownerId && ownerId !== String(ME)) ||
            (!ownerId && ownerHandle && selfHandle && ownerHandle !== selfHandle);
          if (!ME || wrongOwner) {
            outcome = 'error';
            bannerMsg = {
              kind: 'error',
              text: t('syncWrongAccount'),
              cancellable: false,
            };
            break;
          }
          if (parsed.owner?.handle) {
            const nextHandle = repo.keyOfHandle(parsed.owner.handle);
            if (nextHandle && nextHandle !== selfHandle) {
              selfHandle = nextHandle;
              scan();
            }
          }
          for (const u of parsed.users) if (store.upsertFollowing(u)) pageAdded++;
          count = parsed.users.length;
          nextCursor = parsed.cursor;
        }
        totalAdded += pageAdded;
        bannerMsg = { kind: 'info', text: `${t('syncing')} (+${totalAdded})`, cancellable: 'sync' };
        renderBanner();
        updateTabBadges();
        if (open) scheduleRender();
        if (!count) {
          cursors[op] = '';
          saveCursors();
          outcome = 'done';
          break;
        }
        if (!nextCursor || seenCursors.has(nextCursor)) {
          cursors[op] = '';
          saveCursors();
          outcome = 'done';
          break;
        }
        seenCursors.add(nextCursor);
        cursor = nextCursor;
        cursors[op] = cursor;
        saveCursors();
        if (pagesFetched >= MAX_PAGES) {
          outcome = 'paused';
          break;
        }
        await new Promise((r) => setTimeout(r, 1200));
      }
      if (syncAborted && outcome !== 'error') outcome = 'cancelled';
    } catch (e) {
      if (e?.name === 'AbortError') outcome = 'cancelled';
      else {
        outcome = 'error';
        bannerMsg = { kind: 'error', text: String(e?.message || e), cancellable: false };
      }
    } finally {
      if (outcome === 'cancelled') {
        bannerMsg = { kind: 'info', text: t('queueCancelled', totalAdded), cancellable: false };
      } else if (outcome === 'paused') {
        bannerMsg = { kind: 'info', text: t('syncPaused', pagesFetched, totalAdded), cancellable: false };
      } else if (outcome === 'done') {
        bannerMsg = { kind: 'ok', text: `${t('syncNow')} +${totalAdded}`, cancellable: false };
      }
      syncing = false;
      syncAbort = null;
      renderBanner();
      renderToolbar();
      updateTabBadges();
      if (open) render();
    }
  }

  // ---------------------------------------------------------------------- UI

  const REWIND_FILTERS = [
    ['all', 'filterAll', () => true],
    ['images', 'filterImages', (i) => (i.media || []).some(shared.isImage)],
    ['videos', 'filterVideos', (i) => (i.media || []).some(shared.isVideo)],
    ['quotes', 'filterQuotes', (i) => !!i.quote],
    ['reposts', 'filterReposts', (i) => !!i.context],
  ];
  const BOOKMARK_FILTERS = [
    ['all', 'filterAll'],
    ['images', 'filterImages'],
    ['videos', 'filterVideos'],
    ['quotes', 'filterQuotes'],
    ['tagged', 'filterTagged'],
    ['noted', 'filterNoted'],
  ];
  const FOLLOWING_FILTERS = [
    ['all', 'filterAll'],
    ['mutual', 'filterMutual'],
    ['not_mutual', 'filterNotMutual'],
    ['inactive', 'filterInactive'],
    ['tagged', 'filterTagged'],
    ['noted', 'filterNoted'],
  ];

  const host = document.createElement('div');
  host.id = 'x-rewind';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>${ui.CSS}</style>
    <button class="fab" hidden aria-label="${t('title')}" title="${t('title')}">${ui.ICONS.REWIND}</button>
    <aside class="panel" role="dialog" aria-modal="true" aria-label="${t('title')}">
      <header>
        <div class="row">
          <h2>${t('title')}</h2><span class="count"></span><span class="spacer"></span>
          <button class="icon ai-settings" aria-label="${t('aiSettings')}" title="${t('aiSettings')}">${ui.ICONS.AI}</button>
          <button class="icon clear" aria-label="${t('clear')}" title="${t('clear')}">${ui.ICONS.TRASH}<span class="label">${t('confirmClear')}</span></button>
          <button class="icon close" aria-label="${t('close')}" title="${t('close')}">${ui.ICONS.CLOSE}</button>
        </div>
        <div class="tabs" role="tablist">
          <button class="tab" role="tab" data-tab="rewind" tabindex="0" aria-selected="true">${t('tabRewind')} <span class="badge" data-b="rewind"></span></button>
          <button class="tab" role="tab" data-tab="bookmarks" tabindex="-1" aria-selected="false">${t('tabBookmarks')} <span class="badge" data-b="bookmarks"></span></button>
          <button class="tab" role="tab" data-tab="following" tabindex="-1" aria-selected="false">${t('tabFollowing')} <span class="badge" data-b="following"></span></button>
        </div>
        <div class="field">
          <input class="search" type="search" placeholder="${t('search')}" autocomplete="off" spellcheck="false">${ui.ICONS.SEARCH}
          <button class="ocr" aria-pressed="false" aria-label="${t('ocr')}" title="${t('ocr')}">${ui.ICONS.OCR}<svg class="ring" viewBox="0 0 32 32" aria-hidden="true"><circle class="track" cx="16" cy="16" r="15"/><circle class="bar" cx="16" cy="16" r="15" pathLength="100" stroke-dashoffset="100"/></svg></button>
        </div>
        <div class="chips" role="group" aria-label="${t('filter')}"></div>
        <div class="tagbar" hidden></div>
        <div class="toolbar" hidden></div>
      </header>
      <div class="status-banner" role="status" aria-live="polite" hidden><span class="sb-text"></span><button class="tbtn sb-stop" hidden>${t('stopSync')}</button></div>
      <div class="list"></div>
    </aside>`;

  const $ = (s) => root.querySelector(s);
  const fab = $('.fab');
  const panel = $('.panel');
  const list = $('.list');
  const search = $('.search');
  const count = $('.count');
  const clearBtn = $('.clear');
  const aiBtn = $('.ai-settings');
  const chips = $('.chips');
  const tagbar = $('.tagbar');
  const toolbar = $('.toolbar');
  const banner = $('.status-banner');
  const ocrBtn = $('.ocr');
  const ring = $('.ring .bar');

  let activeTab = 'rewind';
  let filter = 'all';
  let activeTag = '';
  let selectMode = false;
  const selectedIds = new Set();
  let editingId = '';
  let armedBatch = false;
  let armedSingleId = '';
  let armedTimer = 0;

  function disarmArmed() {
    clearTimeout(armedTimer);
    armedBatch = false;
    armedSingleId = '';
  }

  function clearSelection() {
    if (!selectedIds.size) return;
    selectedIds.clear();
    disarmArmed();
    renderToolbar();
  }

  let ocr = {};
  let ocrOn = false;
  let ocrState = null;

  let open = false;
  let lastFocus = null;
  let pages = 1;
  let shown = [];

  function updateTabBadges() {
    const bR = root.querySelector('[data-b="rewind"]');
    const bB = root.querySelector('[data-b="bookmarks"]');
    const bF = root.querySelector('[data-b="following"]');
    if (bR) bR.textContent = store.history.size ? String(store.history.size) : '';
    if (bB) bB.textContent = store.bookmarks.size ? String(store.bookmarks.size) : '';
    if (bF) bF.textContent = store.following.size ? String(store.following.size) : '';
  }

  function showOcr() {
    const phase = ocrOn ? ocrState?.phase : '';
    const loading = phase === 'download';
    ocrBtn.hidden = activeTab === 'following';
    ocrBtn.setAttribute('aria-pressed', String(ocrOn));
    ocrBtn.classList.toggle('loading', loading);
    ocrBtn.classList.toggle('error', phase === 'error');
    if (loading) ring.setAttribute('stroke-dashoffset', String(100 - Math.round(ocrState.progress * 100)));
    ocrBtn.title = loading ? t('ocrDownloading', Math.round(ocrState.progress * 100))
      : phase === 'working' && ocrState.left ? t('ocrWorking', ocrState.left)
      : phase === 'error' ? t('ocrError')
      : t('ocr');
  }

  function cssAttr(value) {
    return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function captureFocus(container) {
    const el = root.activeElement;
    if (!el || !container.contains(el)) return null;
    for (const attr of [
      'data-edit',
      'data-single',
      'data-sel',
      'data-tag',
      'data-act',
      'data-ed-save',
      'data-ed-cancel',
    ]) {
      if (el.hasAttribute(attr)) return { attr, value: el.getAttribute(attr) };
    }
    return null;
  }

  function restoreFocus(focus, container) {
    if (!focus) return;
    const el = container.querySelector(`[${focus.attr}="${cssAttr(focus.value)}"]`);
    if (el) {
      el.focus();
      return;
    }
    if (focus.attr === 'data-ed-save' || focus.attr === 'data-ed-cancel') {
      container.querySelector(`[data-edit="${cssAttr(focus.value)}"]`)?.focus();
    }
  }

  function renderBanner() {
    if (!bannerMsg) {
      banner.hidden = true;
      return;
    }
    banner.hidden = false;
    banner.className = `status-banner ${bannerMsg.kind === 'error' ? 'error' : bannerMsg.kind === 'ok' ? 'ok' : ''}`;
    banner.querySelector('.sb-text').textContent = bannerMsg.text;
    const stopBtn = banner.querySelector('.sb-stop');
    stopBtn.hidden = !bannerMsg.cancellable;
    stopBtn.dataset.stop = bannerMsg.cancellable || '';
  }

  function filtersForTab(tab) {
    if (tab === 'bookmarks') return BOOKMARK_FILTERS;
    if (tab === 'following') return FOLLOWING_FILTERS;
    return REWIND_FILTERS;
  }

  function renderChips() {
    const defs = filtersForTab(activeTab);
    if (!defs.some(([id]) => id === filter)) filter = 'all';
    chips.replaceChildren(
      ui.h('span', { class: 'group-label', text: t('filter') }),
      ...defs.map(([id, key]) =>
        ui.h('button', {
          class: 'chip',
          'data-f': id,
          'aria-pressed': String(id === filter),
          text: t(key),
        })
      )
    );
  }

  function renderTagbar() {
    if (activeTab === 'rewind') {
      tagbar.hidden = true;
      return;
    }
    const tags = store.allTags(activeTab);
    if (!tags.length) {
      tagbar.hidden = true;
      activeTag = '';
      return;
    }
    if (activeTag && !tags.some((x) => x.tag === activeTag)) activeTag = '';
    tagbar.hidden = false;
    const focus = captureFocus(tagbar);
    tagbar.replaceChildren(
      ui.h('span', { class: 'group-label', text: t('filterTags') }),
      ...tags.map(({ tag, count: c, ai }) =>
        ui.h(
          'button',
          {
            class: `tag-chip${ai ? ' ai' : ''}`,
            'data-tag': tag,
            'aria-pressed': String(activeTag === tag),
            title: ai ? t('aiTagged') : undefined,
          },
          `${ai ? '✦ ' : ''}#${tag} (${c})`
        )
      )
    );
    restoreFocus(focus, tagbar);
  }

  function renderToolbar() {
    if (activeTab === 'rewind') {
      toolbar.hidden = true;
      return;
    }
    toolbar.hidden = false;
    const frag = document.createDocumentFragment();
    frag.append(
      ui.h('button', {
        class: `tbtn primary`,
        'data-act': syncing ? 'stop-sync' : 'sync',
        disabled: !syncing && (queueBusy || aiRunning),
        text: syncing ? t('stopSync') : t('syncNow'),
      }),
      ui.h('button', {
        class: `tbtn ${selectMode ? 'active' : ''}`,
        'data-act': 'toggle-select',
        disabled: syncing || aiRunning,
        text: selectMode ? t('cancelSelect') : t('selectMode'),
      }),
      ui.h('button', {
        class: 'tbtn',
        'data-act': 'ai-tags',
        disabled: syncing || queueBusy || aiRunning,
        text: t('aiTags'),
      })
    );

    if (selectMode) {
      frag.append(
        ui.h('button', {
          class: 'tbtn',
          'data-act': 'select-all',
          disabled: syncing || aiRunning,
          text: t('selectAll'),
        })
      );
      if (selectedIds.size > 0) {
        const label =
          activeTab === 'bookmarks'
            ? t('batchUnbookmark', selectedIds.size)
            : t('batchUnfollow', selectedIds.size);
        frag.append(
          ui.h('button', {
            class: `tbtn danger ${armedBatch ? 'armed' : ''}`,
            'data-act': 'batch-exec',
            disabled: syncing || aiRunning,
            text: armedBatch ? t('confirmAction') : label,
          })
        );
      }
    } else {
      frag.append(
        ui.h('button', { class: 'tbtn', 'data-act': 'export-json', text: t('exportJson') }),
        ui.h('button', { class: 'tbtn', 'data-act': 'export-md', text: t('exportMd') })
      );
    }
    const focus = captureFocus(toolbar);
    toolbar.replaceChildren(frag);
    restoreFocus(focus, toolbar);
  }

  function setFilter(id, saveFlag) {
    const defs = filtersForTab(activeTab);
    if (!defs.some(([f]) => f === id)) id = 'all';
    filter = id;
    for (const c of chips.querySelectorAll('.chip')) {
      c.setAttribute('aria-pressed', String(c.dataset.f === id));
    }
    if (saveFlag && activeTab === 'rewind' && alive()) {
      chrome.storage.local.set({ filter: id }).catch(() => {});
    }
  }

  function setTab(tab) {
    activeTab = tab;
    activeTag = '';
    selectMode = false;
    selectedIds.clear();
    editingId = '';
    disarmArmed();
    disarmClear();
    pages = 1;
    list.scrollTop = 0;

    for (const el of root.querySelectorAll('.tab')) {
      const selected = el.dataset.tab === tab;
      el.setAttribute('aria-selected', String(selected));
      el.setAttribute('tabindex', selected ? '0' : '-1');
    }
    search.placeholder =
      tab === 'bookmarks' ? t('searchBookmarks') : tab === 'following' ? t('searchFollowing') : t('search');
    showOcr();
    renderChips();
    renderTagbar();
    renderToolbar();
    render();
  }

  const lang = chrome.i18n.getUILanguage();
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto', style: 'narrow' });
  const clock = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' });
  const dayFmt = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric' });
  const yearFmt = new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric' });

  function posted(ts) {
    const s = Math.round((ts - Date.now()) / 1000);
    if (s > -60) return rtf.format(0, 'second');
    if (s > -3600) return rtf.format(Math.round(s / 60), 'minute');
    if (s > -86400) return rtf.format(Math.round(s / 3600), 'hour');
    return (new Date(ts).getFullYear() === new Date().getFullYear() ? dayFmt : yearFmt).format(ts);
  }

  function sessionLabel(ts) {
    const d = new Date(ts);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const day = d >= today ? t('today') : d >= today - 86400000 ? t('yesterday') : dayFmt.format(d);
    return `${day} ${clock.format(d)}`;
  }

  function avatarEl(it) {
    if (it.avatar) return ui.h('img', { class: 'avatar', src: it.avatar, loading: 'lazy', alt: '' });
    return ui.h('div', { class: 'avatar', text: [...(it.name || it.handle || '?')][0]?.toUpperCase() || '' });
  }

  function tweetCard(it, withManage) {
    const media = it.media?.length
      ? ui.h(
          'div',
          { class: `media n${it.media.length}` },
          ...it.media.map((src) =>
            ui.h(
              'div',
              { class: 'cell' },
              ui.h('img', { src, loading: 'lazy', alt: '', referrerpolicy: 'no-referrer' }),
              shared.isVideo(src) ? ui.h('div', { class: 'play', html: ui.ICONS.PLAY }) : null
            )
          )
        )
      : null;
    const when = Date.parse(it.postedAt);
    const tsFallback = it.seenAt || it.bookmarkedAt || Date.now();

    const body = ui.h(
      'div',
      { class: 'body' },
      it.context ? ui.h('div', { class: 'ctx', html: ui.svg(ui.ICONS.REPOST_PATH) }, it.context) : null,
      ui.h(
        'div',
        { class: 'meta' },
        ui.h('span', { class: 'name', dir: 'auto', text: it.name }),
        ui.h('span', { class: 'handle', text: `@${it.handle}` }),
        ui.h('span', { class: 'ago', text: `· ${posted(Number.isNaN(when) ? tsFallback : when)}` })
      ),
      it.text ? ui.h('div', { class: 'text', dir: 'auto', text: it.text }) : null,
      it.quote
        ? ui.h(
            'div',
            { class: 'quote' },
            it.quote.name ? ui.h('b', { dir: 'auto', text: it.quote.name }) : null,
            ui.h('span', { dir: 'auto', text: it.quote.text })
          )
        : null,
      media,
      withManage && (it.tags?.length || it.ai?.tags?.length)
        ? ui.h(
            'div',
            { class: 'pills' },
            ...(it.tags || []).map((tg) => ui.h('span', { class: 'pill tag', text: `#${tg}` })),
            ...(it.ai?.tags || []).map((tg) =>
              ui.h('span', { class: 'pill ai', title: t('aiTagged'), text: `✦ #${tg}` })
            )
          )
        : null,
      withManage && it.note ? ui.h('div', { class: 'note-box', dir: 'auto', text: it.note }) : null,
      withManage && it.ai?.summary
        ? ui.h('div', {
            class: 'note-box ai-note',
            dir: 'auto',
            title: t('aiTagged'),
            text: `✦ ${it.ai.summary}`,
          })
        : null
    );

    const anchor = ui.h('a', { class: 'card', href: it.url, target: '_blank', rel: 'noopener' }, avatarEl(it), body);
    if (!withManage) return anchor;

    const wrap = ui.h('div', { class: 'card-wrap', 'data-id': it.id });
    if (selectMode) {
      const row = ui.h('div', { style: 'display:flex;align-items:flex-start;padding-left:12px;' },
        ui.h('input', {
          class: 'sel-box',
          type: 'checkbox',
          'data-sel': it.id,
          checked: selectedIds.has(it.id),
          'aria-label': t('selectItem', it.name || it.handle),
        }),
        anchor
      );
      anchor.style.flex = '1';
      anchor.style.paddingLeft = '8px';
      wrap.append(row);
    } else {
      wrap.append(anchor);
    }

    const armed = armedSingleId === it.id;
    wrap.append(
      ui.h(
        'div',
        { class: 'card-actions' },
        ui.h('button', { class: 'tbtn', 'data-edit': it.id, text: t('editMeta') }),
        ui.h('button', {
          class: `tbtn danger ${armed ? 'armed' : ''}`,
          'data-single': it.id,
          text: armed ? t('confirmAction') : t('unbookmark'),
        })
      )
    );

    if (editingId === it.id) {
      wrap.append(renderMetaEditor(it.id, it.tags || [], it.note || ''));
    }
    return wrap;
  }

  function followingCard(u) {
    const key = storeMod.keyOfHandle(u.handle);
    const pills = [];
    if (u.followsYou === true) pills.push(ui.h('span', { class: 'pill mutual', text: t('followsYou') }));
    if (u.lastSeenInHomeAt) {
      pills.push(ui.h('span', { class: 'pill', text: `${t('seenInHome')} · ${posted(u.lastSeenInHomeAt)}` }));
    } else {
      pills.push(ui.h('span', { class: 'pill', text: t('neverSeenInHome') }));
    }
    for (const tg of u.tags || []) pills.push(ui.h('span', { class: 'pill tag', text: `#${tg}` }));
    for (const tg of u.ai?.tags || []) {
      pills.push(ui.h('span', { class: 'pill ai', title: t('aiTagged'), text: `✦ #${tg}` }));
    }

    const anchor = ui.h(
      'a',
      { class: 'card', href: `https://x.com/${encodeURIComponent(u.handle)}`, target: '_blank', rel: 'noopener' },
      avatarEl(u),
      ui.h(
        'div',
        { class: 'body' },
        ui.h(
          'div',
          { class: 'meta' },
          ui.h('span', { class: 'name', dir: 'auto', text: u.name || u.handle }),
          ui.h('span', { class: 'handle', text: `@${u.handle}` })
        ),
        u.bio ? ui.h('div', { class: 'text', dir: 'auto', text: u.bio }) : null,
        pills.length ? ui.h('div', { class: 'pills' }, ...pills) : null,
        u.note ? ui.h('div', { class: 'note-box', dir: 'auto', text: u.note }) : null,
        u.ai?.summary
          ? ui.h('div', {
              class: 'note-box ai-note',
              dir: 'auto',
              title: t('aiTagged'),
              text: `✦ ${u.ai.summary}`,
            })
          : null
      )
    );

    const wrap = ui.h('div', { class: 'card-wrap', 'data-id': key });
    if (selectMode) {
      const row = ui.h('div', { style: 'display:flex;align-items:flex-start;padding-left:12px;' },
        ui.h('input', {
          class: 'sel-box',
          type: 'checkbox',
          'data-sel': key,
          checked: selectedIds.has(key),
          'aria-label': t('selectItem', u.name || u.handle),
        }),
        anchor
      );
      anchor.style.flex = '1';
      anchor.style.paddingLeft = '8px';
      wrap.append(row);
    } else {
      wrap.append(anchor);
    }

    const armed = armedSingleId === key;
    wrap.append(
      ui.h(
        'div',
        { class: 'card-actions' },
        ui.h('button', { class: 'tbtn', 'data-edit': key, text: t('editMeta') }),
        ui.h('button', {
          class: `tbtn danger ${armed ? 'armed' : ''}`,
          'data-single': key,
          text: armed ? t('confirmAction') : t('unfollow'),
        })
      )
    );

    if (editingId === key) {
      wrap.append(renderMetaEditor(key, u.tags || [], u.note || ''));
    }
    return wrap;
  }

  function renderMetaEditor(id, tags, note) {
    return ui.h(
      'div',
      { class: 'meta-editor', 'data-editor-for': id },
      ui.h('input', {
        class: 'ed-tags',
        type: 'text',
        placeholder: t('tagsPlaceholder'),
        value: (tags || []).join(', '),
      }),
      ui.h('textarea', {
        class: 'ed-note',
        rows: '2',
        placeholder: t('notePlaceholder'),
        text: note || '',
      }),
      ui.h(
        'div',
        { class: 'ed-row' },
        ui.h('button', { class: 'tbtn', 'data-ed-cancel': id, text: t('cancelSelect') }),
        ui.h('button', { class: 'tbtn primary', 'data-ed-save': id, text: t('save') })
      )
    );
  }

  function render() {
    const q = search.value.trim();
    const frag = document.createDocumentFragment();

    if (activeTab === 'rewind') {
      shown = store.sortedHistory();
      if (filter !== 'all') {
        const fn = REWIND_FILTERS.find(([f]) => f === filter)?.[2];
        if (fn) shown = shown.filter(fn);
      }
      const nq = shared.norm(q);
      if (nq) {
        shown = shown.filter((i) =>
          shared
            .norm(
              `${i.name}\n${i.handle}\n${i.text}\n${i.context}\n${
                i.quote ? `${i.quote.name}\n${i.quote.text}` : ''
              }${ocrOn ? (i.media || []).map((src) => `\n${ocr[src] || ''}`).join('') : ''}`
            )
            .includes(nq)
        );
      }
      count.textContent = shown.length ? String(shown.length) : '';
      let last = 0;
      for (const it of shown.slice(0, pages * PAGE)) {
        if (!last || last - it.seenAt > SESSION_GAP) {
          frag.append(ui.h('div', { class: 'sep', text: sessionLabel(it.seenAt) }));
        }
        last = it.seenAt;
        frag.append(tweetCard(it, false));
      }
      if (!shown.length) {
        frag.append(
          ui.h(
            'div',
            { class: 'note', html: store.history.size ? ui.ICONS.SEARCH.replace(' class="lead"', '') : ui.ICONS.REWIND },
            ui.h('p', { text: store.history.size ? t('noMatch') : t('empty') }),
            store.history.size && filter !== 'all' ? ui.h('button', { class: 'reset', text: t('showAll') }) : null
          )
        );
      }
    } else if (activeTab === 'bookmarks') {
      shown = store.filterBookmarks({ query: q, filter, tag: activeTag, ocr, ocrOn });
      count.textContent = shown.length ? String(shown.length) : '';
      for (const it of shown.slice(0, pages * PAGE)) {
        frag.append(tweetCard(it, true));
      }
      if (!shown.length) {
        frag.append(
          ui.h(
            'div',
            { class: 'note', html: store.bookmarks.size ? ui.ICONS.SEARCH.replace(' class="lead"', '') : ui.ICONS.BOOKMARK },
            ui.h('p', { text: store.bookmarks.size ? t('noMatch') : t('emptyBookmarks') }),
            store.bookmarks.size && (filter !== 'all' || activeTag)
              ? ui.h('button', { class: 'reset', text: t('showAll') })
              : ui.h('a', { class: 'nav-btn', href: 'https://x.com/i/bookmarks', text: t('openBookmarksPage') })
          )
        );
      }
    } else {
      shown = store.filterFollowing({ query: q, filter, tag: activeTag });
      count.textContent = shown.length ? String(shown.length) : '';
      for (const u of shown.slice(0, pages * PAGE)) {
        frag.append(followingCard(u));
      }
      if (!shown.length) {
        frag.append(
          ui.h(
            'div',
            { class: 'note', html: store.following.size ? ui.ICONS.SEARCH.replace(' class="lead"', '') : ui.ICONS.USERS },
            ui.h('p', { text: store.following.size ? t('noMatch') : t('emptyFollowing') }),
            store.following.size && (filter !== 'all' || activeTag)
              ? ui.h('button', { class: 'reset', text: t('showAll') })
              : null
          )
        );
      }
    }

    const top = list.scrollTop;
    const before = list.scrollHeight;
    const focus = captureFocus(list);
    list.replaceChildren(frag);
    restoreFocus(focus, list);
    if (top > 0 && activeTab === 'rewind') list.scrollTop = top + (list.scrollHeight - before);
  }

  let renderTimer = 0;
  function scheduleRender() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => {
      renderTagbar();
      renderToolbar();
      render();
    }, 250);
  }

  function theme() {
    const m = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
    const [r, g, b] = (m || [255, 255, 255]).map(Number);
    host.dataset.theme = r + g + b > 600 ? 'light' : r + g + b < 10 ? 'dark' : 'dim';
  }

  const DOCK = '[data-testid="GrokDrawerHeader"], [data-testid="chat-drawer-main"], [data-testid^="FloatingActionButtons"]';
  const TAB_BAR = '[data-testid="BottomBar"]';
  function isFabRoute() {
    const r = currentRoute();
    return r === 'home' || r === 'bookmarks' || r === 'following';
  }
  function place() {
    let top = Infinity;
    let right = 0;
    for (const el of document.querySelectorAll(DOCK)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.top < 80) continue;
      if (r.top < top) [top, right] = [r.top, r.right];
    }
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    let pos = top === Infinity ? ['20px', '20px'] : [`${Math.round(vw - right)}px`, `${Math.round(vh - top + 12)}px`];
    if (top === Infinity) {
      const bar = document.querySelector(TAB_BAR)?.getBoundingClientRect();
      if (bar?.height && bar.top > vh / 2) pos = ['16px', `${Math.round(vh - bar.top + 16)}px`];
    }
    if (fab.style.right !== pos[0]) fab.style.right = pos[0];
    if (fab.style.bottom !== pos[1]) fab.style.bottom = pos[1];
  }

  function setOpen(v) {
    open = v;
    if (v) {
      lastFocus = document.activeElement;
      theme();
      pages = 1;
      list.scrollTop = 0;
      const r = currentRoute();
      if (r === 'bookmarks' && activeTab === 'rewind') setTab('bookmarks');
      else if (r === 'following' && activeTab === 'rewind') setTab('following');
      else {
        renderChips();
        renderTagbar();
        renderToolbar();
        render();
      }
      setTimeout(() => {
        if (open) search.focus();
      }, 0);
    } else {
      const el = lastFocus;
      lastFocus = null;
      if (el && el !== host && el.isConnected && typeof el.focus === 'function') el.focus();
      else fab.focus();
    }
    panel.classList.toggle('open', v);
    disarmArmed();
    disarmClear();
  }

  // ------------------------------------------------------------------ events

  fab.addEventListener('click', () => setOpen(!open));
  $('.close').addEventListener('click', () => setOpen(false));
  aiBtn.addEventListener('click', () => openAIOptions());
  addEventListener('pointerdown', (e) => {
    if (open && !e.composedPath().includes(host)) setOpen(false);
  }, true);

  root.querySelector('.tabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab');
    if (!btn || btn.dataset.tab === activeTab) return;
    setTab(btn.dataset.tab);
  });

  root.querySelector('.tabs').addEventListener('keydown', (e) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const tabs = [...root.querySelectorAll('.tab')];
    const i = tabs.indexOf(e.target.closest('.tab'));
    if (i < 0) return;
    e.preventDefault();
    const next =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? tabs.length - 1
          : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  });

  search.addEventListener('input', () => {
    pages = 1;
    list.scrollTop = 0;
    clearSelection();
    render();
  });

  chips.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c || c.dataset.f === filter) return;
    clearSelection();
    setFilter(c.dataset.f, true);
    pages = 1;
    list.scrollTop = 0;
    render();
  });

  tagbar.addEventListener('click', (e) => {
    const c = e.target.closest('.tag-chip');
    if (!c) return;
    clearSelection();
    activeTag = activeTag === c.dataset.tag ? '' : c.dataset.tag;
    pages = 1;
    list.scrollTop = 0;
    renderTagbar();
    render();
  });

  toolbar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'sync') {
      runAutoSync(activeTab === 'following' ? 'Following' : 'Bookmarks');
    } else if (act === 'stop-sync') {
      syncAborted = true;
      syncAbort?.abort();
    } else if (act === 'toggle-select') {
      selectMode = !selectMode;
      selectedIds.clear();
      armedBatch = false;
      renderToolbar();
      render();
    } else if (act === 'select-all') {
      for (const it of shown.slice(0, pages * PAGE)) {
        selectedIds.add(activeTab === 'following' ? storeMod.keyOfHandle(it.handle) : it.id);
      }
      renderToolbar();
      render();
    } else if (act === 'batch-exec') {
      if (!armedBatch) {
        disarmArmed();
        armedBatch = true;
        armedTimer = setTimeout(() => {
          disarmArmed();
          renderToolbar();
        }, 4000);
        renderToolbar();
        return;
      }
      disarmArmed();
      const tasks = [];
      for (const id of selectedIds) {
        if (activeTab === 'bookmarks') {
          const it = store.bookmarks.get(id);
          if (it) tasks.push({ id: it.id, kind: 'unbookmark', label: `@${it.handle}`, payload: { tweetId: it.id } });
        } else {
          const u = store.following.get(id);
          if (u) tasks.push({ id, kind: 'unfollow', label: `@${u.handle}`, payload: { userId: u.userId, handle: u.handle } });
        }
      }
      if (tasks.length) startQueue(tasks);
      renderToolbar();
    } else if (act === 'ai-tags') {
      runAITags();
    } else if (act === 'export-json') {
      const ts = new Date().toISOString().slice(0, 10);
      if (activeTab === 'bookmarks') {
        ui.downloadFile(`rewindxm-bookmarks-${ts}.json`, shared.exportBookmarksJSON(shown), 'application/json');
      } else {
        ui.downloadFile(`rewindxm-following-${ts}.json`, shared.exportFollowingJSON(shown), 'application/json');
      }
    } else if (act === 'export-md') {
      const ts = new Date().toISOString().slice(0, 10);
      if (activeTab === 'bookmarks') {
        ui.downloadFile(`rewindxm-bookmarks-${ts}.md`, shared.exportBookmarksMarkdown(shown), 'text/markdown');
      } else {
        ui.downloadFile(`rewindxm-following-${ts}.md`, shared.exportFollowingMarkdown(shown), 'text/markdown');
      }
    }
  });

  banner.querySelector('.sb-stop').addEventListener('click', (e) => {
    const mode = e.currentTarget.dataset.stop;
    if (mode === 'sync') {
      syncAborted = true;
      syncAbort?.abort();
    } else if (mode === 'queue') {
      stopQueue();
    } else if (mode === 'ai') {
      stopAI();
    }
  });

  ocrBtn.addEventListener('click', () => {
    if (!alive()) return;
    if (ocrOn && ocrState?.phase === 'error') {
      ocrOn = false;
      ocrState = null;
      showOcr();
      chrome.storage.local.set({ ocrOn: false }).catch(() => {});
      return;
    }
    ocrOn = !ocrOn;
    showOcr();
    chrome.storage.local.set({ ocrOn }).catch(() => {});
    if (search.value.trim()) render();
  });

  list.addEventListener('change', (e) => {
    const cb = e.target.closest('.sel-box');
    if (!cb) return;
    const id = cb.dataset.sel;
    if (cb.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    disarmArmed();
    renderToolbar();
  });

  list.addEventListener('click', (e) => {
    if (e.target.closest('.reset')) {
      search.value = '';
      activeTag = '';
      clearSelection();
      setFilter('all', true);
      renderTagbar();
      render();
      return;
    }
    const editBtn = e.target.closest('[data-edit]');
    if (editBtn) {
      editingId = editingId === editBtn.dataset.edit ? '' : editBtn.dataset.edit;
      render();
      return;
    }
    const cancelEd = e.target.closest('[data-ed-cancel]');
    if (cancelEd) {
      editingId = '';
      render();
      return;
    }
    const saveEd = e.target.closest('[data-ed-save]');
    if (saveEd) {
      const id = saveEd.dataset.edSave;
      const box = list.querySelector(`[data-editor-for="${cssAttr(id)}"]`);
      if (box) {
        const tags = box.querySelector('.ed-tags')?.value || '';
        const note = box.querySelector('.ed-note')?.value || '';
        if (activeTab === 'bookmarks') {
          store.setBookmarkMeta(id, { tags, note });
        } else {
          store.setFollowingMeta(id, { tags, note });
        }
      }
      editingId = '';
      renderTagbar();
      render();
      return;
    }
    const singleBtn = e.target.closest('[data-single]');
    if (singleBtn) {
      const id = singleBtn.dataset.single;
      if (armedSingleId !== id) {
        disarmArmed();
        armedSingleId = id;
        armedTimer = setTimeout(() => {
          armedSingleId = '';
          if (open) render();
        }, 3500);
        render();
        return;
      }
      disarmArmed();
      if (activeTab === 'bookmarks') {
        const it = store.bookmarks.get(id);
        if (it) startQueue([{ id: it.id, kind: 'unbookmark', label: `@${it.handle}`, payload: { tweetId: it.id } }]);
      } else {
        const u = store.following.get(id);
        if (u) startQueue([{ id, kind: 'unfollow', label: `@${u.handle}`, payload: { userId: u.userId, handle: u.handle } }]);
      }
      render();
    }
  });

  list.addEventListener('scroll', () => {
    if (shown.length > pages * PAGE && list.scrollTop + list.clientHeight > list.scrollHeight - 600) {
      pages++;
      render();
    }
  }, { passive: true });

  let clearArmTimer = 0;
  function disarmClear() {
    clearTimeout(clearArmTimer);
    clearBtn.classList.remove('armed');
  }
  clearBtn.addEventListener('click', () => {
    if (!clearBtn.classList.contains('armed')) {
      clearBtn.classList.add('armed');
      clearArmTimer = setTimeout(disarmClear, 3000);
      return;
    }
    disarmClear();
    stopQueue();
    stopAI();
    syncAborted = true;
    syncAbort?.abort();
    if (activeTab === 'bookmarks' || activeTab === 'following') {
      cursors[activeTab] = '';
      saveCursors();
    }
    selectedIds.clear();
    selectMode = false;
    disarmArmed();
    store.clearCollection(activeTab);
    updateTabBadges();
    renderTagbar();
    renderToolbar();
    render();
  });

  for (const type of ['keydown', 'keyup', 'keypress']) {
    root.addEventListener(type, (e) => {
      if (e.key === 'Escape' && type === 'keydown') setOpen(false);
      if (type === 'keydown' && e.key === 'Tab' && open) {
        const focusable = [
          ...root.querySelectorAll(
            'button:not([disabled]):not([tabindex="-1"]), input, textarea, a[href]'
          ),
        ].filter((el) => !el.hidden && el.getClientRects().length);
        if (focusable.length) {
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && root.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && root.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      e.stopPropagation();
    });
  }
  addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') setOpen(false);
  });

  let lastPath = '';
  setInterval(() => {
    if (isFabRoute()) place();
    if (location.pathname === lastPath) return;
    lastPath = location.pathname;
    fab.hidden = !isFabRoute();
    if (isFabRoute()) {
      theme();
      scan();
    }
  }, 500);
  addEventListener('resize', () => isFabRoute() && place(), { passive: true });

  // ------------------------------------------------------------------- start

  chrome.runtime.onMessage.addListener((m) => {
    if (m?.type === 'toggle') setOpen(!open);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.ocrOn) ocrOn = !!changes.ocrOn.newValue;
    if (changes.ocrState) ocrState = changes.ocrState.newValue || null;
    if (changes.ocr) ocr = changes.ocr.newValue || {};
    if (changes.ocrOn || changes.ocrState) showOcr();
    if ((changes.ocr || changes.ocrOn) && open && search.value.trim()) scheduleRender();

    const itemKey = repo.accountKey(ACCOUNT, 'items');
    const bookmarkKey = repo.accountKey(ACCOUNT, 'bookmarks');
    const followingKey = repo.accountKey(ACCOUNT, 'following');
    const cursorStorageKey = repo.cursorKey(ACCOUNT);

    if (changes[itemKey]) {
      const next = Array.isArray(changes[itemKey].newValue) ? changes[itemKey].newValue : [];
      const prev = applyingRemote;
      applyingRemote = true;
      try {
        store.replaceHistorySnapshot(next);
        replayOps('items');
      } finally {
        applyingRemote = prev;
      }
      updateTabBadges();
      if (open && activeTab === 'rewind') scheduleRender();
    }
    if (changes[bookmarkKey]) {
      const next = Array.isArray(changes[bookmarkKey].newValue) ? changes[bookmarkKey].newValue : [];
      const prev = applyingRemote;
      applyingRemote = true;
      try {
        store.replaceBookmarksSnapshot(next);
        replayOps('bookmarks');
      } finally {
        applyingRemote = prev;
      }
      updateTabBadges();
      if (open && activeTab === 'bookmarks') scheduleRender();
    }
    if (changes[followingKey]) {
      const next = Array.isArray(changes[followingKey].newValue) ? changes[followingKey].newValue : [];
      const prev = applyingRemote;
      applyingRemote = true;
      try {
        store.replaceFollowingSnapshot(next);
        replayOps('following');
      } finally {
        applyingRemote = prev;
      }
      updateTabBadges();
      if (open && activeTab === 'following') scheduleRender();
    }
    if (changes.followingTags && ready) {
      followingCatalog = catalogFromStorage(changes.followingTags.newValue);
      pruneFollowingAI();
      renderTagbar();
      if (open) scheduleRender();
      updateTabBadges();
    }
    if (changes[cursorStorageKey]) cursors = changes[cursorStorageKey].newValue || {};
  });

  const itemKey = repo.accountKey(ACCOUNT, 'items');
  const bookmarkKey = repo.accountKey(ACCOUNT, 'bookmarks');
  const followingKey = repo.accountKey(ACCOUNT, 'following');
  const cursorStorageKey = repo.cursorKey(ACCOUNT);
  chrome.storage.local.set({ activeAccount: ACCOUNT }).catch(() => {});

  chrome.storage.local
    .get([
      itemKey,
      bookmarkKey,
      followingKey,
      'items',
      'bookmarks',
      'following',
      'filter',
      'ocr',
      'ocrOn',
      'ocrState',
      'followingSchema',
      'followingTagVersion',
      'followingTags',
      cursorStorageKey,
    ])
    .then((s) => {
      const hasAccount =
        Array.isArray(s[itemKey]) || Array.isArray(s[bookmarkKey]) || Array.isArray(s[followingKey]);
      const items = Array.isArray(s[itemKey]) ? s[itemKey] : Array.isArray(s.items) ? s.items : [];
      const bookmarks = Array.isArray(s[bookmarkKey])
        ? s[bookmarkKey]
        : Array.isArray(s.bookmarks)
          ? s.bookmarks
          : [];
      const following = Array.isArray(s[followingKey])
        ? s[followingKey]
        : Array.isArray(s.following)
          ? s.following
          : [];
      store.mergeHistory(items);
      store.mergeBookmarks(bookmarks);
      store.mergeFollowing(following);
      filter = s.filter || 'all';
      ocr = s.ocr || {};
      ocrOn = !!s.ocrOn;
      ocrState = s.ocrState || null;
      cursors = s[cursorStorageKey] || {};
      ready = true;

      // Older records never stored bioKnown, so force one full Following sync
      // after this upgrade; a saved cursor would otherwise skip their pages.
      if (s.followingSchema !== FOLLOWING_SCHEMA_VERSION) {
        chrome.storage.local
          .set({ followingSchema: FOLLOWING_SCHEMA_VERSION })
          .catch(() => {});
        if (cursors.Following) {
          delete cursors.Following;
          saveCursors();
        }
      }

      // Collapse free-form AI tags from older runs onto the active vocabulary.
      followingCatalog = catalogFromStorage(s.followingTags);
      pruneFollowingAI();
      if (s.followingTagVersion !== FOLLOWING_TAG_VERSION) {
        chrome.storage.local
          .set({ followingTagVersion: FOLLOWING_TAG_VERSION })
          .catch(() => {});
      }

      if (
        !hasAccount &&
        (Array.isArray(s.items) || Array.isArray(s.bookmarks) || Array.isArray(s.following))
      ) {
        chrome.runtime
          .sendMessage({ type: 'repo', op: 'migrate', account: ACCOUNT })
          .catch(() => {});
      }

      renderChips();
      showOcr();
      updateTabBadges();
      document.documentElement.append(host);
      lastPath = location.pathname;
      fab.hidden = !isFabRoute();
      theme();
      place();
      mo.observe(document.body, { childList: true, subtree: true });
      scan();
    });
})();
