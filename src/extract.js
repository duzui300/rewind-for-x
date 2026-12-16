(() => {
  'use strict';

  const TRANSLATION = '[class*="immersive-translate-target"]';
  const UI_TEXT = /^(?:click to follow|follow|following|subscribe|unsubscribe|follow back|view profile)\b/i;

  function textOf(el) {
    if (!el) return '';
    let out = '';
    (function walk(n) {
      for (const c of n.childNodes) {
        if (c.nodeType === 3) out += c.nodeValue;
        else if (c.nodeType === 1) {
          if (typeof c.matches === 'function' && c.matches(TRANSLATION)) continue;
          if (c.tagName === 'IMG') out += c.getAttribute('alt') || '';
          else if (c.tagName === 'BR') out += '\n';
          else walk(c);
        }
      }
    })(el);
    return out.trim();
  }

  function inQuote(el, article) {
    const q = el.closest('div[role="link"]');
    return !!q && article.contains(q);
  }

  const own = (article, sel) => [...article.querySelectorAll(sel)].find((e) => !inQuote(e, article));
  const quoted = (article, sel) => [...article.querySelectorAll(sel)].find((e) => inQuote(e, article));
  const displayName = (block) => textOf(block.firstElementChild || block).split('\n')[0].trim();

  function extractTweet(article) {
    if (!article) return null;
    const time = own(article, 'a[href*="/status/"] time');
    if (!time) return null;
    const href = time.closest('a')?.getAttribute('href') || '';
    const m = href.match(/^\/([^/?#]+)\/status\/(\d+)/);
    if (!m) return null;
    const [, handle, id] = m;

    const nameBlock = own(article, '[data-testid="User-Name"]');
    const name = (nameBlock && displayName(nameBlock)) || handle;
    const text = own(article, '[data-testid="tweetText"]');
    const quoteText = quoted(article, '[data-testid="tweetText"]');
    const quoteName = quoted(article, '[data-testid="User-Name"]');
    const avatar = own(article, '[data-testid="Tweet-User-Avatar"] img');
    const context = article.querySelector('[data-testid="socialContext"]');

    const media = [];
    const mediaEls = article.querySelectorAll(
      '[data-testid="tweetPhoto"] img, [data-testid="videoPlayer"] video[poster], [data-testid="card.wrapper"] img'
    );
    for (const el of mediaEls) {
      if (inQuote(el, article)) continue;
      const src = el.tagName === 'VIDEO' ? el.getAttribute('poster') : el.currentSrc || el.src;
      if (src && !src.startsWith('blob:') && !media.includes(src)) media.push(src);
      if (media.length === 4) break;
    }

    return {
      id,
      url: `https://x.com/${handle}/status/${id}`,
      handle,
      name,
      avatar: avatar?.src || '',
      text: text ? textOf(text) : '',
      quote: quoteText
        ? { name: quoteName ? displayName(quoteName) : '', text: textOf(quoteText) }
        : null,
      media,
      context: context ? textOf(context) : '',
      postedAt: time.getAttribute('datetime') || '',
    };
  }

  function extractUserCell(cell) {
    if (!cell) return null;
    const links = [...cell.querySelectorAll('a[href^="/"]')];
    let handle = '';
    for (const a of links) {
      const href = a.getAttribute('href') || '';
      const m = href.match(/^\/([A-Za-z0-9_]{1,30})$/);
      if (m) {
        handle = m[1];
        break;
      }
    }
    if (!handle) return null;

    const avatar = cell.querySelector('img[src*="profile_images"], img')?.src || '';
    const followsYou = Boolean(cell.querySelector('[data-testid="userFollowIndicator"]'));

    let name = handle;
    const nameLink = links.find((a) => (a.getAttribute('href') || '').toLowerCase() === `/${handle.toLowerCase()}` && textOf(a) && !textOf(a).startsWith('@'));
    if (nameLink) name = textOf(nameLink).split('\n')[0].trim() || handle;

    let bio = '';
    let bioKnown = false;
    const bioEl = cell.querySelector('[data-testid="UserDescription"]');
    if (bioEl) {
      bio = textOf(bioEl);
      bioKnown = true;
    } else {
      const dirs = [...cell.querySelectorAll('div[dir="auto"]')];
      for (const d of dirs) {
        const txt = textOf(d);
        if (!txt || UI_TEXT.test(txt)) continue;
        if (txt === name || txt.toLowerCase() === `@${handle.toLowerCase()}`) continue;
        if (d.closest('button, [role="button"], [data-testid="userFollowIndicator"]')) continue;
        bio = txt;
        bioKnown = true;
        break;
      }
    }

    let userId = '';
    const unfollowBtn = cell.querySelector('button[data-testid$="-unfollow"]');
    if (unfollowBtn) {
      const tid = unfollowBtn.getAttribute('data-testid') || '';
      const idMatch = tid.match(/^(\d+)-unfollow$/);
      if (idMatch) userId = idMatch[1];
    }

    return {
      userId,
      handle,
      name,
      avatar,
      bio,
      bioKnown,
      followsYou,
    };
  }

  const api = { textOf, extractTweet, extractUserCell };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { extract: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
