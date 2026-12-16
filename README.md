# RewindXM

RewindXM is a zero-build Chrome MV3 extension for X (x.com). It keeps three local lists in one drawer: the posts you have seen on Home, your X bookmarks, and the accounts you follow. It adds tags, notes, local OCR search, JSON/Markdown export, and rate-limited unbookmark and unfollow actions.

RewindXM is a fork of [yetone/rewind-for-x](https://github.com/yetone/rewind-for-x) (MIT). It is not affiliated with, endorsed by, or sponsored by X Corp.

- [Chrome Web Store](https://chromewebstore.google.com/detail/rewind-for-x/ejigodeghgpnkcicikcfmhiedgdecdal)
- [Website](https://rewindforx.com) and [中文首页](https://rewindforx.com/zh/)
- [Privacy policy](https://rewindforx.com/privacy/)

Requires Chrome 116 or newer.

## What it does

### Rewind

- Records a Home post once at least half of it has been on screen.
- Keeps the author, text, image and video URLs, quoted post, reposter, link, publish time, and seen time.
- Skips ads and keeps only the Home timeline. Profiles, threads, and search pages are not recorded.
- Keeps the newest 3,000 Home posts. Older posts are evicted first.

### Bookmarks

- Captures Bookmarks, BookmarkFolderTimeline, CreateBookmark, and DeleteBookmark responses made by X itself, and also supports a user-started paginated Auto-Sync after you open X Bookmarks once to calibrate the current query.
- Keeps bookmarks permanently and separately from the 3,000-post Home history.
- Adds tags and notes to each bookmark.
- Filters by images, videos, quotes, tagged, noted, or a specific tag.
- Exports the current filtered list as JSON or Markdown.
- Supports single and batch unbookmark with a second click to confirm. Actions are paced at 1.5 to 2.8 seconds with jitter and stop on HTTP 429, HTTP 401/403, network failure, or GraphQL codes 88, 32, 64, 326, and 353.

### Following

- Captures the Following response only when its `owner` matches the signed-in X user. The DOM fallback and Auto-Sync use the same check, so another user's Following page is never imported. Open your own Following page once before Auto-Sync so the current query template can be observed.
- Tracks when each followed account last appeared on your Home timeline.
- Filters by mutual, not mutual, unseen for 30 days, tagged, noted, or a specific tag.
- Adds tags and notes, and exports the current list as JSON or Markdown.
- Supports single and batch unfollow with a second click to confirm, the same pacing, and a strict response check against the requested user ID or handle.

### Across all tabs

- One Shadow DOM drawer with Rewind, Bookmarks, and Following tabs.
- Search by author, handle, post text, follow bio, tag, or note.
- Optional local OCR search for text inside post and bookmark images.
- Follows X's light, dim, and dark themes and lays out for narrow and touch screens.
- The toolbar button and `Alt+Shift+R` open the drawer on x.com.

## Local data model

Everything is stored in `chrome.storage.local` on the user's device. The extension uses `unlimitedStorage` because permanent bookmark and following lists can grow beyond the default quota.

The three lists and their sync cursors are scoped by X account:

- `rw:<uid>:items` for the 3,000-post Home history.
- `rw:<uid>:bookmarks` for bookmarks, including tags and notes.
- `rw:<uid>:following` for followed accounts, including tags, notes, and Home sightings.
- `rw:<uid>:syncCursors` for pagination cursors.
- `activeAccount` for the most recently used account namespace.

The numeric X user ID is read from X's `twid` cookie. If it is unavailable, the extension uses the local `anon` namespace and does not import Following. Legacy unscoped keys are migrated into the current account namespace.

A background service worker is the single writer for the three collections. Content-script operations are serialized per account and collection, and pending operations are replayed after storage snapshots. This keeps multiple tabs from overwriting each other's bookmarks, deletions, tags, or notes.

`intercept.js` runs in the MAIN world at `document_start` and only observes X responses. It does not execute commands from page messages. Active requests for Auto-Sync, unbookmark, and unfollow run in the isolated content script only after a user action.

## Privacy and network use

- No developer server, analytics, tracking, ads, or extension account. Lists, tags, notes, and OCR text never leave the device except as described below.
- The extension reads X's `twid` cookie to scope storage to the signed-in account and `ct0` to build the CSRF header for X requests. It does not store cookie values.
- Auto-Sync and the confirmed unbookmark/unfollow actions send requests directly to x.com using the user's existing X session. They send only the pagination cursor or the tweet/user identifier needed for that action. Tags, notes, and OCR text are not sent to X.
- With Search text in images on, the extension downloads images from `pbs.twimg.com` and language data from `cdn.jsdelivr.net`, then reads the text on the device. Images and OCR text are not uploaded.
- Export creates a JSON or Markdown file in the browser's downloads. The user chooses when to export.

See the [privacy policy](https://rewindforx.com/privacy/) for the full data inventory and deletion behavior.

## Install

### Chrome Web Store

[RewindXM on the Chrome Web Store](https://chromewebstore.google.com/detail/rewind-for-x/ejigodeghgpnkcicikcfmhiedgdecdal)

### Load the source

There is no build step.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this directory.
3. Open or refresh `https://x.com/home`, `https://x.com/i/bookmarks`, or `https://x.com/<your-handle>/following`.
4. Click the floating button, the toolbar icon, or press `Alt+Shift+R`.

The Playwright tests are not part of the extension package.

## Permissions

| Permission | Why |
| --- | --- |
| `storage` | Keeps the three local tables, tags, notes, cursors, settings, and OCR text. |
| `unlimitedStorage` | Bookmark and following lists are permanent and can outgrow the default 10 MB quota. |
| `offscreen` | Runs the bundled Tesseract.js recognizer in a Web Worker for local image-text search. |
| `https://x.com/*`, `https://twitter.com/*` | Runs the content script on X, reads the pages the user is on, and sends user-initiated sync/action requests to X. |

`minimum_chrome_version` is `116` because the extension uses an offscreen document with the `WORKERS` reason.

The extension loads no remote code. The OCR language model is data downloaded from jsDelivr; all JavaScript and WebAssembly ships in the package.

## Project layout

- `manifest.json`: MV3 manifest, ordered content scripts, permissions, and the MAIN-world interceptor.
- `intercept.js`: MAIN-world passive interceptor for X GraphQL and REST responses and request templates.
- `src/shared.js`: CJK-aware search normalization, route recognition, tag parsing, and JSON/Markdown exporters.
- `src/repo.js`: account keys, incremental operation merging, and the 3,000-item history FIFO.
- `src/graphql.js`: response-boundary parsers for Bookmarks and Following.
- `src/store.js`: in-memory tables for Home history, bookmarks, and following, with change events.
- `src/actions.js`: the paced action queue and strict GraphQL/REST response checks.
- `src/extract.js`: DOM extractors for posts and Following `UserCell` rows.
- `src/ui.js`: Shadow DOM styles, icons, and the drawer shell.
- `content.js`: isolated-world orchestration, persistence, sync, actions, and event handling.
- `background.js`: toolbar action, single-writer persistence, account migration, and the OCR pump.
- `ocr/`: the offscreen document and bundled Tesseract.js runtime.
- `test/`: Node unit/regression tests and Playwright behavior tests.
- `store/`, `site/`, `site-worker/`: Chrome Web Store copy, the website, and its Cloudflare Worker.

## Development and tests

There is no build step. After editing, reload the unpacked extension in `chrome://extensions`.

### Unit and regression tests

```bash
node --test test/unit.test.mjs test/fixes.test.mjs
```

### Playwright behavior tests

The Playwright tests launch Chromium with the unpacked extension and mock the X pages and GraphQL responses. They need `playwright` and a Chromium build available to Node. If Playwright is installed elsewhere, set `NODE_PATH` to its `node_modules` directory.

```bash
node test/e2e.mjs       # Home recording, drawer, search, filters, themes
node test/mobile.mjs    # phone layout and touch controls
node test/ocr.mjs       # local OCR download, recognition, search, and clearing
node test/features.mjs  # multi-tab writes, owner checks, sync resume, XSS, confirmed actions
```

The OCR test needs network access the first time so Tesseract.js can download its language data.

## Chrome Web Store and website

- `tools/pack.sh` builds `dist/rewind-for-x-<version>.zip` with only runtime files. It includes `intercept.js` and `src/`.
- `tools/store-assets.mjs` regenerates the store screenshots and promo images.
- `store/listing.md` has the store description, permission justifications, data-usage form, and privacy practices text.
- `store/privacy-policy.html` and `site/privacy/index.html` contain the privacy policy; the live copy is at <https://rewindforx.com/privacy/>.
- `site/` contains the English and Chinese landing pages. `site-worker/index.js` redirects the `www` host and is deployed with `npx wrangler deploy`.

## License

MIT. Based on [yetone/rewind-for-x](https://github.com/yetone/rewind-for-x). See [LICENSE](LICENSE).
