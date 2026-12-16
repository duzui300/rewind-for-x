# Chrome Web Store listing: RewindXM

Upload `dist/rewind-for-x-<version>.zip` (built by `tools/pack.sh`).
The name and short description come from `_locales/*/messages.json`.
The package includes `intercept.js` and `src/`; it does not include tests, tools, or store assets.

## Store listing tab

- **Name**: RewindXM — Rewind, Bookmarks & Following for X
- **Category**: Social & Communication → Social Networking (or "Tools")
- **Language**: English (default), plus Chinese (Simplified)
- **Screenshots** (1280×800): `store/screenshots/en-*.png`; for the Chinese listing, `zh_CN-*.png`. The current set focuses on Rewind; add Bookmarks and Following captures before submission if you want those lists in the listing.
- **Small promo tile** (440×280): `store/promo/en-small-440x280.png` / `zh_CN-small-440x280.png`
- **Marquee promo tile** (1400×560, optional): `store/promo/en-marquee-1400x560.png` / `zh_CN-marquee-1400x560.png`
- **Icon**: in the package (`icons/128.png`)
- **Privacy policy URL**: `https://rewindforx.com/privacy/`

### Detailed description: English

```
RewindXM keeps the X posts you have seen, your X bookmarks, and the accounts you follow in one local drawer. It is a Chrome extension for x.com that helps you find what the timeline replaced, organize what you saved, and clean up what you no longer need.

Three tabs, one drawer:

• Rewind. Once half of a Home post has been on screen, RewindXM keeps its author, text, images, quoted post, reposter, link and the time you saw it. Ads are skipped. The newest 3,000 posts are kept; older ones are removed first.
• Bookmarks. Open X Bookmarks once, then use Auto-Sync to page through your saved posts. Bookmarks are kept separately from the Home history and are never evicted. Add tags and notes, filter by media type, tag or note, and export the current list as JSON or Markdown.
• Following. Open your own Following page once to build a local list of the accounts you follow and to calibrate Auto-Sync. See who follows you back, when each account last appeared on your Home timeline, and filter for accounts you have not seen in 30 days. Add tags and notes and export the list as JSON or Markdown.
• AI tags (optional). In AI settings, choose an LLM endpoint or a TypeSafe Jev decision model endpoint (remote or local), edit the Following tag vocabulary, and optionally use the LLM to suggest tags from followed accounts. Click AI Tags to send only the public fields of the items you chose; LLM results include a one-line summary, while decision model results choose one tag per Following account without a note. Tags and summaries stay local and are marked in the drawer. AI results never follow, unfollow, bookmark or post for you; batch actions still need your confirmation.

Search across all three tabs by author, handle, text, bio, tag or note. Turn on Search text in images to find posts and bookmarks by the words inside their images. Recognition runs on your device; the first time, the recognition data is downloaded from jsDelivr and kept locally.

Cleanup is deliberate. Unbookmark and unfollow actions need a second click to confirm. They run one at a time with a 1.5 to 2.8 second random pause and stop immediately on an X rate limit, an auth error, a network failure, or an unconfirmed response. Nothing changes on X without your action.

Your X account only: the extension reads the current X account ID and keeps a separate local list for each account. Another user's Following page is not imported. The extension makes requests to X only when you start Auto-Sync or confirm an unbookmark or unfollow.

Private by design: posts, bookmarks, following data, tags, notes, sync cursors, AI settings and tag vocabulary, and OCR text are stored only in your browser's local extension storage on this device. Nothing is sent to the developer. AI tagging and tag suggestions are off by default; when you use them, selected public text (and your current tag list for suggestions) goes only to the endpoint you configure. No analytics, ads, tracking or extension sign-up. Clear any tab with two clicks; removing the extension deletes its local data.

Requires Chrome 116 or newer. RewindXM is an independent project, not affiliated with, endorsed by, or sponsored by X Corp.
```

### Detailed description: 简体中文

```
RewindXM 把你在 X 首页看到过的推文、X 书签和你关注的人放在同一个本机抽屉里。它是一个运行在 x.com 上的 Chrome 扩展，帮你找回被时间线顶掉的帖子，整理收藏，并清理不再需要的记录。

三个标签，一个抽屉：

• 回看：首页推文露出一半以上后，RewindXM 会记下作者、正文、图片、引用推文、转帖人、链接和看到的时间。广告会跳过。最多保留最近 3000 条，更早的会先删除。
• 书签：先打开一次 X 书签页，再用“自动同步”分页拉取已保存的推文。书签与首页历史分开保存，永不自动淘汰。可以加标签和备注，按媒体类型、标签或备注筛选，并把当前列表导出为 JSON 或 Markdown。
• 关注：先打开一次你自己的关注页，建立本机关注列表并校准“自动同步”。查看谁回关了你、每个账号最近一次出现在你首页的时间，并筛选 30 天没在首页见过的账号。可以加标签和备注，并导出为 JSON 或 Markdown。
• AI 标签（可选）：在 AI 设置里选择 LLM 接口或 TypeSafe Jev 决策模型接口（支持远程或本地），编辑关注标签词表，也可以让 LLM 扫描已关注账号并建议标签。点击“AI 标签”时只发送你所选项目的公开字段；LLM 结果必须包含一行摘要，决策模型则为每个关注账号选择一个标签、不返回备注。标签和摘要保存在本机，并在抽屉里标出。AI 结果不会代你关注、取关、收藏或发帖；批量操作仍需你确认。

三个标签都支持按作者、@用户名、正文、简介、标签或备注搜索。打开“搜索图中文字”后，还能按图片里的文字找到推文和书签。识别在本机完成；第一次会从 jsDelivr 下载识别数据并保存在本机。

清理需要你确认：取消书签和取关都要再点一次确认。操作逐条执行，每条之间随机等待 1.5 到 2.8 秒；遇到 X 限流、登录错误、网络失败或无法确认的响应会立即停止。没有你的操作，不会改变 X 上的任何内容。

只处理你的 X 账号：扩展读取当前 X 账号 ID，并为每个账号分开保存本机列表。不会导入别人的关注页。只有你启动“自动同步”，或确认取消书签/取关时，扩展才会向 X 发送请求。

隐私优先：推文、书签、关注数据、标签、备注、同步游标、AI 设置和标签词表，以及 OCR 文字只保存在本机浏览器的扩展存储里，不会发送给开发者。AI 标签和标签建议默认关闭；使用时，所选的公开文字（标签建议还包括当前标签列表）只会发送给你配置的接口。没有统计、广告、追踪，也不需要注册扩展账号。任意标签点两次即可清空；卸载扩展会删除全部本机数据。

需要 Chrome 116 或更新版本。RewindXM 是独立开发的项目，并非 X Corp. 的官方产品，也未获其认可或赞助。
```

