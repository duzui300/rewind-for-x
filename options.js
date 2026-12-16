(() => {
  'use strict';

  const ai = globalThis.RewindXM?.ai;
  if (!ai) return;

  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs.map(String)) || key;
  const $ = (id) => document.getElementById(id);
  const baseInput = $('base');
  const modelInput = $('model');
  const keyInput = $('key');
  const statusEl = $('status');
  const permEl = $('perm');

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
    $('base-label').textContent = t('aiBaseLabel');
    $('model-label').textContent = t('aiModelLabel');
    $('key-label').textContent = t('aiKeyLabel');
    $('key-hint').textContent = t('aiKeyHint');
    $('save').textContent = t('save');
    $('test').textContent = t('aiTest');
    $('perm-hint').textContent = t('aiPermissionHint');
    $('privacy-title').textContent = t('aiPrivacyTitle');
    $('privacy').textContent = t('aiPrivacy');
    $('privacy-link').textContent = t('aiPrivacyLink');
    baseInput.placeholder = ai.DEFAULT_API_BASE;
    modelInput.placeholder = ai.DEFAULT_API_MODEL;
  }

  function formSettings() {
    return {
      base: ai.normalizeApiBase(baseInput.value),
      model: modelInput.value.trim() || ai.DEFAULT_API_MODEL,
      key: keyInput.value.trim(),
    };
  }

  function setStatus(text, kind) {
    statusEl.textContent = text;
    statusEl.className = `status${kind ? ` ${kind}` : ''}`;
  }

  async function permissionFor(base) {
    const origin = ai.originPattern(ai.normalizeApiBase(base));
    if (!origin) return { origin: '', granted: false };
    let granted = false;
    try {
      granted = await chrome.permissions.contains({ origins: [origin] });
    } catch {}
    return { origin, granted };
  }

  async function refreshPermission() {
    const { origin, granted } = await permissionFor(baseInput.value);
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

  async function saveSettings(settings) {
    await chrome.storage.local.set({
      aiApiBase: settings.base,
      aiApiModel: settings.model,
      aiApiKey: settings.key,
    });
    baseInput.value = settings.base;
    modelInput.value = settings.model;
  }

  $('ai-form').addEventListener('submit', (e) => {
    e.preventDefault();
  });

  $('save').addEventListener('click', async () => {
    const settings = formSettings();
    const origin = ai.originPattern(settings.base);
    if (!origin) {
      setStatus(t('aiErrInvalidBase'), 'error');
      return;
    }
    // Keep chrome.permissions.request inside the click gesture.
    let granted = false;
    try {
      granted = await requestPermission(origin);
    } catch {}
    await saveSettings(settings);
    await refreshPermission();
    setStatus(t('aiSaved'), granted ? 'ok' : 'warn');
  });

  $('test').addEventListener('click', async () => {
    const settings = formSettings();
    const origin = ai.originPattern(settings.base);
    if (!origin) {
      setStatus(t('aiErrInvalidBase'), 'error');
      return;
    }
    if (!settings.key) {
      setStatus(t('aiErrNoKey'), 'error');
      return;
    }
    let granted = false;
    try {
      granted = await requestPermission(origin);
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
        base: settings.base,
        model: settings.model,
        key: settings.key,
      });
      if (res?.ok) setStatus(t('aiTestOk'), 'ok');
      else setStatus(t('aiTestFailed', errorText(res)), 'error');
    } catch (e) {
      setStatus(t('aiTestFailed', errorText(e)), 'error');
    }
  });

  baseInput.addEventListener('change', () => {
    refreshPermission();
  });

  (async () => {
    applyStatic();
    try {
      const stored = await chrome.storage.local.get(['aiApiBase', 'aiApiModel', 'aiApiKey']);
      baseInput.value = ai.normalizeApiBase(stored.aiApiBase);
      modelInput.value = String(stored.aiApiModel || '').trim() || ai.DEFAULT_API_MODEL;
      keyInput.value = String(stored.aiApiKey || '');
    } catch {
      baseInput.value = ai.DEFAULT_API_BASE;
      modelInput.value = ai.DEFAULT_API_MODEL;
    }
    await refreshPermission();
  })();
})();
