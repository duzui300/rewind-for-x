# RewindXM

RewindXM is a zero-build Chrome MV3 extension for X (x.com). It keeps three local lists in one drawer: the posts you have seen on Home, your X bookmarks, and the accounts you follow. On top of the original Home timeline archive, this fork adds bookmarks and Following management, tags and notes, exports, rate-limited cleanup actions, and optional AI tagging with an LLM or a TypeSafe decision model.

This is a standalone personal fork of [yetone/rewind-for-x](https://github.com/yetone/rewind-for-x) (MIT). It is not affiliated with, endorsed, or sponsored by X Corp.

- [Download the latest release](https://github.com/duzui300/rewind-for-x/releases/latest)
- [Upstream repository](https://github.com/yetone/rewind-for-x)
- Privacy policy: [site/privacy/index.html](site/privacy/index.html)

Requires Chrome 116 or newer.

## What this fork adds

### Bookmarks and Following tabs

- Account-scoped Bookmarks and Following tabs stored under the signed-in X account.
- Passive capture of X's own bookmarks and Following responses, plus a user-started Auto-Sync that replays the captured query template and resumes from saved cursors.
- Tags, notes, filters, and search across bookmarks and followed accounts.
- Tracks mutual status and when each followed account last appeared on your Home timeline.
- JSON and Markdown export for the current filtered list.
- Single and batch unbookmark or unfollow actions with a second-click confirmation, 1.5 to 2.8 second pacing, and an immediate stop on rate limits, auth errors, network failures, or unconfirmed responses.
- Local OCR search for text inside post and bookmark images, using the bundled Tesseract.js runtime.

### AI-assisted tagging

- Off until you configure an engine in the extension's AI settings page.
- Two engines are supported.
  - An OpenAI-compatible chat endpoint with an API base URL, model ID, and API key.
  - A TypeSafe Jev decision model endpoint with a base URL including `/v1`, a model ID such as `typesafe/jev-latest`, and an optional API key for local servers.
- Runs only when you click AI Tags. It processes the current filtered list, or selected items in batch mode, in batches of up to 200 items per click.
- Without a selection, each click takes up to 200 untagged items first. Once everything is tagged, later clicks rotate through the oldest AI-tagged items so repeated clicks cover the whole list.
- Following classification uses the active tag vocabulary. The editable default list has 31 tags, including R18. You can add or remove up to 200 tags of 24 characters each, or reset to the defaults.
- LLM results must include a summary. Decision model results choose one tag per account and leave the summary empty.
- Bookmark tagging and tag suggestions always use the LLM endpoint, even when the decision engine is selected for Following.
- "Suggest tags with LLM" samples up to 24 followed accounts, preferring accounts with a loaded bio, and adds up to 10 suggested tags to the editor.
- Sends only public fields. For Following that is the display name, handle, and bio. For bookmarks that is the post text, quoted author and text, author handle and name, and post ID.
- API keys stay in `chrome.storage.local` and are sent only to their matching endpoint in the `Authorization` header.

### Following sync fixes

- Reads bios from both current `profile_bio` payloads and legacy profile fields.
- Records whether a bio was actually loaded, filters stale DOM "Click to Follow" text, and resets the Following cursor after the upgrade so Auto-Sync backfills missing bios.
- Validates Following responses by the request target (`userId` or `screenName`) instead of an outer result owner that current X responses omit. Owner-less timeline responses are accepted, while explicit mismatched owners are rejected.
- Replays the captured HTTP method for Auto-Sync and checks that the response contains a Following timeline before importing.

### Persistence and hardening

- A background service worker is the single writer for bookmarks and Following collections. Content-script operations are serialized per account and collection, and pending operations are replayed after storage snapshots.
- Cross-tab writes, confirmed actions, tag rendering, and GraphQL response checks are covered by Node and Playwright tests.
- Everything stays local. No developer server, analytics, tracking, ads, or extension account.

## Install

### From a release

1. Download `rewind-for-x-<version>.zip` from [Releases](https://github.com/duzui300/rewind-for-x/releases).
2. Unzip it into a local folder.
3. Open `chrome://extensions` and turn on **Developer mode**.
4. Click **Load unpacked** and choose the unzipped folder.
5. Open or refresh `https://x.com/home`, `https://x.com/i/bookmarks`, or `https://x.com/<your-handle>/following`.

### From source

There is no build step.

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose this directory.
3. Open or refresh `https://x.com/home`, `https://x.com/i/bookmarks`, or `https://x.com/<your-handle>/following`.
4. Click the floating button, the toolbar icon, or press `Alt+Shift+R`.
5. For AI tags, open the extension's options, choose an engine, configure the LLM endpoint and/or decision model endpoint, and edit the Following tag list.

The Playwright tests are not part of the extension package.

## AI settings

Open the extension's options from the drawer's AI settings button or `chrome://extensions`.

- **Following tagging engine** chooses LLM or Decision model for AI Tags on Following accounts.
- **LLM endpoint** uses an OpenAI-compatible base URL, model ID, and required API key. It handles bookmark tags, Following tags when LLM is selected, and tag suggestions.
- **Decision model endpoint** uses a TypeSafe System One base URL such as `https://api.typesafe.ai/v1` or `http://127.0.0.1:3425/v1`, a model ID such as `typesafe/jev-latest`, and an optional key. It handles Following classification only.
- **Following tag vocabulary** lets you add, remove, reset, and save tags, or request LLM suggestions from followed accounts.
- **Save** and **Test connection** request host access for the selected endpoint only. Chrome also requests access to the LLM host when you suggest tags.

## Privacy and network use

- All lists, tags, notes, settings, tag vocabulary, and OCR text stay in `chrome.storage.local` on the user's device.
- The extension reads X's `twid` cookie to scope storage to the signed-in account and `ct0` to build the CSRF header for X requests. It does not store cookie values.
- Auto-Sync and confirmed unbookmark or unfollow actions send requests directly to x.com using the existing X session. Tags, notes, and OCR text are not sent to X.
- AI tagging is off by default. Tagging requests send only public fields of the chosen items to the active endpoint. Tag suggestions send public profile fields for up to 24 followed accounts and the current tag list to the LLM endpoint.
- With Search text in images on, the extension downloads images from `pbs.twimg.com` and language data from `cdn.jsdelivr.net`, then reads the text on the device.
- See the full [privacy policy](site/privacy/index.html) for data inventory, deletion behavior, and the exact AI data flows.

## Project layout

- `manifest.json`: MV3 manifest, permissions, and ordered content scripts.
- `intercept.js`: MAIN-world passive interceptor for X GraphQL and REST responses and request templates.
- `src/shared.js`: search normalization, routes, tag parsing, default Following tag vocabulary, and exporters.
- `src/repo.js`: account keys, incremental operation merging, and the 3,000-item Home history FIFO.
- `src/graphql.js`: response-boundary parsers for Bookmarks and Following.
- `src/store.js`: in-memory tables for Home history, bookmarks, and following, with change events.
- `src/actions.js`: paced action queue and strict GraphQL/REST response checks.
- `src/extract.js`: DOM extractors for posts and Following `UserCell` rows.
- `src/ui.js`: Shadow DOM styles, icons, and drawer shell.
- `src/ai.js`: LLM and TypeSafe decision model requests, tag and suggestion prompts, and response parsing.
- `options.html`, `options.css`, `options.js`: AI settings page for engines, endpoints, keys, tag vocabulary, suggestions, and connection tests.
- `content.js`: isolated-world orchestration, persistence, sync, actions, and event handling.
- `background.js`: toolbar action, single-writer persistence, account migration, OCR pump, and AI request dispatch.
- `ocr/`: offscreen document and bundled Tesseract.js runtime.
- `test/`: Node unit and regression tests plus Playwright behavior tests.
- `tools/pack.sh`: builds the release zip in `dist/`.

## Development and tests

After editing, reload the unpacked extension in `chrome://extensions`.

### Unit and regression tests

```bash
node --test test/unit.test.mjs test/fixes.test.mjs test/ai.test.mjs
```

### Playwright behavior tests

These launch Chromium with the unpacked extension and mock X pages and GraphQL responses. They need `playwright` and a Chromium build available to Node. If Playwright is installed elsewhere, set `NODE_PATH` to its `node_modules` directory.

```bash
node test/e2e.mjs       # Home recording, drawer, search, filters, themes
node test/mobile.mjs    # phone layout and touch controls
node test/ocr.mjs       # local OCR download, recognition, search, and clearing
node test/features.mjs  # multi-tab writes, owner checks, sync resume, XSS, confirmed actions
node test/ai-ui.mjs     # AI settings, tag editing/suggestions, LLM and decision engines, privacy boundary
node test/ai-batch.mjs  # AI Tags rotates through untagged items, then oldest tags
```

The OCR test needs network access the first time so Tesseract.js can download its language data.

### Packaging a release

```bash
sh tools/pack.sh
```

This writes `dist/rewind-for-x-<version>.zip` with only the runtime files needed to load the extension.

## License

MIT. Based on [yetone/rewind-for-x](https://github.com/yetone/rewind-for-x). See [LICENSE](LICENSE).
