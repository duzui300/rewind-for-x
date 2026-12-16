// Toolbar icon (or Alt+Shift+R): toggle the drawer on an x.com tab; anywhere
// else, or on an x.com tab opened before the extension was installed, open
// the home timeline.
if (typeof importScripts === 'function') importScripts('src/shared.js', 'src/repo.js', 'src/ai.js');
const repo =
  (typeof globalThis !== 'undefined' && globalThis.RewindXM?.repo) ||
  (typeof require === 'function' ? require('./src/repo.js') : null);
const ai =
  (typeof globalThis !== 'undefined' && globalThis.RewindXM?.ai) ||
  (typeof require === 'function' ? require('./src/ai.js') : null);

if (typeof chrome !== 'undefined' && chrome.action) {
  chrome.action.onClicked.addListener(async (tab) => {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
    } catch {
      chrome.tabs.create({ url: 'https://x.com/home' });
    }
  });
}

// ------------------------------------------------------------ text in images
//
// With "ocrOn" set, every image of a recorded post (bookmarks first, then
// history) is read once by ocr/offscreen.js, and its text kept in "ocr"
// (src -> text) for drawer search.

const OCR_DOC = 'ocr/offscreen.html';
const FLUSH_EVERY = 3;

const writeChains = new Map();

function chain(key, fn) {
  const prev = writeChains.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  writeChains.set(key, next.catch(() => {}));
  return next;
}

async function migrateAccount(account) {
  for (const collection of repo.COLLECTIONS) {
    const target = repo.accountKey(account, collection);
    const legacy = repo.legacyKey(collection);
    await chain(`${account}:${collection}`, async () => {
      const got = await chrome.storage.local.get([target, legacy]);
      const hasTarget = Array.isArray(got[target]);
      const hasLegacy = Array.isArray(got[legacy]);
      if (!hasTarget && !hasLegacy) return;
      const next = repo.mergeLegacy(
        hasTarget ? got[target] : [],
        hasLegacy ? got[legacy] : [],
        collection
      );
      await chrome.storage.local.set({ [target]: next });
      if (hasLegacy) await chrome.storage.local.remove(legacy);
    });
  }
}

async function applyRepoMessage(m) {
  if (!repo) throw new Error('storage repo unavailable');
  const account = repo.normAccount(m.account);
  if (m.op === 'migrate') {
    await migrateAccount(account);
    return;
  }
  if (!repo.isCollection(m.collection)) throw new Error('unknown collection');
  const ops = Array.isArray(m.ops) ? m.ops : [];
  if (!ops.length) return;
  const key = repo.accountKey(account, m.collection);
  await chain(`${account}:${m.collection}`, async () => {
    const got = await chrome.storage.local.get(key);
    const next = repo.applyOps(got[key], m.collection, ops);
    await chrome.storage.local.set({ [key]: next });
  });
}

function computeOcrPlan(items = [], bookmarks = [], ocr = {}) {
  const keep = new Set();
  const todo = [];
  const seenTodo = new Set();
  const collect = (list) => {
    for (const it of list || []) {
      for (const src of it.media || []) {
        keep.add(src);
        if (!(src in ocr) && !seenTodo.has(src)) {
          seenTodo.add(src);
          todo.push(src);
        }
      }
    }
  };
  collect(bookmarks);
  collect(items);

  const pruned = [];
  for (const src of Object.keys(ocr)) {
    if (!keep.has(src)) pruned.push(src);
  }
  return { keep, todo, pruned };
}

function ocrLangs() {
  const l = chrome.i18n.getUILanguage().toLowerCase();
  const extra = l.startsWith('zh') ? (/tw|hk|mo|hant/.test(l) ? 'chi_tra' : 'chi_sim')
    : l.startsWith('ja') ? 'jpn'
    : l.startsWith('ko') ? 'kor'
    : '';
  return extra ? [extra, 'eng'] : ['eng'];
}

function sourceFor(src) {
  try {
    const u = new URL(src);
    if (u.hostname === 'pbs.twimg.com' && u.pathname.startsWith('/media/') && u.searchParams.has('name')) {
      u.searchParams.set('name', 'medium');
      return u.href;
    }
  } catch {}
  return src;
}

