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

  // Default vocabulary for AI tags on followed accounts. Users can edit the
  // active list; this list seeds it and is restored by the reset button.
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

  const MAX_FOLLOWING_TAGS = 200;
  const MAX_FOLLOWING_TAG_LEN = 24;

  // Short descriptions guide the decision model's choice criteria for the
  // default tags. Custom tags use their name alone.
  const FOLLOWING_TAG_CRITERIA = {
    AI: 'Works on or writes about artificial intelligence, LLMs, agents, or AI products.',
    'Machine Learning': 'Works on machine learning, deep learning, models, data science, or ML engineering.',
    Research: 'Does research, publishes papers, or works in a research lab or R&D group.',
    Science: 'Focuses on natural science, physics, mathematics, neuroscience, or other scientific fields.',
    Robotics: 'Works on robots, robotic systems, or embodied AI.',
    Software: 'Builds software, programs, or writes about coding, developer tools, or engineering.',
    'Open Source': 'Builds or maintains open-source software or communities.',
    Technology: 'Covers technology products, platforms, cloud computing, or the tech industry.',
    Data: 'Works with data, analytics, databases, or data science.',
    Academia: 'Works at a university as a professor, researcher, or student researcher.',
    Education: 'Teaches, writes educational content, or shares learning resources.',
    Art: 'Creates or shares visual art, illustration, design, or creative work.',
    Illustration: 'Draws or posts illustrations, paintings, drawings, or character art.',
    Design: 'Focuses on design, UX, UI, or product design.',
    Music: 'Makes music, plays in a band, sings, composes, or writes about music.',
    Anime: 'Posts about anime, manga, doujin, or Japanese pop culture.',
    Gaming: 'Covers or makes video games, VR, or gaming culture.',
    VTuber: 'Is a VTuber or works on virtual streamers.',
    Books: 'Writes, reads, reviews, or talks about books and literature.',
    Writing: 'Writes essays, newsletters, stories, translation, or other text.',
    Media: 'Works in media, journalism, news, podcasts, film, or streaming.',
    Business: 'Works in business, startups, entrepreneurship, leadership, or products.',
    Company: 'Is an official account for a company, brand, organization, or lab.',
    Politics: 'Covers or works in politics, government, diplomacy, or public policy.',
    Activism: 'Works on activism, advocacy, social justice, or human rights.',
    LGBTQ: 'Focuses on LGBTQ identity, community, or culture.',
    R18: 'Posts adult or NSFW content.',
    Japan: 'Is based in Japan or posts primarily about Japan and Japanese culture.',
    China: 'Is based in China or posts primarily about China and Chinese culture.',
    Korea: 'Is based in Korea or posts primarily about Korea and Korean culture.',
    Personal: 'Is a personal, individual, fan, or non-official account.',
  };

  // Aliases cover plural forms, spelling variants, and the free-form tags
  // older AI runs produced. Aliases apply only while their default tag is in
  // the active catalog, and never override an active custom tag.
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

  function cleanFollowingTag(value) {
    return String(value == null ? '' : value)
      .replace(/<[^>]*>/g, ' ')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .trim()
      .replace(/^[#＃]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_FOLLOWING_TAG_LEN)
      .trim();
  }

  function normalizeFollowingCatalog(raw) {
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? raw.split(/[,，;；\n]+/)
        : [];
    const out = [];
    const seen = new Set();
    for (const value of list) {
      const tag = cleanFollowingTag(value);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
      if (out.length >= MAX_FOLLOWING_TAGS) break;
    }
    return out;
  }

  function buildFollowingTagIndex(catalog = FOLLOWING_TAGS) {
    const active = normalizeFollowingCatalog(catalog);
    const index = new Map();
    for (const tag of active) index.set(tag.toLowerCase(), tag);
    for (const tag of active) {
      const aliases = FOLLOWING_TAG_ALIASES[tag.toLowerCase()];
      if (!aliases) continue;
      for (const alias of aliases) {
        if (!index.has(alias)) index.set(alias, tag);
      }
    }
    return index;
  }

  function canonicalFollowingTag(value, catalog = FOLLOWING_TAGS) {
    const s = cleanFollowingTag(value).toLowerCase();
    if (!s) return '';
    return buildFollowingTagIndex(catalog).get(s) || '';
  }

  function canonicalFollowingTags(raw, catalog = FOLLOWING_TAGS) {
    const index = buildFollowingTagIndex(catalog);
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === 'string'
        ? raw.split(/[,，;；\n]+/)
        : [];
    const out = [];
    const seen = new Set();
    for (const value of list) {
      const s = cleanFollowingTag(value).toLowerCase();
      const tag = s ? index.get(s) || '' : '';
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
      if (out.length >= 4) break;
    }
    return out;
  }

  function followingTagCriteria(catalog = FOLLOWING_TAGS) {
    const criteria = {};
    for (const tag of normalizeFollowingCatalog(catalog)) {
      criteria[tag] = FOLLOWING_TAG_CRITERIA[tag] || null;
    }
    return criteria;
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
    MAX_FOLLOWING_TAGS,
    MAX_FOLLOWING_TAG_LEN,
    normalizeFollowingCatalog,
    canonicalFollowingTag,
    canonicalFollowingTags,
    followingTagCriteria,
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
