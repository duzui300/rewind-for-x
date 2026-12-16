(() => {
  'use strict';

  function unwrapTweet(result) {
    if (!result || typeof result !== 'object') return null;
    if (result.__typename === 'TweetWithVisibilityResults' && result.tweet) return result.tweet;
    if (result.tweet && result.tweet.legacy) return result.tweet;
    return result;
  }

  function extractUserFields(userRes) {
    if (!userRes || typeof userRes !== 'object') return null;
    const u = userRes.result || userRes;
    const legacy = u.legacy || {};
    const core = u.core || {};
    const avatarObj = u.avatar || {};
    const handle = core.screen_name || legacy.screen_name || '';
    if (!handle) return null;
    const name = core.name || legacy.name || handle;
    const avatar = avatarObj.image_url || legacy.profile_image_url_https || '';
    const followsYou =
      typeof u.relationship_perspectives?.followed_by === 'boolean'
        ? u.relationship_perspectives.followed_by
        : typeof legacy.followed_by === 'boolean'
          ? legacy.followed_by
          : null;
    const legacyBio = typeof legacy.description === 'string' ? legacy.description : null;
    const profileBio = typeof u.profile_bio?.description === 'string' ? u.profile_bio.description : null;
    const hasProfile = !!u.legacy || !!u.profile_bio;
    const bio = legacyBio !== null ? legacyBio : profileBio !== null ? profileBio : '';
    const bioKnown = legacyBio !== null || profileBio !== null || hasProfile;
    return {
      userId: String(u.rest_id || legacy.id_str || ''),
      handle,
      name,
      avatar,
      bio,
      bioKnown,
      followsYou,
      followersCount: typeof legacy.followers_count === 'number' ? legacy.followers_count : null,
      followingCount: typeof legacy.friends_count === 'number' ? legacy.friends_count : null,
      statusesCount: typeof legacy.statuses_count === 'number' ? legacy.statuses_count : null,
      verified: Boolean(u.is_blue_verified || legacy.verified),
    };
  }

  function extractMediaFromLegacy(legacy) {
    const media = [];
    const list = legacy?.extended_entities?.media || legacy?.entities?.media || [];
    for (const m of list) {
      const src =
        m.type === 'video' || m.type === 'animated_gif'
          ? m.media_url_https || ''
          : m.media_url_https || '';
      if (!src) continue;
      const tagged =
        (m.type === 'video' || m.type === 'animated_gif') && !/video_thumb/.test(src)
          ? `${src}#video_thumb`
          : src;
      if (!media.includes(tagged)) media.push(tagged);
      if (media.length === 4) break;
    }
    return media;
  }

  function parseTweetResult(rawResult) {
    const tweet = unwrapTweet(rawResult);
    if (!tweet || !tweet.legacy) return null;
    const legacy = tweet.legacy;
    const id = String(tweet.rest_id || legacy.id_str || '');
    if (!id) return null;

    const user = extractUserFields(tweet.core?.user_results);
    if (!user) return null;

    const noteText = tweet.note_tweet?.note_tweet_results?.result?.text;
    const text = String(noteText || legacy.full_text || '').trim();

    let quote = null;
    const qRaw = tweet.quoted_status_result?.result;
    const qTweet = unwrapTweet(qRaw);
    if (qTweet?.legacy) {
      const qUser = extractUserFields(qTweet.core?.user_results);
      const qText = qTweet.note_tweet?.note_tweet_results?.result?.text || qTweet.legacy.full_text || '';
      if (qText) {
        quote = { name: qUser?.name || qUser?.handle || '', text: String(qText).trim() };
      }
    }

    let postedAt = '';
    if (legacy.created_at) {
      const parsed = Date.parse(legacy.created_at);
      if (!Number.isNaN(parsed)) postedAt = new Date(parsed).toISOString();
    }

    return {
      id,
      url: `https://x.com/${user.handle}/status/${id}`,
      handle: user.handle,
      name: user.name,
      avatar: user.avatar,
      text,
      quote,
      media: extractMediaFromLegacy(legacy),
      context: '',
      postedAt,
    };
  }

  function collectInstructions(json, kind) {
    if (!json || typeof json !== 'object') return [];
    const d = json.data || {};
    if (kind === 'bookmarks') {
      return (
        d.bookmark_timeline_v2?.timeline?.instructions ||
        d.bookmark_timeline?.timeline?.instructions ||
        d.bookmark_collection_timeline?.timeline?.instructions ||
        []
      );
    }
    if (kind === 'following') {
      return (
        d.user?.result?.timeline?.timeline?.instructions ||
        d.user?.result?.timeline_v2?.timeline?.instructions ||
        []
      );
    }
    return [];
  }

  function walkEntries(instructions) {
    const entries = [];
    for (const ins of instructions || []) {
      if (Array.isArray(ins?.entries)) entries.push(...ins.entries);
      if (ins?.entry) entries.push(ins.entry);
      if (Array.isArray(ins?.moduleItems)) {
        for (const mi of ins.moduleItems) {
          const entry = mi?.item || mi;
          if (entry) entries.push(entry);
        }
      }
    }
    return entries;
  }

  function parseBookmarksResponse(json) {
    const items = [];
    let cursor = null;
    const entries = walkEntries(collectInstructions(json, 'bookmarks'));
    for (const entry of entries) {
      const content = entry?.content;
      if (!content) continue;
      if (content.cursorType === 'Bottom' && typeof content.value === 'string') {
        cursor = content.value;
        continue;
      }
      const tweetRes = content.itemContent?.tweet_results?.result;
      if (tweetRes) {
        const parsed = parseTweetResult(tweetRes);
        if (parsed) items.push(parsed);
      }
    }
    return { items, cursor };
  }

  function parseFollowingResponse(json) {
    const users = [];
    let cursor = null;
    const rawUser = json?.data?.user?.result;
    const ownerId = String(rawUser?.rest_id || rawUser?.legacy?.id_str || '');
    const ownerHandle = rawUser?.core?.screen_name || rawUser?.legacy?.screen_name || '';
    // Current Following responses put only timeline under data.user.result, so
    // the owner is usually absent. The caller verifies the request target.
    const owner = ownerId || ownerHandle ? { userId: ownerId, handle: ownerHandle } : null;
    const entries = walkEntries(collectInstructions(json, 'following'));
    for (const entry of entries) {
      const content = entry?.content;
      if (!content) continue;
      if (content.cursorType === 'Bottom' && typeof content.value === 'string') {
        cursor = content.value;
        continue;
      }
      const userRes = content.itemContent?.user_results?.result;
      if (userRes) {
        const parsed = extractUserFields(userRes);
        if (parsed) users.push(parsed);
      }
    }
    return { users, cursor, owner };
  }

  const api = {
    parseBookmarksResponse,
    parseFollowingResponse,
    parseTweetResult,
    extractUserFields,
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { graphql: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
