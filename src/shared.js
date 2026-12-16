(() => {
  'use strict';

  const CJK = '\\u2e80-\\u9fff\\uac00-\\ud7af\\uf900-\\ufaff\\uff00-\\uffef';
  const NEAR_CJK = new RegExp(`(?<=[${CJK}])\\s+|\\s+(?=[${CJK}])`, 'g');
  const norm = (s) => String(s || '').toLowerCase().replace(NEAR_CJK, '');

  const isVideo = (src) => /video_thumb/.test(String(src || ''));
  const isImage = (src) => !!src && !isVideo(src) && !/\/card_img\//.test(String(src));

  const RESERVED_ROOTS = new Set([
    'home', 'explore', 'notifications', 'messages', 'i', 'settings',
    'search', 'compose', 'login', 'logout', 'signup', 'tos', 'privacy',
  ]);

  function followingHandle(pathname) {
    const p = String(pathname || '/').replace(/\/+$/, '') || '/';
    const m = p.match(/^\/([^/]+)\/following$/);
    return m && !RESERVED_ROOTS.has(m[1].toLowerCase()) ? m[1] : '';
  }

  function routeKind(pathname) {
    const p = String(pathname || '/').replace(/\/+$/, '') || '/';
    if (p === '/home') return 'home';
    if (p === '/i/bookmarks' || p.startsWith('/i/bookmarks/')) return 'bookmarks';
    if (followingHandle(p)) return 'following';
    return 'other';
  }

  function parseTags(raw) {
    if (Array.isArray(raw)) {
      return [...new Set(raw.map((s) => String(s || '').trim().replace(/^#+/, '')).filter(Boolean))];
    }
    return [
      ...new Set(
        String(raw || '')
          .split(/[,，;\n]+/)
          .map((s) => s.trim().replace(/^#+/, ''))
          .filter(Boolean)
      ),
    ];
  }

  function formatIsoDate(tsOrIso) {
    if (!tsOrIso) return '';
    const d = typeof tsOrIso === 'number' ? new Date(tsOrIso) : new Date(String(tsOrIso));
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  }

  function escapeMarkdown(value) {
    return String(value == null ? '' : value)
      .replace(/\\/g, '\\\\')
      .replace(/([`*_[\]<>])/g, '\\$1')
      .replace(/\r?\n/g, ' ')
      .trim();
  }

  function escapeMarkdownCell(value) {
    return escapeMarkdown(value).replace(/\|/g, '\\|');
  }

  function exportBookmarksJSON(list) {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        type: 'bookmarks',
        count: list.length,
        items: list,
      },
      null,
      2
    );
  }

  function exportBookmarksMarkdown(list) {
    const lines = [`# X Bookmarks (${list.length})`, ''];
    for (const it of list) {
      const title = `${it.name || it.handle} (@${it.handle})`;
      lines.push(`## ${title}`);
      lines.push(`- URL: ${it.url}`);
      if (it.postedAt) lines.push(`- Posted: ${formatIsoDate(it.postedAt)}`);
      if (it.tags?.length) lines.push(`- Tags: ${it.tags.map((x) => `#${escapeMarkdown(x)}`).join(' ')}`);
      if (it.note) lines.push(`- Note: ${escapeMarkdown(it.note)}`);
      if (it.ai?.tags?.length) {
        lines.push(`- AI Tags: ${it.ai.tags.map((x) => `#${escapeMarkdown(x)}`).join(' ')}`);
      }
      if (it.ai?.summary) lines.push(`- AI Summary: ${escapeMarkdown(it.ai.summary)}`);
      lines.push('');
      if (it.text) {
        lines.push(it.text);
        lines.push('');
      }
      if (it.quote?.text) {
        lines.push(`> **${it.quote.name || 'Quoted'}**: ${it.quote.text.replace(/\n/g, '\n> ')}`);
        lines.push('');
      }
    }
    return lines.join('\n').trimEnd() + '\n';
  }

  function exportFollowingJSON(list) {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        type: 'following',
        count: list.length,
        items: list,
      },
      null,
      2
    );
  }

  function exportFollowingMarkdown(list) {
    const lines = [
      `# X Following (${list.length})`,
      '',
      '| Name | Handle | Mutual | Tags | Note | Bio | AI Tags | AI Summary |',
      '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    ];
    const esc = (v) => escapeMarkdownCell(v);
    for (const u of list) {
      const mutual = u.followsYou === true ? 'Yes' : u.followsYou === false ? 'No' : 'Unknown';
      const tags = (u.tags || []).map((x) => `#${x}`).join(' ');
      const aiTags = (u.ai?.tags || []).map((x) => `#${x}`).join(' ');
      lines.push(
        `| ${esc(u.name || u.handle)} | [@${esc(u.handle)}](https://x.com/${encodeURIComponent(u.handle)}) | ${mutual} | ${esc(tags)} | ${esc(u.note)} | ${esc(u.bio)} | ${esc(aiTags)} | ${esc(u.ai?.summary)} |`
      );
    }
    return lines.join('\n') + '\n';
  }

  const api = {
    norm,
    isVideo,
    isImage,
    followingHandle,
    routeKind,
    parseTags,
    formatIsoDate,
    escapeMarkdown,
    escapeMarkdownCell,
    exportBookmarksJSON,
    exportBookmarksMarkdown,
    exportFollowingJSON,
    exportFollowingMarkdown,
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { shared: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