async function hasDoc() {
  return (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;
}
async function openDoc() {
  if (await hasDoc()) return;
  try {
    await chrome.offscreen.createDocument({
      url: OCR_DOC,
      reasons: ['WORKERS'],
      justification: 'Reads the text in images of posts and bookmarks, on this device, so search can find it.',
    });
  } catch (e) {
    if (!/single offscreen/i.test(String(e?.message))) throw e;
  }
}
async function closeDoc() {
  if (await hasDoc()) await chrome.offscreen.closeDocument().catch(() => {});
}

let lastState = '';
function setState(state) {
  const s = JSON.stringify(state);
  if (s === lastState) return;
  lastState = s;
  return chrome.storage.local.set({ ocrState: state });
}

let pumping = false;
let again = false;
let failed = false;

async function pumpOnce() {
  const { ocrOn, activeAccount, ocr = {} } = await chrome.storage.local.get([
    'ocrOn',
    'activeAccount',
    'ocr',
  ]);
  if (!ocrOn) {
    await closeDoc();
    return;
  }
  if (!repo || failed) return;

  const account = repo.normAccount(activeAccount);
  const itemKey = repo.accountKey(account, 'items');
  const bookmarkKey = repo.accountKey(account, 'bookmarks');
  const stored = await chrome.storage.local.get([itemKey, bookmarkKey, 'items', 'bookmarks']);
  const items = Array.isArray(stored[itemKey])
    ? stored[itemKey]
    : Array.isArray(stored.items)
      ? stored.items
      : [];
  const bookmarks = Array.isArray(stored[bookmarkKey])
    ? stored[bookmarkKey]
    : Array.isArray(stored.bookmarks)
      ? stored.bookmarks
      : [];

  const { todo, pruned } = computeOcrPlan(items, bookmarks, ocr);
  let dirty = false;
  for (const src of pruned) {
    delete ocr[src];
    dirty = true;
  }
  if (!todo.length) {
    if (dirty) await chrome.storage.local.set({ ocr });
    await setState({ phase: 'ready' });
    return;
  }

  await openDoc();
  const langs = ocrLangs();
  let since = 0;
  for (let i = 0; i < todo.length && !again; i++) {
    if (i === 0 && !lastState.includes('download')) await setState({ phase: 'working', left: todo.length });
    const res = await chrome.runtime.sendMessage({ target: 'ocr', src: sourceFor(todo[i]), langs });
    if (!res || res.error) {
      failed = true;
      console.warn('[rewindxm] ocr', res?.error);
      if (dirty) await chrome.storage.local.set({ ocr });
      await setState({ phase: 'error' });
      return;
    }
    ocr[todo[i]] = res.text;
    dirty = true;
    if (++since >= FLUSH_EVERY || i === 0) {
      since = 0;
      dirty = false;
      await chrome.storage.local.set({ ocr });
      await setState({ phase: 'working', left: todo.length - i - 1 });
    }
  }
  if (dirty) await chrome.storage.local.set({ ocr });
  if (!again) await setState({ phase: 'ready' });
}

async function pump() {
  if (pumping) {
    again = true;
    return;
  }
  pumping = true;
  try {
    do {
      again = false;
      await pumpOnce();
    } while (again);
  } catch (e) {
    console.warn('[rewindxm] ocr', e);
  } finally {
    pumping = false;
  }
}

let pumpTimer = 0;
function schedulePump(delay) {
  clearTimeout(pumpTimer);
  pumpTimer = setTimeout(pump, delay);
}

// ---------------------------------------------------------------- AI tagging
//
// Runs only after an explicit click. The key stays in storage.local, is sent
// only to the user's endpoint in the Authorization header, and is never
// returned to content scripts or logged.

const AI_TIMEOUT_MS = 60000;
const AI_MAX_ITEMS = 200;
const aiRuns = new Map();

function aiFailure(e) {
  return {
    ok: false,
    code: e?.code || 'error',
    error: String(e?.message || e || 'AI request failed').slice(0, 300),
  };
}

async function aiHasPermission(base) {
  if (!ai) return false;
  const origin = ai.originPattern(base);
  if (!origin || !chrome.permissions?.contains) return false;
  try {
    return await chrome.permissions.contains({ origins: [origin] });
  } catch {
    return false;
  }
}

async function readAISettings() {
  const s = await chrome.storage.local.get(['aiApiBase', 'aiApiModel', 'aiApiKey']);
  return {
    base: ai.normalizeApiBase(s.aiApiBase),
    model: String(s.aiApiModel || '').trim() || ai.DEFAULT_API_MODEL,
    key: String(s.aiApiKey || ''),
  };
}

async function handleAIMessage(m) {
  if (!ai) return { ok: false, code: 'unavailable', error: 'AI module unavailable' };

  if (m.op === 'options') {
    await chrome.runtime.openOptionsPage();
    return { ok: true };
  }

  if (m.op === 'status') {
    const settings = await readAISettings();
    const origin = ai.originPattern(settings.base);
    return {
      ok: true,
      configured: Boolean(settings.key && origin),
      hasKey: Boolean(settings.key),
      permission: await aiHasPermission(settings.base),
    };
  }

  if (m.op === 'test') {
    let settings;
    try {
      settings = ai.validateSettings({ base: m.base, model: m.model, key: m.key });
    } catch (e) {
      return aiFailure(e);
    }
    if (!(await aiHasPermission(settings.base))) {
      return { ok: false, code: 'no_permission', error: 'Host permission for the AI endpoint is missing.' };
    }
    try {
      await ai.testConnection({
        base: settings.base,
        model: settings.model,
        key: settings.key,
      });
      return { ok: true };
    } catch (e) {
      return aiFailure(e);
    }
  }

  if (m.op === 'tag') {
    const runId = String(
      m.runId || `ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
    );
    if (m.kind !== 'following' && m.kind !== 'bookmarks') {
      return { ok: false, code: 'invalid_kind', error: 'Unknown AI tag kind.', runId };
    }
    const items = Array.isArray(m.items) ? m.items.slice(0, AI_MAX_ITEMS) : [];
    if (!items.length) {
      return { ok: false, code: 'empty_items', error: 'No items to tag.', runId };
    }
    let settings;
    try {
      settings = ai.validateSettings(await readAISettings());
    } catch (e) {
      return { ...aiFailure(e), runId };
    }
    if (!(await aiHasPermission(settings.base))) {
      return {
        ok: false,
        code: 'no_permission',
        error: 'Host permission for the AI endpoint is missing.',
        runId,
      };
    }

    const controller = new AbortController();
    aiRuns.set(runId, controller);
    const timer = setTimeout(() => {
      try {
        controller.abort('timeout');
      } catch {}
    }, AI_TIMEOUT_MS);
    try {
      const results = await ai.requestTags({
        base: settings.base,
        model: settings.model,
        key: settings.key,
        kind: m.kind,
        items,
        lang: m.lang,
        signal: controller.signal,
      });
      return { ok: true, runId, results };
    } catch (e) {
      return { ...aiFailure(e), runId };
    } finally {
      clearTimeout(timer);
      aiRuns.delete(runId);
    }
  }

  if (m.op === 'cancel') {
    const controller = aiRuns.get(String(m.runId || ''));
    if (controller) {
      try {
        controller.abort('cancel');
      } catch {}
    }
    return { ok: true };
  }

  return { ok: false, code: 'bad_op', error: 'Unknown AI operation.' };
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.storage) {
  chrome.runtime.onMessage.addListener((m, _sender, reply) => {
    if (m?.type === 'ocr-progress') {
      setState({ phase: 'download', progress: m.progress });
      return;
    }
    if (m?.type === 'ai') {
      handleAIMessage(m).then(
        (res) => reply(res),
        (e) => reply(aiFailure(e))
      );
      return true;
    }
    if (m?.type !== 'repo' || !repo) return;
    applyRepoMessage(m).then(
      () => reply({ ok: true }),
      (e) => reply({ ok: false, error: String(e?.message || e) })
    );
    return true;
  });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== 'local') return;
    if (c.ocrOn || c.ocrRetry) {
      failed = false;
      schedulePump(0);
    } else if (c.activeAccount) {
      schedulePump(0);
    } else if (
      Object.keys(c).some(
        (k) => k === 'items' || k === 'bookmarks' || /^rw:[^:]+:(items|bookmarks)$/.test(k)
      )
    ) {
      schedulePump(3000);
    }
  });
  schedulePump(1000);
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { computeOcrPlan, sourceFor };
}
