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

  // Fixed vocabulary for AI tags on followed accounts. Keeping the model to a
  // closed list keeps the following tag bar small enough to filter with.
  const FOLLOWING_TAGS = Object.freeze([
    'AI',
    'Machine Learning',
    'Research',
    'Science',
    'Robotics',
    'Software',
    'Open Source',
    'Technology',
    'Data',
    'Academia',
    'Education',
    'Art',
    'Illustration',
    'Design',
    'Music',
    'Anime',
    'Gaming',
    'VTuber',
    'Books',
    'Writing',
    'Media',
    'Business',
    'Company',
    'Politics',
    'Activism',
    'LGBTQ',
    'R18',
    'Japan',
    'China',
    'Korea',
    'Personal',
  ]);

  // Aliases cover plural forms, spelling variants, and the free-form tags
  // older AI runs produced. The first spelling wins, so keep the lists unique.
  const FOLLOWING_TAG_ALIASES = {
    ai: [
      'ai', 'artificial intelligence', 'generative ai', 'genai', 'llm', 'llms',
      'nlp', 'large language model', 'agents', 'video generation',
    ],
    'machine learning': [
      'machine learning', 'machinelearning', 'machine-learning', 'ml',
      'deep learning', 'embeddings', 'fine-tuning', 'finetuning', 'interpretability',
    ],
    research: ['research', 'researcher', 'researchers', 'r&d', 'neurips', 'ai research'],
    science: [
      'science', 'scientist', 'physics', 'theoretical physics', 'quantum computing',
      'quantum', 'chemistry', 'biology', 'neuroscience', 'neurotech', 'bci',
      'psychology', 'social science', 'simulation', 'mathematics', 'math',
    ],
    robotics: ['robotics', 'robotic', 'robots', 'robot', 'humanoid'],
    software: [
      'software', 'programming', 'coding', 'code', 'developer', 'developers',
      'developer tools', 'devtools', 'web development', 'webdev', 'frontend',
      'javascript', 'typescript', 'wordpress', 'web', 'engineering', 'engineer',
      'tools', 'productivity',
    ],
    'open source': ['open source', 'opensource', 'open-source', 'oss'],
    technology: ['technology', 'tech', 'cloud computing', 'legaltech'],
    data: ['data', 'data science', 'datascience', 'analytics', 'database'],
    academia: ['academia', 'academic', 'university', 'professor', 'phd'],
    education: [
      'education', 'teaching', 'learning', 'school', 'courses', 'knowledge',
      'language learning', 'language', 'linguistics',
    ],
    art: [
      'art', 'arts', 'artist', 'creative', '3d animation', 'character creator',
      'creative tools',
    ],
    illustration: ['illustration', 'illustrator', 'illustrations', 'drawing'],
    design: ['design', 'designer', 'ux', 'ui'],
    music: [
      'music', 'musician', 'musicians', 'band', 'metal', 'composer', 'singer', 'song',
    ],
    anime: ['anime', 'manga', 'doujin', 'comiket', 'otaku', 'voice acting', 'voiceacting'],
    gaming: ['gaming', 'game', 'games', 'video games', 'vrchat', 'vr', 'virtual reality'],
    vtuber: ['vtuber', 'vtubers', 'virtual youtuber', 'vt'],
    books: ['books', 'book', 'reading', 'literature', 'novel', 'poetry', 'poet', 'used books'],
    writing: ['writing', 'writer', 'translation', 'translator', 'substack'],
    media: [
      'media', 'journalism', 'journalist', 'news', 'youtube', 'streaming',
      'documentary', 'filmmaker', 'podcast', 'film', 'video',
    ],
    business: [
      'business', 'entrepreneur', 'startup', 'startups', 'executive', 'product',
      'founder',
    ],
    company: [
      'company', 'companies', 'organization', 'organisation', 'official', 'brand',
      'labs', 'platform', 'tech company', 'openai', 'google', 'alibaba',
      'deepmind', 'ssi', 'google cloud',
    ],
    politics: [
      'politics', 'political', 'diplomacy', 'diplomatic', 'international relations',
      'government', 'united nations', 'global', 'constitution',
    ],
    activism: [
      'activism', 'activist', 'advocacy', 'advocate', 'social justice',
      'human rights', 'immigration',
    ],
    lgbtq: ['lgbtq', 'lgbt', 'transgender', 'queer', 'crossdressing', 'femboy', 'pride'],
    r18: [
      'r18', 'r-18', 'r18+', '18+', 'nsfw', 'adult', 'adult content', 'adult-only',
      'porn', 'erotic', 'xxx', 'hentai',
    ],
    japan: ['japan', 'japanese', 'tokyo', 'osaka', 'kyoto'],
    china: ['china', 'chinese', 'beijing', 'shanghai', 'zhihu'],
    korea: ['korea', 'korean', 'seoul'],
    personal: [
      'personal', 'individual', 'anonymous', 'family', 'selfies', 'fitness',
      'food', 'friendship', 'sub account', 'creator',
    ],
  };

  const FOLLOWING_TAG_INDEX = new Map(
    FOLLOWING_TAGS.map((tag) => [tag.toLowerCase(), tag])
  );
  for (const [tag, aliases] of Object.entries(FOLLOWING_TAG_ALIASES)) {
    const canonical = FOLLOWING_TAG_INDEX.get(tag);
    if (!canonical) continue;
    for (const alias of aliases) FOLLOWING_TAG_INDEX.set(alias, canonical);
  }

  function canonicalFollowingTag(value) {
    const s = String(value == null ? '' : value)
      .replace(/<[^>]*>/g, ' ')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim()
      .replace(/^[#＃]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    return s ? FOLLOWING_TAG_INDEX.get(s) || '' : '';
  }

  function canonicalFollowingTags(raw) {
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? raw.split(/[,，;；\n]+/)
        : [];
    const out = [];
    const seen = new Set();
    for (const value of list) {
      const tag = canonicalFollowingTag(value);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
      if (out.length >= 4) break;
    }
    return out;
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
    FOLLOWING_TAGS,
    canonicalFollowingTag,
    canonicalFollowingTags,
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
