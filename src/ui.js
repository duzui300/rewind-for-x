(() => {
  'use strict';

  const svg = (d, cls = '') =>
    `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;

  const ICONS = {
    REWIND: svg('M12 3.5a8.5 8.5 0 1 1-8.3 10.3h2.06A6.5 6.5 0 1 0 7.4 7.4L10 10H3.5V3.5l2.5 2.5A8.47 8.47 0 0 1 12 3.5Zm-1 4.25h1.75v4.27l3.13 1.8-.88 1.52-4-2.31V7.75Z'),
    CLOSE: svg('M6.4 5 12 10.6 17.6 5 19 6.4 13.4 12 19 17.6 17.6 19 12 13.4 6.4 19 5 17.6 10.6 12 5 6.4Z'),
    SEARCH: svg('M10.25 3.75a6.5 6.5 0 1 0 3.96 11.65l4.32 4.32 1.41-1.41-4.32-4.32A6.5 6.5 0 0 0 10.25 3.75Zm-4.5 6.5a4.5 4.5 0 1 1 9 0 4.5 4.5 0 0 1-9 0Z', 'lead'),
    TRASH: svg('M9 3h6l1 2h4v2H4V5h4l1-2Zm-3 6h2l.8 10h6.4L16 9h2l-.95 12H6.95L6 9Zm4 1.5h1.5V17H10v-6.5Zm2.5 0H14V17h-1.5v-6.5Z'),
    REPOST_PATH: 'M4.5 3.88 8.93 8.02 7.57 9.48 5.5 7.55V16c0 1.1.9 2 2 2H13v2H7.5c-2.21 0-4-1.79-4-4V7.55L1.43 9.48.07 8.02 4.5 3.88ZM16.5 6H11V4h5.5c2.21 0 4 1.79 4 4v8.45l2.07-1.93 1.36 1.46-4.43 4.14-4.43-4.14 1.36-1.46 2.07 1.93V8c0-1.1-.9-2-2-2Z',
    PLAY: svg('M8 5.14v13.72L19 12 8 5.14Z'),
    OCR: svg('M3.5 3.5h5v2h-3v3h-2v-5Zm12 0h5v5h-2v-3h-3v-2Zm-12 12h2v3h3v2h-5v-5Zm15 0h2v5h-5v-2h3v-3ZM8 8h8v2h-3v6h-2v-6H8V8Z', 'glyph'),
    AI: svg('M12 2.5l1.9 5.2 5.2 1.9-5.2 1.9L12 16.7l-1.9-5.2-5.2-1.9 5.2-1.9L12 2.5Zm6.5 11.5l.9 2.3 2.3.9-2.3.9-.9 2.3-.9-2.3-2.3-.9 2.3-.9.9-2.3Z'),
    BOOKMARK: svg('M4 4.5C4 3.12 5.12 2 6.5 2h11C18.88 2 20 3.12 20 4.5v18.44l-8-5.71-8 5.71V4.5Z'),
    USERS: svg('M7.5 11.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Zm9 0a3 3 0 1 1 0-6 3 3 0 0 1 0 6ZM1 19.5c0-3 2.9-5 6.5-5s6.5 2 6.5 5v1H1v-1Zm14 1v-1c0-1.5-.5-2.8-1.4-3.8.8-.2 1.7-.4 2.6-.4 3.2 0 5.8 1.8 5.8 4.4v.8H15Z'),
  };

  const CSS = `
    :host { all: initial; }
    :host {
      --bg: #fff; --fg: #0f1419; --muted: #536471; --line: #eff3f4; --edge: #cfd9de;
      --hover: rgba(15,20,25,.03); --press: rgba(15,20,25,.1); --field: #eff3f4; --accent: #1d9bf0; --danger: #f4212e; --ok: #00ba7c;
      --sheet-edge: transparent; --sheet-shadow: 0 0 30px rgba(101,119,134,.22), 0 0 4px rgba(101,119,134,.12);
      --dock-bg: rgba(255,255,255,.85); --dock-glow: 0 0 15px rgba(101,119,134,.2), 0 0 3px 1px rgba(101,119,134,.15);
      font: 15px/20px TwitterChirp, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      color: var(--fg); -webkit-font-smoothing: antialiased;
    }
    :host([data-theme="dim"]) {
      --bg: #15202b; --fg: #f7f9f9; --muted: #8b98a5; --line: #38444d; --edge: #536471;
      --hover: rgba(247,249,249,.03); --press: rgba(247,249,249,.1); --field: #273340;
      --sheet-edge: #38444d; --sheet-shadow: none;
      --dock-bg: rgba(21,32,43,.65); --dock-glow: 0 0 15px rgba(255,255,255,.2), 0 0 3px 1px rgba(255,255,255,.15);
    }
    :host([data-theme="dark"]) {
      --bg: #000; --fg: #e7e9ea; --muted: #71767b; --line: #2f3336; --edge: #4b4e52;
      --hover: rgba(231,233,234,.03); --press: rgba(231,233,234,.1); --field: #202327;
      --sheet-edge: #2f3336; --sheet-shadow: none;
      --dock-bg: rgba(0,0,0,.65); --dock-glow: 0 0 15px rgba(255,255,255,.2), 0 0 3px 1px rgba(255,255,255,.15);
    }
    * { box-sizing: border-box; }
    svg { width: 20px; height: 20px; fill: currentColor; display: block; flex: none; }
    button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
    input, textarea { font: inherit; color: var(--fg); }
    :focus { outline: none; }
    :focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

    .fab {
      position: fixed; right: 20px; bottom: 20px; z-index: 2147483000;
      width: 55px; height: 55px; border-radius: 16px; display: grid; place-items: center;
      background: var(--dock-bg); color: var(--fg); border: 1px solid var(--edge); box-shadow: var(--dock-glow);
      -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px);
      transition: background-color .2s ease, transform .12s cubic-bezier(.23,1,.32,1);
    }
    .fab svg { width: 28px; height: 28px; }
    .fab:active { transform: scale(.97); }
    .fab[hidden] { display: none; }
    @media (hover: hover) and (pointer: fine) { .fab:hover { background: var(--field); } }

    .panel {
      position: fixed; top: 0; right: 0; bottom: 0; z-index: 2147483001;
      width: min(460px, 100vw); display: flex; flex-direction: column;
      background: var(--bg); border-left: 1px solid var(--sheet-edge); box-shadow: var(--sheet-shadow);
      transform: translateX(100%); visibility: hidden;
      transition: transform .18s cubic-bezier(.23,1,.32,1), visibility 0s linear .18s;
    }
    .panel.open {
      transform: none; visibility: visible;
      transition: transform .26s cubic-bezier(.23,1,.32,1), visibility 0s;
    }
    @media (prefers-reduced-motion: reduce) {
      .panel { transform: none; opacity: 0; transition: opacity .18s ease, visibility 0s linear .18s; }
      .panel.open { opacity: 1; transition: opacity .18s ease, visibility 0s; }
    }

    header { padding: env(safe-area-inset-top, 0px) 16px 10px; border-bottom: 1px solid var(--line); }
    .row { display: flex; align-items: center; gap: 4px; height: 48px; }
    h2 { margin: 0; font-size: 19px; line-height: 24px; font-weight: 800; }
    .count { margin-left: 6px; color: var(--muted); font-size: 14px; font-variant-numeric: tabular-nums; }
    .spacer { flex: 1; }

    .tabs { display: flex; gap: 4px; margin: 0 -16px 10px; padding: 0 16px; border-bottom: 1px solid var(--line); }
    .tab {
      flex: 1; height: 38px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      font-size: 14px; font-weight: 700; color: var(--muted); position: relative;
      transition: color .15s ease, background-color .15s ease;
    }
    .tab:hover { background: var(--hover); color: var(--fg); }
    .tab[aria-selected="true"] { color: var(--fg); }
    .tab[aria-selected="true"]::after {
      content: ""; position: absolute; left: 16%; right: 16%; bottom: 0; height: 3px;
      border-radius: 999px; background: var(--accent);
    }
    .tab .badge { font-size: 12px; color: var(--muted); font-weight: 600; }

    .icon {
      height: 36px; min-width: 36px; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      color: var(--fg); transition: background-color .2s ease, color .2s ease;
    }
    .icon:active { background: var(--press); }
    .clear { color: var(--muted); }
    .clear .label { display: none; font-size: 13px; font-weight: 700; }
    .clear.armed { color: var(--danger); padding: 0 12px 0 10px; background: rgba(244,33,46,.1); }
    .clear.armed .label { display: inline; }
    @media (hover: hover) and (pointer: fine) {
      .icon:hover { background: var(--hover); }
      .clear:hover { color: var(--danger); background: rgba(244,33,46,.1); }
    }

    .field { position: relative; }
    .field .lead { position: absolute; left: 14px; top: 11px; width: 18px; height: 18px; color: var(--muted); pointer-events: none; }
    .search {
      width: 100%; height: 40px; padding: 0 46px 0 40px; border-radius: 999px;
      border: 1px solid transparent; background: var(--field); color: var(--fg); font: inherit; outline: none;
    }
    .search:focus { border-color: var(--accent); background: var(--bg); }
    .search:focus + .lead { color: var(--accent); }
    .search::placeholder { color: var(--muted); }
    .search::-webkit-search-cancel-button { display: none; }

    .ocr {
      position: absolute; right: 2px; top: 2px; width: 36px; height: 36px; border-radius: 999px;
      display: grid; place-items: center; color: var(--muted); transition: background-color .2s ease, color .2s ease;
    }
    .ocr[hidden] { display: none; }
    .ocr svg { grid-area: 1 / 1; }
    .ocr .glyph { width: 18px; height: 18px; }
    .ocr[aria-pressed="true"] { color: var(--accent); }
    .ocr.error { color: var(--danger); }
    .ring { width: 32px; height: 32px; transform: rotate(-90deg); opacity: 0; transition: opacity .2s ease; }
    .ring circle { fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
    .ring .track { opacity: .2; }
    .ring .bar { stroke-dasharray: 100; transition: stroke-dashoffset .2s linear; }
    .ocr.loading .ring { opacity: 1; }

    .chips {
      display: flex; flex-wrap: wrap; gap: 6px; margin: 10px -16px 0; padding: 0 16px;
    }
    .tagbar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
      margin: 10px -16px 0; padding: 8px 16px 2px; border-top: 1px solid var(--line);
      max-height: 150px; overflow-y: auto; scrollbar-width: thin;
    }
    .tagbar::-webkit-scrollbar { width: 6px; }
    .tagbar::-webkit-scrollbar-thumb { background: var(--edge); border-radius: 3px; }
    .toolbar {
      display: flex; gap: 6px; margin: 10px -16px 0; padding: 0 16px; overflow-x: auto; scrollbar-width: none;
    }
    .toolbar::-webkit-scrollbar { display: none; }
    .tagbar[hidden], .toolbar[hidden] { display: none; }
    .group-label {
      flex: none; margin-right: 2px; color: var(--muted); font-size: 12px; font-weight: 800;
    }
    .chip, .tag-chip {
      flex: none; height: 30px; padding: 0 12px; border-radius: 999px; border: 1px solid var(--edge);
      font-size: 13px; line-height: 28px; font-weight: 700; color: var(--fg);
      transition: background-color .12s ease, color .12s ease, border-color .12s ease;
    }
    .chip[aria-pressed="true"], .tag-chip[aria-pressed="true"] { background: var(--fg); border-color: var(--fg); color: var(--bg); }
    .tbtn {
      flex: none; height: 28px; padding: 0 10px; border-radius: 999px; border: 1px solid var(--edge);
      font-size: 12px; font-weight: 700; color: var(--fg); background: var(--bg);
      display: inline-flex; align-items: center; gap: 4px;
    }
    .tbtn:hover { background: var(--hover); }
    .tbtn:disabled { opacity: .45; cursor: not-allowed; }
    .tbtn.primary { border-color: var(--accent); color: var(--accent); }
    .tbtn.danger { border-color: var(--danger); color: var(--danger); }
    .tbtn.danger.armed { background: var(--danger); color: #fff; }
    .tbtn.active { background: var(--fg); color: var(--bg); border-color: var(--fg); }

    .status-banner {
      padding: 8px 16px; font-size: 13px; border-bottom: 1px solid var(--line);
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      background: var(--field); color: var(--fg);
    }
    .status-banner[hidden] { display: none; }
    .status-banner.error { background: rgba(244,33,46,.12); color: var(--danger); }
    .status-banner.ok { background: rgba(0,186,124,.12); color: var(--ok); }

    .list { flex: 1; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; padding-bottom: env(safe-area-inset-bottom, 0px); }
    .sep {
      position: sticky; top: 0; z-index: 1; padding: 8px 16px 6px;
      font-size: 13px; line-height: 16px; font-weight: 700; color: var(--muted);
      background: var(--bg); border-bottom: 1px solid var(--line);
    }

    .card-wrap { border-bottom: 1px solid var(--line); }
    .card {
      display: flex; gap: 12px; padding: 12px 16px; color: inherit; text-decoration: none;
      transition: background-color .2s ease;
    }
    .card-wrap .card { border-bottom: 0; padding-bottom: 6px; }
    @media (hover: hover) and (pointer: fine) { .card:hover { background: var(--hover); } }
    .sel-box { margin-top: 10px; width: 18px; height: 18px; accent-color: var(--accent); flex: none; cursor: pointer; }
    .avatar {
      width: 40px; height: 40px; border-radius: 50%; flex: none; object-fit: cover; background: var(--field);
      display: grid; place-items: center; font-weight: 700; color: var(--muted); overflow: hidden;
    }
    .body { min-width: 0; flex: 1; }
    .ctx { display: flex; align-items: center; gap: 6px; margin: -2px 0 2px; color: var(--muted); font-size: 13px; line-height: 16px; font-weight: 700; }
    .ctx svg { width: 14px; height: 14px; }
    .meta { display: flex; gap: 4px; align-items: center; white-space: nowrap; min-width: 0; }
    .name { font-weight: 700; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; }
    .handle, .ago { color: var(--muted); }
    .handle { overflow: hidden; text-overflow: ellipsis; flex: 0 1000 auto; }
    .ago { flex: none; }
    .text {
      margin-top: 2px; white-space: pre-wrap; overflow-wrap: anywhere;
      display: -webkit-box; -webkit-line-clamp: 6; -webkit-box-orient: vertical; overflow: hidden;
    }
    .quote { margin-top: 8px; padding: 8px 10px; border: 1px solid var(--edge); border-radius: 14px; font-size: 14px; line-height: 18px; }
    .quote b { display: block; margin-bottom: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .quote span { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-wrap; overflow-wrap: anywhere; }
    .media {
      position: relative; margin-top: 8px; display: grid; gap: 2px; aspect-ratio: 16 / 9;
      border-radius: 14px; overflow: hidden; border: 1px solid var(--edge); background: var(--edge);
    }
    .media.n2, .media.n4 { grid-template-columns: 1fr 1fr; }
    .media.n3 { grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; }
    .media.n3 .cell:first-child { grid-row: span 2; }
    .media.n4 { grid-template-rows: 1fr 1fr; }
    .cell { position: relative; min-height: 0; background: var(--field); }
    .cell img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .play {
      position: absolute; left: 50%; top: 50%; width: 44px; height: 44px; margin: -22px 0 0 -22px; border-radius: 50%;
      display: grid; place-items: center; background: rgba(15,20,25,.6); color: #fff; border: 2px solid #fff;
    }
    .play svg { width: 22px; height: 22px; margin-left: 2px; }

    .pills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
    .pill {
      font-size: 12px; line-height: 16px; padding: 2px 8px; border-radius: 999px;
      background: var(--field); color: var(--muted); font-weight: 600;
    }
    .pill.tag { color: var(--accent); background: rgba(29,155,240,.12); }
    .pill.ai { color: #7c5cff; background: rgba(124,92,255,.14); }
    .pill.mutual { color: var(--ok); background: rgba(0,186,124,.12); }
    .note-box {
      margin-top: 6px; padding: 6px 10px; border-radius: 10px; background: var(--field);
      font-size: 13px; color: var(--fg); white-space: pre-wrap;
    }
    .ai-note { border: 1px dashed rgba(124,92,255,.45); background: rgba(124,92,255,.07); overflow-wrap: anywhere; }
    .tag-chip.ai { border-style: dashed; }
    .card-actions {
      display: flex; align-items: center; gap: 8px; padding: 4px 16px 10px 68px;
    }
    .meta-editor {
      padding: 8px 16px 12px 68px; display: flex; flex-direction: column; gap: 6px;
    }
    .meta-editor input, .meta-editor textarea {
      width: 100%; padding: 6px 10px; border-radius: 10px; border: 1px solid var(--edge);
      background: var(--bg); font-size: 13px;
    }
    .meta-editor .ed-row { display: flex; gap: 8px; justify-content: flex-end; }

    .note { padding: 48px 32px; text-align: center; color: var(--muted); }
    .note svg { width: 40px; height: 40px; margin: 0 auto 12px; opacity: .6; }
    .note p { margin: 0; }
    .note .reset, .note .nav-btn {
      margin-top: 14px; height: 34px; padding: 0 16px; border-radius: 999px; border: 1px solid var(--edge);
      color: var(--fg); font-size: 14px; font-weight: 700; display: inline-flex; align-items: center;
    }

    @media (max-width: 500px) { .panel { border-left: 0; box-shadow: none; } }
    @media (pointer: coarse) {
      .icon { height: 44px; min-width: 44px; }
      .search { height: 44px; font-size: 16px; }
      .chip, .tag-chip { height: 36px; line-height: 34px; }
      .tab { height: 44px; }
      .tbtn { height: 36px; padding: 0 12px; }
      .sel-box { width: 22px; height: 22px; }
    }
  `;

  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'checked') el.checked = Boolean(v);
      else if (k === 'value') el.value = v;
      else el.setAttribute(k, String(v));
    }
    for (const k of kids) if (k) el.append(k);
    return el;
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const api = { svg, ICONS, CSS, h, downloadFile };

  if (typeof globalThis !== 'undefined') {
    globalThis.RewindXM = Object.assign(globalThis.RewindXM || {}, { ui: api });
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})();
