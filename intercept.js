(() => {
  'use strict';

  if (window.__rewindxmIntercepted) return;
  window.__rewindxmIntercepted = true;

  // Passive read-only MAIN-world observer: captures X's own GraphQL/REST
  // responses and endpoint templates (queryId/features). Never executes
  // privileged mutations from window.postMessage; active V2 mutations run
  // exclusively from the isolated content script.

  const ORIGIN = window.location.origin;
  const MAX_BUFFER = 30;
  let isolatedReady = false;
  const buffer = [];

  const observed = {
    auth: '',
    ops: Object.create(null),
  };

  function post(payload) {
    const msg = { source: 'rewindxm-main', ...payload };
    if (!isolatedReady) {
      if (buffer.length >= MAX_BUFFER) buffer.shift();
      buffer.push(msg);
      return;
    }
    try {
      window.postMessage(msg, ORIGIN);
    } catch {}
  }

  function getCookie(name) {
    const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
    return m ? decodeURIComponent(m[1]) : '';
  }

  function selfUserId() {
    try {
      const twid = getCookie('twid');
      const m = twid.match(/u=(\d+)/);
      return m ? m[1] : '';
    } catch {
      return '';
    }
  }

  function selfHandleFromDom() {
    try {
      const btn = document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]');
      const m = String(btn?.innerText || '').match(/@([A-Za-z0-9_]{1,30})/);
      return m ? m[1].toLowerCase() : '';
    } catch {
      return '';
    }
  }

  function requestVariables(urlStr, bodyText) {
    const info = parseGraphqlUrl(urlStr);
    let vars = null;
    if (info?.variables) {
      try { vars = JSON.parse(info.variables); } catch {}
    }
    if (!vars && bodyText) {
      try {
        const body = JSON.parse(bodyText);
        if (body?.variables && typeof body.variables === 'object') vars = body.variables;
      } catch {}
    }
    return vars && typeof vars === 'object' ? vars : null;
  }

  function requestTargetsSelf(urlStr, bodyText) {
    const me = selfUserId();
    const vars = requestVariables(urlStr, bodyText);
    if (!me || !vars) return false;
    if (vars.userId != null && String(vars.userId) !== '') return String(vars.userId) === me;
    const handle = String(vars.screenName || '').replace(/^@/, '').toLowerCase();
    if (!handle) return false;
    const own = selfHandleFromDom();
    return !!own && handle === own;
  }

  function parseGraphqlUrl(urlStr) {
    try {
      const u = new URL(urlStr, ORIGIN);
      const m = u.pathname.match(/\/i\/api\/graphql\/([^/]+)\/([^/?#]+)/);
      if (!m) return null;
      return {
        url: u,
        queryId: m[1],
        op: m[2],
        variables: u.searchParams.get('variables'),
        features: u.searchParams.get('features'),
      };
    } catch {
      return null;
    }
  }

  function recordAuthHeader(headers) {
    if (!headers) return;
    let auth = '';
    try {
      if (typeof Headers !== 'undefined' && headers instanceof Headers) {
        auth = headers.get('authorization') || '';
      } else if (typeof headers.get === 'function') {
        auth = headers.get('authorization') || headers.get('Authorization') || '';
      } else if (Array.isArray(headers)) {
        const found = headers.find(([k]) => String(k).toLowerCase() === 'authorization');
        auth = found ? found[1] : '';
      } else if (typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === 'authorization') {
            auth = String(v || '');
            break;
          }
        }
      }
    } catch {}
    if (auth && auth.startsWith('Bearer ')) observed.auth = auth;
  }

  function recordOpTemplate(info, bodyText, method) {
    if (!info) return;
    const prev = observed.ops[info.op] || {};
    let vars = prev.variables || null;
    let features = prev.features || null;
    if (info.variables) {
      try { vars = JSON.parse(info.variables); } catch {}
    }
    if (info.features) {
      try { features = JSON.parse(info.features); } catch {}
    }
    if (!vars && bodyText && typeof bodyText === 'string') {
      try {
        const parsed = JSON.parse(bodyText);
        if (parsed.variables) vars = parsed.variables;
        if (parsed.features) features = parsed.features;
      } catch {}
    }
    const nextMethod = String(method || prev.method || 'GET').toUpperCase();
    observed.ops[info.op] = { queryId: info.queryId, variables: vars, features, method: nextMethod };
    post({
      type: 'opTemplate',
      op: info.op,
      template: observed.ops[info.op],
      auth: observed.auth || '',
    });
  }

  function handleCapturedResponse(urlStr, json, bodyText, method) {
    const info = parseGraphqlUrl(urlStr);
    if (info) {
      recordOpTemplate(info, bodyText, method);
      if (info.op === 'Bookmarks' || info.op === 'BookmarkFolderTimeline') {
        post({ type: 'graphql', op: 'Bookmarks', data: json });
      } else if (info.op === 'Following') {
        const vars = requestVariables(urlStr, bodyText);
        if (requestTargetsSelf(urlStr, bodyText)) {
          post({ type: 'graphql', op: 'Following', data: json, variables: vars });
        }
      } else if (info.op === 'DeleteBookmark') {
        if (!json?.errors?.length && json?.data?.tweet_bookmark_delete === 'Done') {
          try {
            const b = bodyText ? JSON.parse(bodyText) : {};
            const tweetId = b?.variables?.tweet_id;
            if (tweetId) post({ type: 'mutation', op: 'DeleteBookmark', tweetId: String(tweetId) });
          } catch {}
        }
      } else if (info.op === 'CreateBookmark') {
        if (!json?.errors?.length && json?.data?.tweet_bookmark_create === 'Done') {
          try {
            const b = bodyText ? JSON.parse(bodyText) : {};
            const tweetId = b?.variables?.tweet_id;
            if (tweetId) post({ type: 'mutation', op: 'CreateBookmark', tweetId: String(tweetId) });
          } catch {}
        }
      }
      return;
    }

    if (/\/i\/api\/1\.1\/friendships\/destroy\.json/.test(urlStr)) {
      const uid = json?.id_str || '';
      const handle = json?.screen_name || '';
      if (uid || handle) post({ type: 'mutation', op: 'Unfollow', userId: String(uid), handle: String(handle) });
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (input, init) {
      const urlStr = typeof input === 'string' ? input : input?.url || '';
      if (input && typeof input === 'object' && input.headers) recordAuthHeader(input.headers);
      if (init?.headers) recordAuthHeader(init.headers);
      const bodyText = typeof init?.body === 'string' ? init.body : '';
      const method = String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
      const info = parseGraphqlUrl(urlStr);
      if (info) recordOpTemplate(info, bodyText, method);

      const p = origFetch.apply(this, arguments);
      if (
        /\/i\/api\/graphql\/[^/]+\/(Bookmarks|BookmarkFolderTimeline|Following|DeleteBookmark|CreateBookmark)/.test(urlStr) ||
        /\/i\/api\/1\.1\/friendships\/destroy\.json/.test(urlStr)
      ) {
        p.then((res) => {
          if (!res || !res.ok) return;
          res
            .clone()
            .json()
            .then((json) => handleCapturedResponse(urlStr, json, bodyText, method))
            .catch(() => {});
        }).catch(() => {});
      }
      return p;
    };
  }

  const origOpen = XMLHttpRequest.prototype.open;
  const origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const origSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    this.__rwUrl = typeof url === 'string' ? url : String(url || '');
    this.__rwMethod = String(method || 'GET').toUpperCase();
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (String(k).toLowerCase() === 'authorization' && String(v).startsWith('Bearer ')) {
      observed.auth = String(v);
    }
    return origSetHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    const urlStr = this.__rwUrl || '';
    const bodyText = typeof body === 'string' ? body : '';
    const info = parseGraphqlUrl(urlStr);
    if (info) recordOpTemplate(info, bodyText, this.__rwMethod || 'GET');

    if (
      /\/i\/api\/graphql\/[^/]+\/(Bookmarks|BookmarkFolderTimeline|Following|DeleteBookmark|CreateBookmark)/.test(urlStr) ||
      /\/i\/api\/1\.1\/friendships\/destroy\.json/.test(urlStr)
    ) {
      this.addEventListener('load', () => {
        if (this.status >= 200 && this.status < 300) {
          try {
            const json = JSON.parse(this.responseText);
            handleCapturedResponse(urlStr, json, bodyText, this.__rwMethod || 'GET');
          } catch {}
        }
      });
    }
    return origSend.apply(this, arguments);
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    if (event.data?.source !== 'rewindxm-isolated' || event.data?.cmd !== 'ready') return;
    isolatedReady = true;
    while (buffer.length) {
      const msg = buffer.shift();
      try { window.postMessage(msg, ORIGIN); } catch {}
    }
  });
})();
