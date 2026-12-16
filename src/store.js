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

  const MAX_AI_TAGS = 4;
  const MAX_AI_TAG_LEN = 24;
  const MAX_AI_SUMMARY = 180;

  // Snapshots and other tabs are a storage boundary, so normalize AI data here too.
  function normalizeAI(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const tags = [];
    const seen = new Set();
    for (const value of shared.parseTags(raw.tags)) {
      const tag = value
        .replace(/<[^>]*>/g, ' ')
        .replace(/\s+/g, ' ')
        .slice(0, MAX_AI_TAG_LEN)
        .trim();
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
      if (tags.length >= MAX_AI_TAGS) break;
    }
    const summary = String(raw.summary == null ? '' : raw.summary)
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_AI_SUMMARY)
      .trim();
    if (!tags.length && !summary) return null;
    const at = Number(raw.at);
    return { tags, summary, at: Number.isFinite(at) && at > 0 ? at : Date.now() };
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
        const incomingAI = normalizeAI(data.ai);
        if (incomingAI) next.ai = incomingAI;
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
      const ai = normalizeAI(data.ai);
      if (ai) item.ai = ai;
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
          const ai = normalizeAI(it.ai);
          if (ai) item.ai = ai;
          else delete item.ai;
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
          if (!prev.ai) {
            const ai = normalizeAI(it.ai);
            if (ai) next.ai = ai;
          }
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

    function setBookmarkAI(id, ai) {
      const key = String(id || '');
      const prev = bookmarks.get(key);
      if (!prev) return false;
      const normalized = normalizeAI(ai);
      if (!normalized) return false;
      const next = { ...prev, ai: normalized };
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
      // A payload that carried the bio field wins, even when the bio is empty:
      // that is how stale "Click to Follow" text gets cleared. A payload that
      // omitted the bio keeps the last known value. bioKnown is the authority:
      // text without it may be stale and does not count as loaded for AI tags.
      const incomingBioKnown = user.bioKnown === true;
      const nextBioKnown = incomingBioKnown || Boolean(prev?.bioKnown);
      const nextBio =
        incomingBioKnown || (typeof user.bio === 'string' && user.bio !== '')
          ? String(user.bio || '')
          : prev?.bio || '';
      const next = {
        userId: String(user.userId || prev?.userId || ''),
        handle: user.handle.replace(/^@/, ''),
        name: user.name || prev?.name || user.handle,
        avatar: user.avatar || prev?.avatar || '',
        bio: nextBio,
        bioKnown: nextBioKnown,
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
      if (prev?.ai) next.ai = prev.ai;
      if (!next.ai) {
        const incomingAI = normalizeAI(user.ai);
        if (incomingAI) next.ai = incomingAI;
      }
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

    function setFollowingAI(handle, ai) {
      const k = keyOfHandle(handle);
      const prev = following.get(k);
      if (!prev) return false;
      const normalized = normalizeAI(ai);
      if (!normalized) return false;
      const next = { ...prev, ai: normalized };
      if (JSON.stringify(next) === JSON.stringify(prev)) return false;
      following.set(k, next);
      emit('following', 'upsert', { item: { ...next } });
      return true;
    }

    function clearFollowingAI(handle) {
      const k = keyOfHandle(handle);
      const prev = following.get(k);
      if (!prev || !prev.ai) return false;
      const next = { ...prev };
      delete next.ai;
      following.set(k, next);
      emit('following', 'clearAI', { id: k });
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
        const userTags = new Set(it.tags || []);
        const all = new Set([...userTags, ...(it.ai?.tags || [])]);
        for (const tag of all) {
          const entry = counts.get(tag) || { count: 0, user: false };
          entry.count++;
          if (userTags.has(tag)) entry.user = true;
          counts.set(tag, entry);
        }
      }
      return [...counts.entries()]
        .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
        .map(([tag, entry]) => ({ tag, count: entry.count, ai: !entry.user }));
    }

    function filterBookmarks({ query = '', filter = 'all', tag = '', ocr = {}, ocrOn = false } = {}) {
      let list = sortedBookmarks();
      if (filter === 'images') list = list.filter((i) => (i.media || []).some(shared.isImage));
      else if (filter === 'videos') list = list.filter((i) => (i.media || []).some(shared.isVideo));
      else if (filter === 'quotes') list = list.filter((i) => !!i.quote);
      else if (filter === 'tagged') list = list.filter((i) => (i.tags?.length || 0) > 0);
      else if (filter === 'noted') list = list.filter((i) => !!i.note);
      if (tag) {
        list = list.filter(
          (i) => (i.tags || []).includes(tag) || (i.ai?.tags || []).includes(tag)
        );
      }
      const q = shared.norm(query.trim());
      if (q) {
        list = list.filter((i) => {
          const ocrText = ocrOn ? (i.media || []).map((src) => `\n${ocr[src] || ''}`).join('') : '';
          return shared
            .norm(
              `${i.name}\n${i.handle}\n${i.text}\n${i.note || ''}\n${(i.tags || []).join(' ')}\n${
                (i.ai?.tags || []).join(' ')
              }\n${i.ai?.summary || ''}\n${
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
      if (tag) {
        list = list.filter(
          (u) => (u.tags || []).includes(tag) || (u.ai?.tags || []).includes(tag)
        );
      }
      const q = shared.norm(query.trim());
      if (q) {
        list = list.filter((u) =>
          shared
            .norm(
              `${u.name}\n${u.handle}\n${u.bio}\n${u.note || ''}\n${(u.tags || []).join(' ')}\n${
                (u.ai?.tags || []).join(' ')
              }\n${u.ai?.summary || ''}`
            )
            .includes(q)
        );
      }
      return list;
    }

    function replaceBookmarksSnapshot(list) {
      bookmarks.clear();
      for (const it of list || []) {
        if (!it?.id) continue;
        const item = {
          ...it,
          media: Array.isArray(it.media) ? [...it.media] : [],
          tags: shared.parseTags(it.tags),
          note: String(it.note || ''),
          bookmarkedAt: it.bookmarkedAt || Date.now(),
        };
        const ai = normalizeAI(it.ai);
        if (ai) item.ai = ai;
        else delete item.ai;
        bookmarks.set(it.id, item);
      }
      return true;
    }

    function replaceFollowingSnapshot(list) {
      following.clear();
      for (const u of list || []) {
        const k = keyOfHandle(u?.handle);
        if (!k) continue;
        const item = {
          ...u,
          handle: u.handle.replace(/^@/, ''),
          tags: shared.parseTags(u.tags),
          note: String(u.note || ''),
          syncedAt: u.syncedAt || Date.now(),
        };
        const ai = normalizeAI(u.ai);
        if (ai) item.ai = ai;
        else delete item.ai;
        following.set(k, item);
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
      setBookmarkAI,
      sortedBookmarks,
      upsertFollowing,
      mergeFollowing,
      replaceFollowingSnapshot,
      removeFollowing,
      setFollowingMeta,
      setFollowingAI,
      clearFollowingAI,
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
