(() => {
  'use strict';

  const ai = globalThis.RewindXM?.ai;
  const shared = globalThis.RewindXM?.shared;
  if (!ai || !shared) return;

  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;
  const $ = (id) => document.getElementById(id);

  const engineInput = $('engine');
  const baseInput = $('base');
  const modelInput = $('model');
  const keyInput = $('key');
  const decisionBaseInput = $('decision-base');
  const decisionModelInput = $('decision-model');
  const decisionKeyInput = $('decision-key');
  const tagList = $('tag-list');
  const tagInput = $('tag-input');
  const statusEl = $('status');
  const permEl = $('perm');
  const tagsStatusEl = $('tags-status');
  const suggestBtn = $('tag-suggest');
  const MAX_TAGS = shared.MAX_FOLLOWING_TAGS || 200;

  let draftTags = [];

  const ERROR_KEYS = {
    no_key: 'aiErrNoKey',
    invalid_base: 'aiErrInvalidBase',
    no_permission: 'aiErrNoPermission',
    unauthorized: 'aiErrUnauthorized',
    rate_limited: 'aiErrRateLimited',
    server_error: 'aiErrServer',
    network_error: 'aiErrNetwork',
    timeout: 'aiErrTimeout',
    aborted: 'aiErrAborted',
    invalid_json: 'aiErrInvalid',
    invalid_response: 'aiErrInvalid',
    no_tags: 'aiErrNoTags',
    empty_items: 'aiErrNoItems',
  };

  function errorText(err) {
    const key = ERROR_KEYS[err?.code];
    if (key) return t(key);
    return String(err?.error || err?.message || t('aiErrGeneric')).slice(0, 300);
  }

  function applyStatic() {
    document.documentElement.lang = chrome.i18n.getUILanguage();
    document.title = t('aiOptionsTitle');
    $('title').textContent = t('aiSettings');
    $('intro').textContent = t('aiIntro');
    $('engine-label').textContent = t('aiEngineLabel');
    $('engine-llm').textContent = t('aiEngineLlm');
    $('engine-decision').textContent = t('aiEngineDecision');
    $('engine-hint').textContent = t('aiEngineHint');
    $('llm-title').textContent = t('aiLlmTitle');
    $('llm-hint').textContent = t('aiLlmHint');
    $('base-label').textContent = t('aiBaseLabel');
    $('model-label').textContent = t('aiModelLabel');
    $('key-label').textContent = t('aiKeyLabel');
    $('key-hint').textContent = t('aiKeyHint');
    $('decision-title').textContent = t('aiDecisionTitle');
    $('decision-hint').textContent = t('aiDecisionHint');
    $('decision-base-label').textContent = t('aiDecisionBaseLabel');
    $('decision-model-label').textContent = t('aiDecisionModelLabel');
    $('decision-key-label').textContent = t('aiDecisionKeyLabel');
    $('decision-key-hint').textContent = t('aiDecisionKeyHint');
    $('tags-title').textContent = t('aiTagsTitle');
    $('tags-hint').textContent = t('aiTagsHint');
    $('tag-add').textContent = t('aiTagAdd');
    $('tag-suggest').textContent = t('aiTagSuggest');
    $('tags-reset').textContent = t('aiTagsReset');
    $('save').textContent = t('save');
    $('test').textContent = t('aiTest');
    $('perm-hint').textContent = t('aiPermissionHint');
    $('privacy-title').textContent = t('aiPrivacyTitle');
    $('privacy').textContent = t('aiPrivacy');
    $('privacy-link').textContent = t('aiPrivacyLink');
    baseInput.placeholder = ai.DEFAULT_API_BASE;
    modelInput.placeholder = ai.DEFAULT_API_MODEL;
    decisionBaseInput.placeholder = ai.DEFAULT_DECISION_BASE;
    decisionModelInput.placeholder = ai.DEFAULT_DECISION_MODEL;
    tagInput.placeholder = t('aiTagPlaceholder');
    tagInput.maxLength = shared.MAX_FOLLOWING_TAG_LEN;
  }

  function llmForm() {
    return {
      base: ai.normalizeApiBase(baseInput.value),
      model: modelInput.value.trim() || ai.DEFAULT_API_MODEL,
      key: keyInput.value.trim(),
    };
  }

  function decisionForm() {
    return {
      base: ai.normalizeDecisionBase(decisionBaseInput.value),
      model: decisionModelInput.value.trim() || ai.DEFAULT_DECISION_MODEL,
      key: decisionKeyInput.value.trim(),
    };
  }

  function activeEngine() {
    return engineInput.value === 'decision' ? 'decision' : 'llm';
  }

  function activeForm() {
    return activeEngine() === 'decision' ? decisionForm() : llmForm();
  }

  function defaultCatalog() {
    const list = shared.normalizeFollowingCatalog(shared.FOLLOWING_TAGS);
    return list.length ? list : ai.FOLLOWING_TAGS.slice();
  }

  function catalogFromStorage(raw) {
    if (!Array.isArray(raw)) return defaultCatalog();
    const list = shared.normalizeFollowingCatalog(raw);
    return list.length ? list : defaultCatalog();
  }

  function renderTags() {
    tagList.replaceChildren(
      ...draftTags.map((tag) => {
        const item = document.createElement('span');
        item.className = 'tag-item';
        item.setAttribute('role', 'listitem');
        const name = document.createElement('span');
        name.className = 'tag-name';
        name.textContent = tag;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'tag-remove';
        remove.dataset.tag = tag;
        remove.setAttribute('aria-label', t('aiTagRemove', tag));
        remove.textContent = '×';
        item.append(name, remove);
        return item;
      })
    );
    $('tag-count').textContent = t('aiTagsCount', draftTags.length, MAX_TAGS);
  }

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = `status${kind ? ` ${kind}` : ''}`;
  }

  function setTagsStatus(text, kind) {
    tagsStatusEl.textContent = text;
    tagsStatusEl.className = `status${kind ? ` ${kind}` : ''}`;
  }

  function addTag(raw) {
    const cleaned = shared.normalizeFollowingCatalog([raw])[0] || '';
    if (!cleaned) return;
    if (draftTags.some((tag) => tag.toLowerCase() === cleaned.toLowerCase())) {
      setTagsStatus(t('aiTagExists'), 'warn');
      return;
    }
    if (draftTags.length >= MAX_TAGS) {
      setTagsStatus(t('aiTagsMax'), 'error');
      return;
    }
    draftTags.push(cleaned);
    renderTags();
    setTagsStatus('', '');
  }

  function removeTag(tag) {
    if (draftTags.length <= 1) {
      setTagsStatus(t('aiTagsMin'), 'error');
      return;
    }
    draftTags = draftTags.filter((value) => value !== tag);
    renderTags();
    setTagsStatus('', '');
  }

  async function permissionFor(base) {
    const origin = ai.originPattern(base);
    if (!origin) return { origin: '', granted: false };
    let granted = false;
    try {
      granted = await chrome.permissions.contains({ origins: [origin] });
    } catch {}
    return { origin, granted };
  }

  async function refreshPermission() {
    const { origin, granted } = await permissionFor(activeForm().base);
    permEl.textContent = origin
      ? granted
        ? t('aiPermissionOk')
        : t('aiPermissionNo')
      : t('aiErrInvalidBase');
    permEl.className = `perm${granted ? ' ok' : ''}`;
    return granted;
  }

  function requestPermission(origin) {
    try {
      return chrome.permissions.request({ origins: [origin] });
    } catch {
      return Promise.resolve(false);
    }
  }

  async function saveSettings(form) {
    await chrome.storage.local.set({
      aiEngine: form.engine,
      aiApiBase: form.llm.base,
      aiApiModel: form.llm.model,
      aiApiKey: form.llm.key,
      decisionApiBase: form.decision.base,
      decisionApiModel: form.decision.model,
      decisionApiKey: form.decision.key,
      followingTags: form.tags,
    });
    engineInput.value = form.engine;
    baseInput.value = form.llm.base;
    modelInput.value = form.llm.model;
    decisionBaseInput.value = form.decision.base;
    decisionModelInput.value = form.decision.model;
    draftTags = form.tags.slice();
    renderTags();
  }

  $('ai-form').addEventListener('submit', (e) => {
    e.preventDefault();
  });

  $('save').addEventListener('click', async () => {
    const form = {
      engine: activeEngine(),
      llm: llmForm(),
      decision: decisionForm(),
      tags: shared.normalizeFollowingCatalog(draftTags),
    };
    if (!form.tags.length) form.tags = defaultCatalog();
    const llmOrigin = ai.originPattern(form.llm.base);
    const decisionOrigin = ai.originPattern(form.decision.base);
    if (!llmOrigin || !decisionOrigin) {
      setStatus(t('aiErrInvalidBase'), 'error');
      return;
    }
    const origin = form.engine === 'decision' ? decisionOrigin : llmOrigin;
    // Keep chrome.permissions.request inside the click gesture.
    let granted = false;
    try {
      granted = await requestPermission(origin);
    } catch {}
    await saveSettings(form);
    await refreshPermission();
    setStatus(t('aiSaved'), granted ? 'ok' : 'warn');
  });

  $('test').addEventListener('click', async () => {
    const engine = activeEngine();
    const form = engine === 'decision' ? decisionForm() : llmForm();
    if (!ai.originPattern(form.base)) {
      setStatus(t('aiErrInvalidBase'), 'error');
      return;
    }
    if (engine === 'llm' && !form.key) {
      setStatus(t('aiErrNoKey'), 'error');
      return;
    }
    let granted = false;
    try {
      granted = await requestPermission(ai.originPattern(form.base));
    } catch {}
    await refreshPermission();
    if (!granted) {
      setStatus(t('aiPermissionNo'), 'error');
      return;
    }

    setStatus(t('aiTesting'));
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'ai',
        op: 'test',
        engine,
        base: form.base,
        model: form.model,
        key: form.key,
      });
      if (res?.ok) setStatus(t('aiTestOk'), 'ok');
      else setStatus(t('aiTestFailed', errorText(res)), 'error');
    } catch (e) {
      setStatus(t('aiTestFailed', errorText(e)), 'error');
    }
  });

  $('tag-add').addEventListener('click', () => {
    addTag(tagInput.value);
    tagInput.value = '';
    tagInput.focus();
  });

  tagInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addTag(tagInput.value);
      tagInput.value = '';
    }
  });

  tagList.addEventListener('click', (e) => {
    const button = e.target.closest('button[data-tag]');
    if (!button) return;
    removeTag(button.dataset.tag);
  });

  $('tags-reset').addEventListener('click', () => {
    draftTags = defaultCatalog();
    renderTags();
    setTagsStatus(t('aiTagsResetDone'), 'ok');
  });

  suggestBtn.addEventListener('click', async () => {
    const llm = llmForm();
    let settings;
    try {
      settings = ai.validateSettings(llm);
    } catch (e) {
      setTagsStatus(errorText(e), 'error');
      return;
    }
    let permission;
    try {
      permission = requestPermission(ai.originPattern(settings.base));
    } catch {
      permission = Promise.resolve(false);
    }
    const granted = await permission;
    if (!granted) {
      setTagsStatus(t('aiPermissionNo'), 'error');
      return;
    }
    setTagsStatus(t('aiSuggesting'));
    suggestBtn.disabled = true;
    try {
      const res = await chrome.runtime.sendMessage({
        type: 'ai',
        op: 'suggest',
        llm: {
          base: settings.base,
          model: settings.model,
          key: settings.key,
        },
        tags: draftTags.slice(),
      });
      if (!res?.ok) {
        setTagsStatus(errorText(res), 'error');
        return;
      }
      const existing = new Set(draftTags.map((tag) => tag.toLowerCase()));
      const added = [];
      for (const raw of res.tags || []) {
        const cleaned = shared.normalizeFollowingCatalog([raw])[0] || '';
        if (!cleaned) continue;
        const key = cleaned.toLowerCase();
        if (existing.has(key)) continue;
        if (draftTags.length >= MAX_TAGS) break;
        existing.add(key);
        draftTags.push(cleaned);
        added.push(cleaned);
      }
      renderTags();
      if (added.length) {
        setTagsStatus(t('aiSuggestDone', added.join(', ')), 'ok');
      } else {
        setTagsStatus(t('aiSuggestNone'), 'warn');
      }
    } catch (e) {
      setTagsStatus(errorText(e), 'error');
    } finally {
      suggestBtn.disabled = false;
    }
  });

  engineInput.addEventListener('change', () => {
    refreshPermission();
  });
  baseInput.addEventListener('change', () => {
    refreshPermission();
  });
  decisionBaseInput.addEventListener('change', () => {
    refreshPermission();
  });

  (async () => {
    applyStatic();
    try {
      const stored = await chrome.storage.local.get([
        'aiEngine',
        'aiApiBase',
        'aiApiModel',
        'aiApiKey',
        'decisionApiBase',
        'decisionApiModel',
        'decisionApiKey',
        'followingTags',
      ]);
      engineInput.value = stored.aiEngine === 'decision' ? 'decision' : 'llm';
      baseInput.value = ai.normalizeApiBase(stored.aiApiBase);
      modelInput.value = String(stored.aiApiModel || '').trim() || ai.DEFAULT_API_MODEL;
      keyInput.value = String(stored.aiApiKey || '');
      decisionBaseInput.value = ai.normalizeDecisionBase(stored.decisionApiBase);
      decisionModelInput.value =
        String(stored.decisionApiModel || '').trim() || ai.DEFAULT_DECISION_MODEL;
      decisionKeyInput.value = String(stored.decisionApiKey || '');
      draftTags = catalogFromStorage(stored.followingTags);
    } catch {
      engineInput.value = 'llm';
      baseInput.value = ai.DEFAULT_API_BASE;
      modelInput.value = ai.DEFAULT_API_MODEL;
      decisionBaseInput.value = ai.DEFAULT_DECISION_BASE;
      decisionModelInput.value = ai.DEFAULT_DECISION_MODEL;
      draftTags = defaultCatalog();
    }
    renderTags();
    await refreshPermission();
  })();
})();
