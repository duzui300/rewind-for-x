(() => {
  'use strict';

  const shared =
    (typeof globalThis !== 'undefined' && globalThis.RewindXM?.shared) ||
    (typeof require === 'function' ? require('./shared.js') : null);

  const MAX_HISTORY = 3000;
  const INACTIVE_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

  function keyOfHandle(handle) {
    return String(handle || '').trim().replace(/^@/, '').toLowerCase();
  }

  function createStore({ onChange = () => {} } = {}) {
    const history = new Map();
    const bookmarks = new Map();
    const following = new Map();

    function emit(collection, op, data = {}) {
      try {
        onChange({ collection, op, ...data });
      } catch {}
    }

    function touchSeenInHome(handle, seenAt, countSighting = false) {
      const k = keyOfHandle(handle);
      if (!k) return false;
      const u = following.get(k);
      if (!u) return false;
      const ts = Number(seenAt) || Date.now();
      let changed = false;
      if (!u.lastSeenInHomeAt || ts > u.lastSeenInHomeAt) {
        u.lastSeenInHomeAt = ts;
        changed = true;
      }
      if (countSighting) {
        u.homeSightings = (u.homeSightings || 0) + 1;
        changed = true;
      }
      if (changed) emit('following', 'upsert', { item: { ...u } });
      return changed;
    }

    function upsertHistory(data, now = Date.now()) {
      if (!data?.id) return false;
      const prev = history.get(data.id);
      const isNew = !prev;
      let changed = false;
      if (prev) {
        const next = { ...prev };
        for (const [k, v] of Object.entries(data)) {
          if (Array.isArray(v) ? v.length > (prev[k]?.length || 0) : v && !prev[k]) next[k] = v;
        }
        if (JSON.stringify(next) !== JSON.stringify(prev)) {
          history.set(data.id, next);
          changed = true;
          emit('items', 'upsert', { item: { ...next } });
        }
      } else {
        const item = { ...data, seenAt: data.seenAt || now };
        history.set(data.id, item);
        changed = true;
        emit('items', 'upsert', { item: { ...item } });
      }
      const touched = touchSeenInHome(data.handle, data.seenAt || now, isNew);
      return changed || touched;
    }

    function mergeHistory(list) {
      let changed = false;
      for (const it of list || []) {
        if (!it?.id) continue;
        const prev = history.get(it.id);
        if (!prev) {
          history.set(it.id, it);
          changed = true;
          emit('items', 'upsert', { item: { ...it } });
        } else if (it.seenAt < prev.seenAt) {
          prev.seenAt = it.seenAt;
          changed = true;
          emit('items', 'upsert', { item: { ...prev } });
        }
        touchSeenInHome(it.handle, it.seenAt, false);
      }
      return changed;
    }

    function replaceHistorySnapshot(list) {
      history.clear();
      for (const it of list || []) {
        if (!it?.id) continue;
        history.set(it.id, { ...it, seenAt: it.seenAt || Date.now() });
      }
    }

    function sortedHistory() {
      const arr = [...history.values()].sort((a, b) => b.seenAt - a.seenAt);
      if (arr.length > MAX_HISTORY) {
        const trimmed = arr.slice(0, MAX_HISTORY);
        history.clear();
        for (const it of trimmed) history.set(it.id, it);
        return trimmed;
      }
      return arr;
    }

    function upsertBookmark(data, now = Date.now()) {
      if (!data?.id) return false;
      const prev = bookmarks.get(data.id);
      if (prev) {
        const next = {
          ...prev,
          name: data.name || prev.name,
          handle: data.handle || prev.handle,
          url: data.url || prev.url,
          avatar: data.avatar || prev.avatar,
          text: data.text && data.text.length >= (prev.text || '').length ? data.text : prev.text,
          quote: data.quote || prev.quote,
          media: (data.media?.length || 0) >= (prev.media?.length || 0) ? (data.media || []) : prev.media,
          context: data.context || prev.context,
          postedAt: data.postedAt || prev.postedAt,
          tags: prev.tags || [],
          note: prev.note || '',
          bookmarkedAt: prev.bookmarkedAt || data.bookmarkedAt || now,
        };
        if (JSON.stringify(next) === JSON.stringify(prev)) return false;
        bookmarks.set(data.id, next);
        emit('bookmarks', 'upsert', { item: { ...next } });
        return true;
      }
      const item = {
        id: data.id,
        url: data.url || `https://x.com/${data.handle}/status/${data.id}`,
        handle: data.handle || '',
        name: data.name || data.handle || '',
        avatar: data.avatar || '',
        text: data.text || '',
        quote: data.quote || null,
        media: Array.isArray(data.media) ? [...data.media] : [],
        context: data.context || '',
        postedAt: data.postedAt || '',
        bookmarkedAt: data.bookmarkedAt || now,
        tags: shared.parseTags(data.tags),
        note: String(data.note || ''),
      };
      bookmarks.set(data.id, item);
      emit('bookmarks', 'upsert', { item: { ...item } });
      return true;
    }

    function mergeBookmarks(list) {
      let changed = false;
      for (const it of list || []) {
        if (!it?.id) continue;
        const prev = bookmarks.get(it.id);
        if (!prev) {
          const item = {
            ...it,
            media: Array.isArray(it.media) ? it.media : [],
            tags: shared.parseTags(it.tags),
            note: String(it.note || ''),
            bookmarkedAt: it.bookmarkedAt || Date.now(),
          };
          bookmarks.set(it.id, item);
          emit('bookmarks', 'upsert', { item: { ...item } });
          changed = true;
        } else {
          const mergedTags = shared.parseTags([...(prev.tags || []), ...(it.tags || [])]);
          const next = {
            ...prev,
            text: (it.text || '').length > (prev.text || '').length ? it.text : prev.text,
            media: (it.media?.length || 0) > (prev.media?.length || 0) ? it.media : prev.media,
            tags: mergedTags,
            note: prev.note || it.note || '',
          };
          if (JSON.stringify(next) !== JSON.stringify(prev)) {
            bookmarks.set(it.id, next);
            emit('bookmarks', 'upsert', { item: { ...next } });
            changed = true;
          }
        }
      }
      return changed;
    }

    function removeBookmark(id) {
      const key = String(id || '');
      const deleted = bookmarks.delete(key);
      if (deleted) emit('bookmarks', 'remove', { id: key });
      return deleted;
    }

    function setBookmarkMeta(id, { tags, note }) {
      const key = String(id || '');
      const prev = bookmarks.get(key);
      if (!prev) return false;
      const next = {
        ...prev,
        tags: tags !== undefined ? shared.parseTags(tags) : prev.tags || [],
        note: note !== undefined ? String(note).trim() : prev.note || '',
      };
      if (JSON.stringify(next) === JSON.stringify(prev)) return false;
      bookmarks.set(prev.id, next);
      emit('bookmarks', 'upsert', { item: { ...next } });
      return true;
    }

    function sortedBookmarks() {
      return [...bookmarks.values()].sort((a, b) => (b.bookmarkedAt || 0) - (a.bookmarkedAt || 0));
    }

    function upsertFollowing(user, now = Date.now()) {
      const k = keyOfHandle(user?.handle);
      if (!k) return false;
      const prev = following.get(k);
      let homeLastSeen = Math.max(
        Number(prev?.lastSeenInHomeAt) || 0,
        Number(user.lastSeenInHomeAt) || 0
      );
      let homeSightings = Math.max(
        Number(prev?.homeSightings) || 0,
        Number(user.homeSightings) || 0
      );
      if (!homeLastSeen) {
        for (const hItem of history.values()) {
          if (keyOfHandle(hItem.handle) === k) {
            homeSightings++;
            if (hItem.seenAt > homeLastSeen) homeLastSeen = hItem.seenAt;
          }
        }
      }
      const next = {
        userId: String(user.userId || prev?.userId || ''),
        handle: user.handle.replace(/^@/, ''),
        name: user.name || prev?.name || user.handle,
        avatar: user.avatar || prev?.avatar || '',
        bio: user.bio !== undefined && user.bio !== '' ? user.bio : prev?.bio || '',
        followsYou:
          typeof user.followsYou === 'boolean'
            ? user.followsYou
            : typeof prev?.followsYou === 'boolean'
              ? prev.followsYou
              : null,
        followersCount:
          typeof user.followersCount === 'number'
            ? user.followersCount
            : prev?.followersCount ?? null,
        followingCount:
          typeof user.followingCount === 'number'
            ? user.followingCount
            : prev?.followingCount ?? null,
        statusesCount:
          typeof user.statusesCount === 'number'
            ? user.statusesCount
            : prev?.statusesCount ?? null,
        verified: Boolean(user.verified ?? prev?.verified),
        tags: prev?.tags || shared.parseTags(user.tags),
        note: prev?.note || String(user.note || ''),
        syncedAt: user.syncedAt || prev?.syncedAt || now,
        lastSeenInHomeAt: homeLastSeen,
        homeSightings,
      };
      if (prev && JSON.stringify(next) === JSON.stringify(prev)) return false;
      following.set(k, next);
      emit('following', 'upsert', { item: { ...next } });
      return true;
    }

    function mergeFollowing(list) {
      let changed = false;
      for (const u of list || []) {
        if (upsertFollowing(u, u.syncedAt || Date.now())) changed = true;
      }
      return changed;
    }

    function removeFollowing(handleOrUserId) {
      const raw = String(handleOrUserId || '').trim();
      if (!raw) return false;
      const k = keyOfHandle(raw);
      if (following.delete(k)) {
        emit('following', 'remove', { id: k });
        return true;
      }
      for (const [hk, u] of following.entries()) {
        if (u.userId && u.userId === raw) {
          following.delete(hk);
          emit('following', 'remove', { id: hk });
          return true;
        }
      }
      return false;
    }

    function setFollowingMeta(handle, { tags, note }) {
      const k = keyOfHandle(handle);
      const prev = following.get(k);
      if (!prev) return false;
      const next = {
        ...prev,
        tags: tags !== undefined ? shared.parseTags(tags) : prev.tags || [],
        note: note !== undefined ? String(note).trim() : prev.note || '',
      };
      if (JSON.stringify(next) === JSON.stringify(prev)) return false;
      following.set(k, next);
      emit('following', 'upsert', { item: { ...next } });
      return true;
    }

    function sortedFollowing() {
      return [...following.values()].sort((a, b) => {
        const diff = (b.syncedAt || 0) - (a.syncedAt || 0);
        return diff !== 0 ? diff : a.handle.localeCompare(b.handle);
      });
    }

    function allTags(collection) {
      const map = collection === 'following' ? following : bookmarks;
      const counts = new Map();
      for (const it of map.values()) {
        for (const tag of it.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
      }
      return [...counts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([tag, count]) => ({ tag, count }));
    }

    function filterBookmarks({ query = '', filter = 'all', tag = '', ocr = {}, ocrOn = false } = {}) {
      let list = sortedBookmarks();
      if (filter === 'images') list = list.filter((i) => (i.media || []).some(shared.isImage));
      else if (filter === 'videos') list = list.filter((i) => (i.media || []).some(shared.isVideo));
      else if (filter === 'quotes') list = list.filter((i) => !!i.quote);
      else if (filter === 'tagged') list = list.filter((i) => (i.tags?.length || 0) > 0);
      else if (filter === 'noted') list = list.filter((i) => !!i.note);
      if (tag) list = list.filter((i) => (i.tags || []).includes(tag));
      const q = shared.norm(query.trim());
      if (q) {
        list = list.filter((i) => {
          const ocrText = ocrOn ? (i.media || []).map((src) => `\n${ocr[src] || ''}`).join('') : '';
          return shared
            .norm(
              `${i.name}\n${i.handle}\n${i.text}\n${i.note || ''}\n${(i.tags || []).join(' ')}\n${
                i.quote ? `${i.quote.name}\n${i.quote.text}` : ''
              }${ocrText}`
            )
            .includes(q);
        });
      }
      return list;
    }

    function filterFollowing({ query = '', filter = 'all', tag = '', now = Date.now() } = {}) {
      let list = sortedFollowing();
      if (filter === 'mutual') list = list.filter((u) => u.followsYou === true);
      else if (filter === 'not_mutual') list = list.filter((u) => u.followsYou === false);
      else if (filter === 'inactive') {
        list = list.filter(
          (u) => !u.lastSeenInHomeAt || now - u.lastSeenInHomeAt >= INACTIVE_DAYS_MS
        );
      } else if (filter === 'tagged') list = list.filter((u) => (u.tags?.length || 0) > 0);
      else if (filter === 'noted') list = list.filter((u) => !!u.note);
      if (tag) list = list.filter((u) => (u.tags || []).includes(tag));
      const q = shared.norm(query.trim());
      if (q) {
        list = list.filter((u) =>
          shared
            .norm(`${u.name}\n${u.handle}\n${u.bio}\n${u.note || ''}\n${(u.tags || []).join(' ')}`)
            .includes(q)
        );
      }
      return list;
    }

    function replaceBookmarksSnapshot(list) {
      bookmarks.clear();
      for (const it of list || []) {
        if (!it?.id) continue;
        bookmarks.set(it.id, {
          ...it,
          media: Array.isArray(it.media) ? [...it.media] : [],
          tags: shared.parseTags(it.tags),
          note: String(it.note || ''),
          bookmarkedAt: it.bookmarkedAt || Date.now(),
        });
      }
      return true;
    }

    function replaceFollowingSnapshot(list) {
      following.clear();
      for (const u of list || []) {
        const k = keyOfHandle(u?.handle);
        if (!k) continue;
        following.set(k, {
          ...u,
          handle: u.handle.replace(/^@/, ''),
          tags: shared.parseTags(u.tags),
          note: String(u.note || ''),
          syncedAt: u.syncedAt || Date.now(),
        });
      }
      return true;
    }

    function clearCollection(name) {
      if (name === 'bookmarks') bookmarks.clear();
      else if (name === 'following') following.clear();
      else history.clear();
      emit(name === 'bookmarks' || name === 'following' ? name : 'items', 'clear');
    }

    return {
      history,
      bookmarks,
      following,
      upsertHistory,
      mergeHistory,
      replaceHistorySnapshot,
      sortedHistory,
      upsertBookmark,
      mergeBookmarks,
      replaceBookmarksSnapshot,
      removeBookmark,
      setBookmarkMeta,
      sortedBookmarks,
      upsertFollowing,
      mergeFollowing,
      replaceFollowingSnapshot,
      removeFollowing,
      setFollowingMeta,
      sortedFollowing,
      touchSeenInHome,
      allTags,
      filterBookmarks,
      filterFollowing,
      clearCollection,
      MAX_HISTORY,
    };
  }

  const api = { createStore, MAX_HISTORY, INACTIVE_DAYS_MS, keyOfHandle };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { store: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