## Privacy practices tab

### Single purpose

```
RewindXM helps a user keep and manage their own X history in the browser: posts seen on Home, bookmarks, and the accounts they follow, with local tags, notes, search, export, optional AI-assisted tagging, and user-confirmed unbookmark and unfollow actions.
```

### Permission justification: storage

```
Used to save the user's Home post history, bookmarks, following list, tags, notes, sync cursors, the active X account namespace, settings, and optional OCR text in chrome.storage.local on the user's device, so the lists survive page reloads and browser restarts. Data is scoped by the numeric X account ID read from X's twid cookie. No data is sent to the developer.
```

### Permission justification: unlimitedStorage

```
Bookmarks and the following list are permanent and can grow beyond Chrome's default extension storage quota. unlimitedStorage lets the extension keep those local lists and their user-added tags and notes without silently dropping data. It does not enable any additional collection or transmission.
```

### Permission justification: offscreen

```
Used only when the user turns on Search text in images. An offscreen document (reason WORKERS) runs the bundled Tesseract.js recognizer in a Web Worker to read the text in the images of Home posts and bookmarks on the device, so the drawer's search can find posts by the words in their images. The document is closed when the feature is off and the worker stops after 30 seconds without work.
```

### Host permission justification: https://x.com/*, https://twitter.com/*

```
The content script runs only on x.com (and twitter.com, which redirects to it). It reads the Home timeline posts and the user's own Bookmarks and Following pages to build the local lists, and draws the drawer. When the user starts Auto-Sync or confirms an unbookmark or unfollow, it sends that request directly to x.com using the user's existing X session. It does not run on any other site.

The extension has no required host permissions for other sites. With Search text in images turned on, it downloads the images of saved posts from pbs.twimg.com and the recognizer's language data from cdn.jsdelivr.net (a few MB, first use only); nothing is uploaded.
```

### Optional host permission: AI endpoint

```
AI tagging and tag suggestions are off by default. The extension declares optional host access for the LLM endpoint and/or TypeSafe decision model endpoint the user enters in AI settings. Chrome requests only that endpoint's host when the user saves or tests the active engine, or requests tag suggestions. An endpoint can be any HTTPS host, or localhost or 127.0.0.1 over HTTP for a local model. The user can revoke the grant in chrome://extensions. No AI request is made without an explicit click on AI Tags or Suggest tags with LLM. Tagging requests contain only the public fields of the items the user chose to process, plus the matching endpoint's API key (if set) in the Authorization header. Tag suggestion requests send the public profile fields of up to 24 followed accounts and the current tag list to the LLM endpoint. The developer does not operate the endpoint and does not receive the data.
```

### Remote code

```
No, I am not using remote code. All JavaScript and WebAssembly is included in the package. The only thing downloaded is the recognizer's language data (trained model files), which is data, not code. X's GraphQL query IDs and feature flags are request parameters observed in the page, not executable code.
```

### Data usage

Tick:

- [x] **Website content** (posts, bookmarks, following profiles, bios, images and links the user chose to keep)
- [x] **User activity** (which posts appeared on Home, when they were seen, and local sync/action status)

Leave health, financial and payment, authentication, personal communications, location, and web history unticked.

The extension stores these categories locally and does not send them to the developer. It reads the existing X session cookies only to identify the account and authorize requests to X; it does not store passwords or authentication tokens.

AI tagging and tag suggestions are opt-in and user-directed. When the user clicks AI Tags, the extension sends the selected public profile fields or post text to the active endpoint the user configured, with the matching API key (if set). When the user clicks Suggest tags with LLM, it sends up to 24 followed accounts' public profile fields and the current tag list to the LLM endpoint. The developer does not receive this data and does not operate the endpoint. Generated tags and optional summaries are stored locally.

The stored profile and post fields are public X content. The extension also keeps the numeric X account ID used as a local namespace; it does not store contact details, passwords, or authentication tokens.

Then tick all three certifications:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

### Privacy policy URL

```
https://rewindforx.com/privacy/
```
