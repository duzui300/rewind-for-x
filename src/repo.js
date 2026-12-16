(() => {
  'use strict';

  const PREFIX = 'rw';
  const MAX_HISTORY = 3000;
  const COLLECTIONS = ['items', 'bookmarks', 'following'];

  const keyOfHandle = (handle) => String(handle || '').trim().replace(/^@/, '').toLowerCase();

  function normAccount(uid) {
    const s = String(uid || '').trim();
    return /^\d{1,32}$/.test(s) ? s : 'anon';
  }

  function accountKey(uid, collection) {
    return `${PREFIX}:${normAccount(uid)}:${collection}`;
  }

  function cursorKey(uid) {
    return `${PREFIX}:${normAccount(uid)}:syncCursors`;
  }

  function isCollection(name) {
    return COLLECTIONS.includes(name);
  }

  function legacyKey(collection) {
    return collection;
  }

  function idOf(collection, item) {
    if (!item || typeof item !== 'object') return '';
    if (collection === 'following') return keyOfHandle(item.handle);
    return String(item.id || '');
  }

  function upsert(list, item, collection) {
    const id = idOf(collection, item);
    if (!id) return list;
    const idx = list.findIndex((it) => idOf(collection, it) === id);
    if (idx === -1) return [...list, item];
    const next = list.slice();
    next[idx] = item;
    return next;
  }

  function remove(list, id, collection) {
    const target = collection === 'following' ? keyOfHandle(id) : String(id || '');
    if (!target) return list;
    return list.filter((it) => idOf(collection, it) !== target);
  }

  function trimHistory(list, max = MAX_HISTORY) {
    const arr = [...list].sort((a, b) => (Number(b?.seenAt) || 0) - (Number(a?.seenAt) || 0));
    return arr.length > max ? arr.slice(0, max) : arr;
  }

  function applyOps(list, collection, ops) {
    let out = Array.isArray(list) ? [...list] : [];
    for (const op of ops || []) {
      if (!op || typeof op !== 'object') continue;
      if (op.op === 'clear') out = [];
      else if (op.op === 'upsert' && op.item) out = upsert(out, op.item, collection);
      else if (op.op === 'remove' && op.id != null) out = remove(out, op.id, collection);
      else if (op.op === 'clearAI' && op.id != null) {
        const target = collection === 'following' ? keyOfHandle(op.id) : String(op.id || '');
        if (!target) continue;
        out = out.map((it) => {
          if (
            !it ||
            idOf(collection, it) !== target ||
            !Object.prototype.hasOwnProperty.call(it, 'ai')
          ) {
            return it;
          }
          const next = { ...it };
          delete next.ai;
          return next;
        });
      }
    }
    return collection === 'items' ? trimHistory(out) : out;
  }

  function normalize(collection, list) {
    let out = [];
    for (const item of Array.isArray(list) ? list : []) out = upsert(out, item, collection);
    return collection === 'items' ? trimHistory(out) : out;
  }

  function mergeLegacy(primary, legacy, collection) {
    let out = normalize(collection, primary);
    for (const item of Array.isArray(legacy) ? legacy : []) out = upsert(out, item, collection);
    return collection === 'items' ? trimHistory(out) : out;
  }

  const api = {
    PREFIX,
    MAX_HISTORY,
    COLLECTIONS,
    keyOfHandle,
    normAccount,
    accountKey,
    cursorKey,
    isCollection,
    legacyKey,
    idOf,
    trimHistory,
    applyOps,
    normalize,
    mergeLegacy,
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { repo: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
