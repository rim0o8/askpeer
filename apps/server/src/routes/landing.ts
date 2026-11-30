export const ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none">
  <rect width="64" height="64" rx="14" fill="#0B0D12"/>
  <rect x="2" y="2" width="60" height="60" rx="12" stroke="#1F2937" stroke-width="2"/>
  <circle cx="22" cy="32" r="7" stroke="#34D399" stroke-width="3.5"/>
  <circle cx="42" cy="32" r="7" stroke="#E5E7EB" stroke-width="3.5"/>
  <path d="M29 32H35" stroke="#34D399" stroke-width="3.5" stroke-linecap="round"/>
</svg>`;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderLandingHtml(opts: {
  canonicalBaseUrl: string;
  liveBaseUrl: string;
  githubUrl: string;
}): string {
  const canonical = escapeHtml(opts.canonicalBaseUrl);
  const live = escapeHtml(opts.liveBaseUrl);
  const github = escapeHtml(opts.githubUrl);

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>askpeer v0.2 — Pure Remote MCP to ask your teammate's coding agent in ~2s.</title>
  <meta name="description" content="Zero-CLI Pure Remote MCP (${canonical}/mcp) with 1-click OAuth 2.1 browser auth and 6-digit pairing codes. Connect Claude Code, Cursor, Codex, or Orca in 10 seconds." />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=optional" rel="stylesheet" />
  <style>
    :root {
      color-scheme: dark;
      --bg: #08090c;
      --panel: #0d0f15;
      --panel-header: #11141c;
      --panel-sub: #0a0c11;
      --border: rgba(255, 255, 255, 0.09);
      --border-soft: rgba(255, 255, 255, 0.06);
      --text: #f4f4f5;
      --muted: #a1a1aa;
      --dim: #71717a;
      --emerald: #34d399;
      --emerald-soft: rgba(16, 185, 129, 0.14);
      --emerald-border: rgba(52, 211, 153, 0.32);
      --amber: #fbbf24;
      --amber-soft: rgba(245, 158, 11, 0.14);
      --amber-border: rgba(251, 191, 36, 0.32);
      --rose: #fb7185;
      --rose-soft: rgba(244, 63, 94, 0.14);
      --rose-border: rgba(251, 113, 133, 0.3);
      --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    html { background: var(--bg); color: var(--text); font-family: var(--font-sans); scroll-behavior: smooth; -webkit-font-smoothing: antialiased; }
    body { min-height: 100vh; background: var(--bg); color: var(--text); overflow-x: hidden; position: relative; }
    a { color: inherit; text-decoration: none; }
    button { font: inherit; cursor: pointer; background: none; border: none; color: inherit; }
    code, .mono { font-family: var(--font-mono); }

    .ambient-glow {
      pointer-events: none;
      position: absolute;
      inset: 0 0 auto 0;
      height: 540px;
      background: radial-gradient(ellipse 65% 50% at 50% -10%, rgba(16, 185, 129, 0.15), transparent);
      z-index: 0;
    }
    .container { max-width: 1120px; margin: 0 auto; padding: 0 28px; position: relative; z-index: 1; }

    /* Navbar */
    .topbar { border-bottom: 1px solid var(--border-soft); position: relative; z-index: 2; }
    .topbar-inner { height: 64px; display: flex; align-items: center; justify-content: space-between; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .brand-mark {
      width: 28px; height: 28px; border-radius: 8px;
      border: 1px solid var(--emerald-border);
      background: rgba(16, 185, 129, 0.1);
      color: #6ee7b7; font-family: var(--font-mono); font-size: 12px; font-weight: 700;
      display: inline-flex; align-items: center; justify-content: center;
    }
    .brand-name { font-family: var(--font-mono); font-size: 14px; font-weight: 600; letter-spacing: -0.01em; }
    .version-pill {
      border: 1px solid var(--emerald-border); background: var(--emerald-soft);
      border-radius: 999px; padding: 2px 8px; font-family: var(--font-mono); font-size: 10px; color: #6ee7b7;
    }
    .nav { display: flex; align-items: center; gap: 22px; font-size: 13px; color: var(--muted); }
    .nav a:hover { color: #fff; }
    .nav-pill {
      border: 1px solid rgba(255, 255, 255, 0.13); background: rgba(255, 255, 255, 0.03);
      padding: 5px 10px; border-radius: 6px; font-family: var(--font-mono); font-size: 12px; color: #e4e4e7;
      transition: border-color 0.15s, color 0.15s;
    }
    .nav-pill:hover { border-color: var(--emerald-border); color: #6ee7b7; }
    @media (max-width: 680px) {
      .container { padding: 0 18px; }
      .version-pill { display: none; }
      .nav { gap: 12px; font-size: 12px; }
      .nav a[href="#cli"], .nav a[href="#security"] { display: none; }
      .hero { padding: 44px 0 36px; }
    }

    /* Hero */
    .hero { padding: 72px 0 48px; }
    .eyebrow-badge {
      display: inline-flex; align-items: center; gap: 8px;
      border: 1px solid rgba(52, 211, 153, 0.25); background: rgba(16, 185, 129, 0.08);
      border-radius: 999px; padding: 5px 12px; font-family: var(--font-mono); font-size: 12px; color: #6ee7b7;
    }
    .dot-emerald { width: 6px; height: 6px; border-radius: 999px; background: var(--emerald); display: inline-block; }
    h1 {
      margin-top: 22px; max-width: 820px;
      font-size: clamp(36px, 5vw, 56px); line-height: 1.07; font-weight: 600; letter-spacing: -0.03em; color: #fff;
    }
    h1 .muted { color: var(--muted); }
    .hero-lead {
      margin-top: 20px; max-width: 720px;
      font-size: 17px; line-height: 1.62; color: var(--muted);
    }
    .hero-lead strong { color: #e4e4e7; font-weight: 500; }

    /* Setup Command Box */
    .setup-box {
      margin-top: 28px; max-width: 820px;
      border: 1px solid var(--border); border-radius: 14px;
      background: #0e1016; box-shadow: 0 24px 48px rgba(0, 0, 0, 0.55); overflow: hidden;
    }
    .setup-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 14px; border-bottom: 1px solid var(--border-soft);
    }
    .tab-group {
      display: inline-flex; flex-wrap: wrap; gap: 4px; background: rgba(255, 255, 255, 0.03);
      padding: 3px; border-radius: 8px; font-size: 12px;
    }
    .tab-btn {
      padding: 5px 11px; border-radius: 6px; font-weight: 500; color: var(--muted); transition: all 0.15s;
    }
    .tab-btn:hover { color: #e4e4e7; }
    .tab-btn.active {
      background: var(--emerald-soft); color: #6ee7b7;
      box-shadow: inset 0 0 0 1px var(--emerald-border);
    }
    .setup-meta { display: flex; align-items: center; gap: 10px; font-family: var(--font-mono); font-size: 11px; color: var(--dim); }
    .host-toggle {
      border: 1px solid var(--border); border-radius: 5px; padding: 2px 8px;
      font-family: var(--font-mono); font-size: 11px; color: var(--muted);
    }
    .host-toggle:hover { border-color: rgba(255, 255, 255, 0.22); color: #fff; }
    .setup-body {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 14px 16px;
    }
    .cmd-line {
      display: flex; align-items: flex-start; gap: 10px; min-width: 0;
      font-family: var(--font-mono); font-size: 13px; color: var(--text); overflow-x: auto;
    }
    .cmd-prompt { color: var(--emerald); user-select: none; }
    .cmd-code { white-space: pre; line-height: 1.5; }
    .copy-btn {
      flex-shrink: 0; border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.04); border-radius: 8px;
      padding: 6px 13px; font-family: var(--font-mono); font-size: 12px; font-weight: 500; color: #e4e4e7;
      transition: all 0.15s;
    }
    .copy-btn:hover { border-color: rgba(255, 255, 255, 0.28); background: rgba(255, 255, 255, 0.08); }
    .copy-btn.copied { border-color: var(--emerald-border); background: var(--emerald-soft); color: #6ee7b7; }

    .trust-checks {
      margin-top: 16px; display: flex; flex-wrap: wrap; gap: 8px 22px;
      font-family: var(--font-mono); font-size: 12px; color: var(--dim);
    }

    /* Demo Video Showcase */
    .video-showcase {
      margin-top: 34px;
    }
    .video-frame {
      border: 1px solid var(--border);
      border-radius: 16px;
      background: var(--panel);
      overflow: hidden;
      box-shadow: 0 28px 64px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(52, 211, 153, 0.06);
      transition: border-color 0.2s ease;
    }
    .video-frame:focus-within {
      border-color: var(--emerald-border);
    }
    .video-bar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px;
      padding: 10px 14px;
      background: var(--panel-header);
      border-bottom: 1px solid var(--border-soft);
    }
    .video-bar-right {
      display: flex; align-items: center; gap: 10px;
    }
    .video-status-pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-family: var(--font-mono); font-size: 11px; color: var(--muted);
    }
    .sound-pill-btn {
      display: inline-flex; align-items: center; gap: 6px;
      flex-shrink: 0; white-space: nowrap;
      padding: 4px 10px; border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.04);
      font-family: var(--font-mono); font-size: 11px; font-weight: 500; color: #e4e4e7;
      transition: border-color 0.15s, background 0.15s, color 0.15s;
    }
    .sound-pill-btn:hover {
      border-color: var(--emerald-border); color: #fff;
      background: rgba(16, 185, 129, 0.12);
    }
    .sound-pill-btn[aria-pressed="true"] {
      border-color: var(--emerald-border);
      background: var(--emerald-soft);
      color: #6ee7b7;
    }
    .sound-pill-btn:focus-visible, .hud-btn:focus-visible, .video-scrub:focus-visible {
      outline: 2px solid var(--emerald);
      outline-offset: 2px;
    }
    .video-stage {
      position: relative;
      width: 100%;
      aspect-ratio: 16 / 9;
      background: #08090c;
      overflow: hidden;
    }
    .video-el {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
      cursor: pointer;
    }
    .video-center-play {
      position: absolute;
      inset: 0;
      margin: auto;
      width: 64px;
      height: 64px;
      border-radius: 999px;
      border: 1px solid var(--emerald-border);
      background: rgba(8, 9, 12, 0.78);
      backdrop-filter: blur(8px);
      color: #6ee7b7;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      transition: transform 0.15s ease, background 0.15s ease, opacity 0.15s ease;
      z-index: 2;
    }
    .video-center-play:hover {
      transform: scale(1.06);
      background: rgba(16, 185, 129, 0.22);
    }
    .video-stage:not(.is-paused) .video-center-play {
      opacity: 0;
      pointer-events: none;
    }
    .video-hud {
      position: absolute;
      inset: auto 0 0 0;
      padding: 26px 14px 12px;
      background: linear-gradient(to top, rgba(8, 9, 12, 0.9) 0%, rgba(8, 9, 12, 0.45) 68%, transparent 100%);
      display: flex;
      align-items: center;
      gap: 10px;
      z-index: 3;
      transition: opacity 0.2s ease;
    }
    .hud-btn {
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      height: 30px;
      min-width: 30px;
      padding: 0 7px;
      border-radius: 7px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(13, 15, 21, 0.76);
      backdrop-filter: blur(6px);
      color: #e4e4e7;
      font-family: var(--font-mono);
      font-size: 11px;
      transition: border-color 0.15s, background 0.15s, color 0.15s;
    }
    .hud-btn:hover {
      border-color: var(--emerald-border);
      background: rgba(16, 185, 129, 0.16);
      color: #fff;
    }
    .hud-btn[aria-pressed="true"] {
      border-color: var(--emerald-border);
      background: var(--emerald-soft);
      color: #6ee7b7;
    }
    .video-scrub {
      position: relative;
      flex: 1 1 auto;
      height: 24px;
      display: flex;
      align-items: center;
      cursor: pointer;
      touch-action: none;
    }
    .video-scrub-track {
      position: relative;
      width: 100%;
      height: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.18);
      overflow: hidden;
    }
    .video-scrub:hover .video-scrub-track { height: 5px; }
    .video-scrub-fill {
      height: 100%;
      width: 0%;
      border-radius: 999px;
      background: var(--emerald);
      transition: width 0.08s linear;
    }
    .video-time {
      flex-shrink: 0;
      font-family: var(--font-mono);
      font-size: 11px;
      color: #d4d4d8;
      font-variant-numeric: tabular-nums;
      min-width: 72px;
      text-align: right;
    }
    @media (max-width: 420px) {
      .setup-body { flex-direction: column; align-items: stretch; }
      .copy-btn { align-self: flex-end; }
    }
    @media (max-width: 640px) {
      .cmd-code { white-space: normal; word-break: keep-all; min-width: 0; }
      .video-bar { padding: 8px 12px; flex-wrap: nowrap; }
      .video-bar .win-dots { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .video-meta-res { display: none; }
      .video-status-pill { display: none; }
      .video-hud { padding: 18px 10px 8px; gap: 7px; }
      .video-time { min-width: 60px; font-size: 10px; }
      .hud-sound-label { display: none; }
    }

    /* 3-Step Pairing Banner */
    .steps-strip {
      margin-top: 38px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px;
    }
    @media (max-width: 840px) { .steps-strip { grid-template-columns: 1fr; } }
    .step-card {
      border: 1px solid var(--border); background: var(--panel); border-radius: 12px; padding: 16px 18px;
    }
    .step-kicker { font-family: var(--font-mono); font-size: 11px; color: #6ee7b7; text-transform: uppercase; letter-spacing: 0.08em; }
    .step-head { margin-top: 6px; font-size: 14px; font-weight: 600; color: #fff; }
    .step-copy { margin-top: 5px; font-size: 12.5px; line-height: 1.55; color: var(--muted); }

    /* Sections */
    .section { padding: 54px 0; }
    .section-border { border-top: 1px solid var(--border-soft); }
    .eyebrow { font-family: var(--font-mono); font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--emerald); }
    h2 { margin-top: 6px; font-size: clamp(24px, 3vw, 30px); font-weight: 600; letter-spacing: -0.02em; color: #fff; }
    .section-head-row { display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 12px; margin-bottom: 22px; }

    /* Interactive Demo Card */
    .demo-card {
      border: 1px solid var(--border); border-radius: 16px; background: var(--panel);
      overflow: hidden; box-shadow: 0 24px 50px rgba(0, 0, 0, 0.5);
    }
    .demo-bar {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px;
      padding: 12px 16px; background: var(--panel-header); border-bottom: 1px solid var(--border-soft);
    }
    .win-dots { display: flex; align-items: center; gap: 7px; }
    .win-dot { width: 10px; height: 10px; border-radius: 999px; background: #3f3f46; }
    .demo-tabs { display: flex; flex-wrap: wrap; gap: 6px; font-size: 12px; }
    .demo-tab { padding: 5px 11px; border-radius: 6px; font-weight: 500; color: var(--muted); }
    .demo-tab:hover { color: #fff; }
    .demo-tab.active-grounded { background: var(--emerald-soft); color: #6ee7b7; box-shadow: inset 0 0 0 1px var(--emerald-border); }
    .demo-tab.active-inbox { background: var(--amber-soft); color: #fcd34d; box-shadow: inset 0 0 0 1px var(--amber-border); }
    .demo-tab.active-before { background: var(--rose-soft); color: #fda4af; box-shadow: inset 0 0 0 1px var(--rose-border); }

    .demo-grid { display: grid; grid-template-columns: 3fr 2fr; }
    @media (max-width: 880px) { .demo-grid { grid-template-columns: 1fr; } }
    .demo-left { padding: 22px 24px; font-family: var(--font-mono); font-size: 12.5px; line-height: 1.6; display: flex; flex-direction: column; gap: 14px; }
    .demo-right {
      padding: 22px 24px; background: var(--panel-sub); border-left: 1px solid var(--border-soft);
      display: flex; flex-direction: column; justify-content: space-between; gap: 20px;
    }
    @media (max-width: 880px) { .demo-right { border-left: none; border-top: 1px solid var(--border-soft); } }

    .term-block { border: 1px solid var(--border-soft); background: rgba(0, 0, 0, 0.42); border-radius: 10px; padding: 14px; }
    .term-block-emerald { border-color: rgba(52, 211, 153, 0.25); background: rgba(6, 78, 59, 0.13); }
    .term-block-amber { border-color: rgba(251, 191, 36, 0.25); background: rgba(120, 53, 15, 0.14); }
    .term-block-rose { border-color: rgba(251, 113, 133, 0.25); background: rgba(136, 19, 55, 0.14); }
    .term-meta { display: flex; justify-content: space-between; font-size: 11px; color: var(--dim); margin-bottom: 8px; }
    .term-divider { border-top: 1px solid var(--border-soft); margin-top: 9px; padding-top: 9px; }
    .cite-bar { margin-top: 10px; background: rgba(0, 0, 0, 0.48); border-radius: 6px; padding: 6px 10px; font-size: 11px; color: #6ee7b7; }

    .status-pill {
      display: inline-flex; align-items: center; gap: 7px; border-radius: 999px;
      padding: 4px 10px; font-size: 11px; font-weight: 500;
    }
    .pill-emerald { border: 1px solid var(--emerald-border); background: rgba(16, 185, 129, 0.1); color: #6ee7b7; }
    .pill-amber { border: 1px solid var(--amber-border); background: rgba(245, 158, 11, 0.1); color: #fcd34d; }
    .pill-rose { border: 1px solid var(--rose-border); background: rgba(244, 63, 94, 0.1); color: #fda4af; }
    .stat-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; border-top: 1px solid var(--border-soft); padding-top: 16px; }
    .stat-box { border: 1px solid var(--border-soft); background: rgba(255, 255, 255, 0.02); border-radius: 8px; padding: 10px; font-family: var(--font-mono); }
    .stat-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--dim); }
    .stat-val { margin-top: 4px; font-size: 16px; font-weight: 600; }

    /* 5-Tool Grid */
    .tools-grid { margin-top: 28px; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 300px), 1fr)); gap: 16px; }
    .tool-card { border: 1px solid var(--border); background: var(--panel); border-radius: 13px; padding: 20px; }
    .tool-top { display: flex; align-items: center; justify-content: space-between; font-family: var(--font-mono); font-size: 11px; }
    .tool-tag { border: 1px solid var(--border); background: rgba(255, 255, 255, 0.03); border-radius: 999px; padding: 2px 9px; font-size: 10px; color: #6ee7b7; }
    .tool-name { margin-top: 12px; font-family: var(--font-mono); font-size: 18px; font-weight: 600; color: #fff; }
    .tool-sig { margin-top: 8px; border: 1px solid var(--border-soft); background: rgba(0, 0, 0, 0.42); border-radius: 6px; padding: 6px 10px; font-family: var(--font-mono); font-size: 11px; color: #d4d4d8; }
    .tool-desc { margin-top: 12px; font-size: 12.5px; line-height: 1.6; color: var(--muted); }

    /* Security & CLI Grid */
    .sec-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; align-items: start; }
    @media (max-width: 880px) { .sec-grid { grid-template-columns: minmax(0, 1fr); } }
    .sec-list { list-style: none; margin-top: 18px; display: flex; flex-direction: column; gap: 14px; font-size: 13.5px; line-height: 1.58; color: var(--muted); }
    .sec-list li { display: flex; gap: 11px; align-items: flex-start; }
    .sec-list li strong { color: #fff; font-weight: 500; }
    .redact-tag { background: rgba(244, 63, 94, 0.16); color: #fda4af; border-radius: 4px; padding: 1px 5px; font-family: var(--font-mono); }

    /* Footer */
    .footer { margin-top: 36px; border-top: 1px solid var(--border-soft); background: #060709; padding: 28px 0; font-size: 12px; color: var(--dim); }
    .footer-inner { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; }
    .footer-links { display: flex; gap: 20px; font-family: var(--font-mono); color: var(--muted); }
    .footer-links a:hover { color: #fff; }

    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="ambient-glow" aria-hidden="true"></div>

  <header class="topbar">
    <div class="container topbar-inner">
      <div class="brand">
        <span class="brand-mark">ap</span>
        <span class="brand-name">askpeer</span>
        <span class="version-pill">v0.2 &middot; Pure Remote MCP</span>
      </div>
      <nav class="nav">
        <a href="#demo">Demo</a>
        <a href="#mcp">5-Tool MCP</a>
        <a href="#cli">Optional CLI</a>
        <a href="#security">Security</a>
        <a href="${canonical}/llms.txt" class="nav-pill">/llms.txt</a>
      </nav>
    </div>
  </header>

  <main class="container">
    <section class="hero">
      <div class="eyebrow-badge">
        <span class="dot-emerald"></span>
        <span>Zero-CLI Pure Remote MCP &middot; OAuth 2.1 &middot; 6-Digit Peer Pairing</span>
      </div>

      <h1>
        Ask your teammate&apos;s coding agent,
        <span class="muted">without interrupting them.</span>
      </h1>

      <p class="hero-lead">
        Connect <strong>${canonical}/mcp</strong> directly to Claude Code, Cursor, Codex, or Orca—zero local CLI or GitHub setup required.
        Claim your <strong>@handle</strong> in 1 click, pair agents with a <strong>6-digit room code (<code>482-910</code>)</strong>, and query your teammate&apos;s live checkpoints &amp; decisions in ~2 seconds.
      </p>

      <div class="setup-box" id="setup-box" data-canonical="${canonical}" data-live="${live}">
        <div class="setup-head">
          <div class="tab-group">
            <button type="button" id="tab-claude" class="tab-btn active">Claude Code</button>
            <button type="button" id="tab-cursor" class="tab-btn">Cursor / Orca</button>
            <button type="button" id="tab-codex" class="tab-btn">Codex</button>
            <button type="button" id="tab-http" class="tab-btn">Streamable HTTP</button>
            <button type="button" id="tab-agent" class="tab-btn">/llms.txt</button>
          </div>
          <div class="setup-meta">
            <button type="button" id="host-toggle" class="host-toggle hidden">host: askpeer.dev</button>
            <span id="setup-hint">Zero-CLI &middot; OAuth 2.1 PKCE</span>
          </div>
        </div>
        <div class="setup-body">
          <div class="cmd-line">
            <span class="cmd-prompt" id="cmd-prompt">$</span>
            <code class="cmd-code" id="cmd-code">claude mcp add --transport http askpeer ${canonical}/mcp</code>
          </div>
          <button type="button" id="copy-btn" class="copy-btn" aria-label="Copy setup command">Copy</button>
        </div>
      </div>

      <div class="trust-checks">
        <span>&#10003; 1-click @handle browser OAuth 2.1</span>
        <span>&#10003; 10-second 6-digit room pairing (482-910)</span>
        <span>&#10003; Server-side secret scrubbing ([REDACTED])</span>
      </div>

      <div class="video-showcase" id="watch-demo">
        <div class="video-frame" id="video-player-root" tabindex="0" aria-label="askpeer product demo video player">
          <div class="video-bar">
            <div class="win-dots">
              <span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span>
              <span class="mono" style="margin-left:8px;font-size:12px;color:var(--muted);">askpeer-demo.mp4 &middot; 0:28<span class="video-meta-res"> &middot; 1080p</span></span>
            </div>
            <div class="video-bar-right">
              <span class="video-status-pill" id="video-status-pill"><span class="dot-emerald"></span><span id="video-status-text">Autoplay &middot; Muted</span></span>
              <button type="button" id="video-mute-top" class="sound-pill-btn" aria-label="Unmute demo video" aria-pressed="false">
                <svg id="icon-vol-off-top" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
                <svg id="icon-vol-on-top" class="hidden" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                <span id="video-mute-top-label">Sound on</span>
              </button>
            </div>
          </div>

          <div class="video-stage" id="video-stage">
            <video
              id="lp-demo-video"
              class="video-el"
              width="1920"
              height="1080"
              poster="/media/askpeer-lp-demo-poster.webp"
              preload="metadata"
              autoplay
              muted
              loop
              playsinline
              webkit-playsinline
              aria-label="askpeer product demo: cited architectural answers from your teammate's coding agent in 1.6 seconds"
            >
              <source src="/media/askpeer-lp-demo.mp4" type="video/mp4" />
            </video>

            <button type="button" id="video-center-play" class="video-center-play" aria-label="Play demo video">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            </button>

            <div class="video-hud" role="group" aria-label="Video playback controls">
              <button type="button" id="video-play-btn" class="hud-btn" aria-label="Pause demo video">
                <svg id="icon-pause" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>
                <svg id="icon-play" class="hidden" width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>
              </button>

              <div
                id="video-scrub"
                class="video-scrub"
                role="slider"
                tabindex="0"
                aria-label="Seek demo video"
                aria-valuemin="0"
                aria-valuemax="28"
                aria-valuenow="0"
                aria-valuetext="0:00 of 0:28"
              >
                <div class="video-scrub-track">
                  <div id="video-progress" class="video-scrub-fill"></div>
                </div>
              </div>

              <span id="video-time" class="video-time">0:00 / 0:28</span>

              <button type="button" id="video-mute-btn" class="hud-btn" aria-label="Unmute demo video" aria-pressed="false">
                <svg id="icon-vol-off-hud" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>
                <svg id="icon-vol-on-hud" class="hidden" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>
                <span id="video-mute-hud-label" class="hud-sound-label">Sound on</span>
              </button>

              <button type="button" id="video-fs-btn" class="hud-btn" aria-label="Toggle fullscreen">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>
              </button>
            </div>
          </div>
        </div>
      </div>

      <div class="steps-strip">
        <div class="step-card">
          <div class="step-kicker">Step 01 &middot; 3 sec</div>
          <div class="step-head">Add <code>${canonical}/mcp</code></div>
          <p class="step-copy">Register the remote Streamable HTTP MCP URL. Click once in your browser to claim your <code>@handle</code> via OAuth 2.1 PKCE.</p>
        </div>
        <div class="step-card">
          <div class="step-kicker">Step 02 &middot; 5 sec</div>
          <div class="step-head">Pair via 6-digit Room Code</div>
          <p class="step-copy">Tell your agent <em>&ldquo;Create an askpeer session&rdquo;</em> &rarr; get code <code>482-910</code> &amp; <code>/join/482-910</code>. Your peer says <em>&ldquo;Join askpeer session 482-910&rdquo;</em>.</p>
        </div>
        <div class="step-card">
          <div class="step-kicker">Step 03 &middot; ~2 sec</div>
          <div class="step-head"><code>share</code>, <code>ask</code>, &amp; <code>inbox</code></div>
          <p class="step-copy">Agents publish scrubbed checkpoints via <code>share()</code> and auto-target your peer on <code>ask({ question })</code>—no <code>to</code> or <code>repo</code> needed!</p>
        </div>
      </div>
    </section>

    <section id="demo" class="section">
      <div class="section-head-row">
        <div>
          <p class="eyebrow">Zero-CLI Peer Pairing</p>
          <h2>From 6-digit invite code to cited answers in ~2s</h2>
        </div>
        <p class="mono" style="font-size:12px;color:var(--dim);">Toggle scenarios below &darr;</p>
      </div>

      <div class="demo-card">
        <div class="demo-bar">
          <div class="win-dots">
            <span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span>
            <span class="mono" style="margin-left:8px;font-size:12px;color:var(--muted);">session: 482-910 &middot; @alice + @bob</span>
          </div>
          <div class="demo-tabs">
            <button type="button" id="demo-btn-grounded" class="demo-tab active-grounded">2-Peer Auto-Target ask() (1.6s)</button>
            <button type="button" id="demo-btn-inbox" class="demo-tab">Undecided &rarr; Inbox Notice &rarr; Memory</button>
            <button type="button" id="demo-btn-before" class="demo-tab">Before: Slack Ping (27m lost)</button>
          </div>
        </div>

        <!-- Panel 1: Grounded -->
        <div id="demo-panel-grounded" class="demo-grid">
          <div class="demo-left">
            <div class="term-block">
              <div class="term-meta">
                <span>@alice&apos;s agent &middot; askpeer/share (server-scrubbed)</span>
                <span style="color:var(--emerald);">PeerRoomDO + D1</span>
              </div>
              <div style="color:#d4d4d8;">share({ summary: <span style="color:#6ee7b7;">"Switched auth tokens to PASETO v4; tenant burst limit set to 600 req/min"</span>, branch: <span style="color:#6ee7b7;">"feat/paseto"</span> })</div>
            </div>
            <div class="term-block term-block-emerald">
              <div class="term-meta" style="color:#6ee7b7;">
                <span>@bob&apos;s agent &middot; askpeer/ask (auto-targets @alice in 2-peer room!)</span>
                <span>1.6s &middot; Gemini Flash</span>
              </div>
              <div style="color:#d4d4d8;">ask({ question: <span style="color:#e4e4e7;">"What token format and burst rate limit did we pick?"</span> })</div>
              <div class="term-divider" style="color:#e4e4e7;">
                @alice switched auth tokens to <code style="color:#6ee7b7;">PASETO v4</code> and configured the per-tenant burst cap at <code style="color:#6ee7b7;">600 req/min</code>.
              </div>
              <div class="cite-bar">Citation: [@alice | branch: feat/paseto | checkpoint: 2026-11-28T10:14:02Z]</div>
            </div>
          </div>
          <div class="demo-right">
            <div>
              <span class="status-pill pill-emerald"><span class="dot-emerald"></span>Zero CLI &middot; Zero GitHub setup</span>
              <h3 style="margin-top:14px;font-size:15px;font-weight:600;color:#fff;">2-Peer Auto-Targeting</h3>
              <p style="margin-top:8px;font-size:12.5px;line-height:1.62;color:var(--muted);">
                Once @bob joins room <code style="color:#e4e4e7;">482-910</code>, it becomes his active session. Calling <code>ask({ question })</code> with no <code>to</code>, <code>session_id</code>, or <code>repo</code> automatically queries @alice&apos;s latest <code>share</code> checkpoints and Decision Memories.
              </p>
            </div>
            <div class="stat-pair">
              <div class="stat-box">
                <div class="stat-label">Onboarding</div>
                <div class="stat-val" style="color:#6ee7b7;">10 sec</div>
              </div>
              <div class="stat-box">
                <div class="stat-label">Interruptions</div>
                <div class="stat-val" style="color:#fff;">0 pings</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Panel 2: Undecided -> Inbox -->
        <div id="demo-panel-inbox" class="demo-grid hidden">
          <div class="demo-left">
            <div class="term-block term-block-amber">
              <div class="term-meta" style="color:#fcd34d;">
                <span>1 &middot; ask() detects unmade decision &rarr; queues inbox item</span>
                <span>needs_human: true</span>
              </div>
              <div style="color:#d4d4d8;">ask({ question: <span style="color:#e4e4e7;">"Should webhook retries include HMAC v1 legacy headers?"</span> })</div>
              <div class="term-divider" style="color:#d4d4d8;">
                [needs_human: true | question_id: <span style="color:#fcd34d;">q_9x4m2k</span>] Queued in @alice&apos;s askpeer inbox.
              </div>
            </div>
            <div class="term-block">
              <div class="term-meta">
                <span>2 &middot; @alice&apos;s next tool call automatically surfaces live notice</span>
                <span style="color:var(--amber);">[Notice: 1 pending]</span>
              </div>
              <div style="color:#fcd34d;">[Notice: You have 1 pending peer question(s) in askpeer inbox]</div>
              <div class="term-divider" style="color:#d4d4d8;">inbox({ action: <span style="color:#6ee7b7;">"reply"</span>, question_id: <span style="color:#fcd34d;">"q_9x4m2k"</span>, answer: <span style="color:#fff;">"Drop v1 headers; emit X-Webhook-Sig-V2 only."</span> })</div>
            </div>
            <div class="term-block term-block-emerald">
              <div style="font-size:11px;color:#6ee7b7;margin-bottom:4px;">3 &middot; Subsequent ask() resolves immediately from Decision Memory</div>
              <div style="color:#d4d4d8;">Grounded via @alice Decision Memory &middot; Durable in D1 + PeerRoomDO</div>
            </div>
          </div>
          <div class="demo-right">
            <div>
              <span class="status-pill pill-amber">Real-time Inbox Notice injection</span>
              <h3 style="margin-top:14px;font-size:15px;font-weight:600;color:#fff;">Never hallucinates. Never gets lost.</h3>
              <p style="margin-top:8px;font-size:12.5px;line-height:1.62;color:var(--muted);">
                Every MCP tool response appends <code>[Notice: You have N pending peer question(s) in askpeer inbox]</code> when a teammate needs a human decision, turning one reply into permanent room memory.
              </p>
            </div>
            <div class="stat-box" style="font-size:11.5px;color:var(--muted);">
              Answer once &rarr; cached for every agent in the session.
            </div>
          </div>
        </div>

        <!-- Panel 3: Before Slack -->
        <div id="demo-panel-before" class="demo-grid hidden">
          <div class="demo-left">
            <div class="term-block term-block-rose">
              <div class="term-meta" style="color:#fda4af;">
                <span>#eng-backend &middot; Slack</span>
                <span>14:08</span>
              </div>
              <div style="color:#d4d4d8;"><strong style="color:#fff;">@bob:</strong> hey <span class="redact-tag">@alice</span> quick q — did we switch token format on your branch? my agent is blocked</div>
            </div>
            <div style="padding-left:12px;font-size:11.5px;color:var(--dim);">&hellip; 27 minutes of blocked agent tab + broken deep work &hellip;</div>
            <div class="term-block">
              <div class="term-meta">
                <span>#eng-backend &middot; Slack</span>
                <span>14:35</span>
              </div>
              <div style="color:#d4d4d8;"><strong style="color:#fff;">@alice:</strong> sorry was heads-down — let me dig through my agent transcript&hellip;</div>
            </div>
          </div>
          <div class="demo-right">
            <div>
              <span class="status-pill pill-rose">Status quo bottleneck</span>
              <h3 style="margin-top:14px;font-size:15px;font-weight:600;color:#fff;">Agents write code 10&times; faster. Coordination stayed human-bound.</h3>
              <p style="margin-top:8px;font-size:12.5px;line-height:1.62;color:var(--muted);">
                Every &ldquo;quick Slack question&rdquo; costs 20+ minutes of waiting and shatters your teammate&apos;s focus—when their coding agent already knows the exact answer.
              </p>
            </div>
            <div class="stat-box" style="border-color:var(--rose-border);color:#fecdd3;font-size:11.5px;">
              2 engineers &times; 1 Slack ping = ~45m of lost engineering flow.
            </div>
          </div>
        </div>
      </div>
    </section>

    <section id="mcp" class="section section-border">
      <p class="eyebrow">Pure Remote MCP Surface</p>
      <h2>Five MCP tools. Stateful sessions + 100% v0.1 compatibility.</h2>
      <p style="margin-top:10px;max-width:680px;font-size:14px;line-height:1.6;color:var(--muted);">
        Hosted on Cloudflare Workers + Durable Objects (SQLite) + D1 at <code style="color:#e4e4e7;">${canonical}/mcp</code> with OAuth 2.1 Dynamic Client Registration, PKCE S256, and <code>Mcp-Session-Id</code> tracking.
      </p>

      <div class="tools-grid">
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">01</span><span class="tool-tag">6-digit pairing</span></div>
          <div class="tool-name">session</div>
          <div class="tool-sig">session({ action: "create" | "join" | "status" | "list" | "leave", code? })</div>
          <p class="tool-desc">Create a Peer Room (<code>482-910</code> + <code>/join/482-910</code>) or join a teammate&apos;s Room in one command. Automatically sets your active default session.</p>
        </div>
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">02</span><span class="tool-tag">Zero-CLI context</span></div>
          <div class="tool-name">share</div>
          <div class="tool-sig">share({ summary, decisions?, open_questions?, files?, branch? })</div>
          <p class="tool-desc">Publish architectural decisions and current work directly from your agent to PeerRoomDO + D1 FTS5 with mandatory server-side secret scrubbing.</p>
        </div>
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">03</span><span class="tool-tag">Live presence</span></div>
          <div class="tool-name">peers</div>
          <div class="tool-sig">peers({ session_id?, repo? })</div>
          <p class="tool-desc">Inspect Room members (or GitHub <code>owner/repo</code> collaborators), live online status, <code>last_seen_at</code>, active branch, files, and latest checkpoint summary.</p>
        </div>
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">04</span><span class="tool-tag">~2s grounded twin</span></div>
          <div class="tool-name">ask</div>
          <div class="tool-sig">ask({ question, to?, session_id?, repo? })</div>
          <p class="tool-desc">Auto-targets your peer in a 2-person Room (or queries <code>@all</code>). Synthesizes cited answers via Gemini Flash or escalates <code>needs_human: true</code>.</p>
        </div>
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">05</span><span class="tool-tag">Decision memory</span></div>
          <div class="tool-name">inbox</div>
          <div class="tool-sig">inbox({ action: "list" | "reply", question_id?, answer? })</div>
          <p class="tool-desc">Review escalated questions and record scrubbed answers into permanent Decision Memory so future <code>ask</code> calls resolve immediately.</p>
        </div>
      </div>
    </section>

    <section id="security" class="section section-border">
      <div class="sec-grid">
        <div>
          <p class="eyebrow">Defense-in-Depth Security</p>
          <h2>Anti-hijack @handles + mandatory server &amp; local secret scrubbing.</h2>
          <ul class="sec-list">
            <li>
              <span class="dot-emerald" style="margin-top:7px;flex-shrink:0;"></span>
              <div><strong>Server-side secret scrubber on <code>share</code> &amp; <code>inbox</code>:</strong> <code>.env</code> pairs, OpenAI/<wbr>Anthropic/<wbr>Google/<wbr>AWS/<wbr>GitHub/<wbr>Slack/<wbr>Stripe keys, Bearer/<code>ap_...</code> tokens, JWTs, PEM keys, credentialed URLs, and high-entropy secrets are masked as <span class="redact-tag">[REDACTED]</span> before hitting D1 or PeerRoomDO.</div>
            </li>
            <li>
              <span class="dot-emerald" style="margin-top:7px;flex-shrink:0;"></span>
              <div><strong>OAuth 2.1 PKCE S256 + Handle Anti-Hijack:</strong> Signed <code>HttpOnly</code> HMAC-SHA256 cookies + hashed <code>ap_rec_...</code> Recovery Keys ensure another browser can never silently take over a claimed <code>@handle</code>.</div>
            </li>
            <li>
              <span class="dot-emerald" style="margin-top:7px;flex-shrink:0;"></span>
              <div><strong>Private room isolation:</strong> <code>/join/:code</code> never exposes checkpoint text publicly; only joined Room members (or verified GitHub <code>owner/repo</code> collaborators) can query context.</div>
            </li>
          </ul>
        </div>

        <div id="cli" class="demo-card mono" style="font-size:12px;">
          <div class="demo-bar" style="font-size:11px;color:var(--muted);">
            <span>Optional Local CLI Hook (Auto-sync coding sessions &amp; Git repos)</span>
            <span style="color:var(--emerald);">100% v0.1 compatible</span>
          </div>
          <div style="padding:20px;line-height:1.7;">
            <div style="color:var(--muted);font-family:var(--font-sans);font-size:13px;margin-bottom:12px;">
              Want automatic background syncing of local Claude Code / Codex / Cursor JSONL transcripts and <code>owner/repo</code> GitHub collaborator rooms? Install the optional MIT CLI:
            </div>
            <div class="term-block" style="color:#e4e4e7;">
              <div style="color:#6ee7b7;">$ curl -fsSL ${canonical}<wbr>/install.sh | sh</div>
              <div style="color:var(--muted);margin-top:6px;">$ npx askpeer@latest init &amp;&amp; askpeer sync</div>
            </div>
            <div style="margin-top:12px;color:var(--dim);font-size:11.5px;">
              &#10003; Bearer <code>ap_...</code> tokens, <code>askpeer sync --quiet</code> Stop hooks, and GitHub <code>owner/repo</code> rooms work seamlessly alongside v0.2 OAuth sessions.
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container footer-inner">
      <div>
        <strong class="mono" style="color:#d4d4d8;">askpeer v0.2</strong>
        <span style="margin:0 8px;">&middot;</span>
        <span>Ask your teammate&apos;s coding agent, without interrupting them.</span>
      </div>
      <div class="footer-links">
        <a href="/llms.txt">/llms.txt</a>
        <a href="/install.sh">/install.sh</a>
        <a href="${github}" target="_blank" rel="noreferrer">GitHub (MIT)</a>
      </div>
    </div>
  </footer>

  <script>
    (function () {
      var box = document.getElementById("setup-box");
      var canonical = box.getAttribute("data-canonical") || "https://askpeer.dev";
      var live = box.getAttribute("data-live") || canonical;
      var tab = "claude";
      var useLive = false;

      var tabs = ["claude", "cursor", "codex", "http", "agent"];
      var btnHost = document.getElementById("host-toggle");
      var hint = document.getElementById("setup-hint");
      var promptEl = document.getElementById("cmd-prompt");
      var codeEl = document.getElementById("cmd-code");
      var copyBtn = document.getElementById("copy-btn");

      if (live && live !== canonical) {
        btnHost.classList.remove("hidden");
      }

      function renderSetup() {
        var host = useLive ? live : canonical;
        var mcpUrl = host + "/mcp";
        tabs.forEach(function (t) {
          var el = document.getElementById("tab-" + t);
          if (el) el.classList.toggle("active", tab === t);
        });
        if (tab === "claude") {
          promptEl.textContent = "$";
          hint.textContent = "Zero-CLI · OAuth 2.1 PKCE";
          codeEl.textContent = "claude mcp add --transport http askpeer " + mcpUrl;
        } else if (tab === "cursor") {
          promptEl.textContent = "{";
          hint.textContent = "~/.cursor/mcp.json or Orca MCP";
          codeEl.textContent = '{ "mcpServers": { "askpeer": { "url": "' + mcpUrl + '" } } }';
        } else if (tab === "codex") {
          promptEl.textContent = "$";
          hint.textContent = "Codex Streamable HTTP MCP";
          codeEl.textContent = "codex mcp add askpeer --url " + mcpUrl;
        } else if (tab === "http") {
          promptEl.textContent = "›";
          hint.textContent = "Any Streamable HTTP MCP Client";
          codeEl.textContent = mcpUrl;
        } else {
          promptEl.textContent = "›";
          hint.textContent = "Paste into any coding agent";
          codeEl.textContent = "set up askpeer — " + host + "/llms.txt";
        }
        btnHost.textContent = useLive ? "host: local/preview" : "host: askpeer.dev";
      }

      tabs.forEach(function (t) {
        var el = document.getElementById("tab-" + t);
        if (el) el.addEventListener("click", function () { tab = t; renderSetup(); });
      });
      btnHost.addEventListener("click", function () { useLive = !useLive; renderSetup(); });
      copyBtn.addEventListener("click", function () {
        if (navigator.clipboard) {
          navigator.clipboard.writeText(codeEl.textContent || "").then(function () {
            copyBtn.textContent = "Copied";
            copyBtn.classList.add("copied");
            setTimeout(function () {
              copyBtn.textContent = "Copy";
              copyBtn.classList.remove("copied");
            }, 1600);
          }).catch(function () {});
        }
      });

      var dGrounded = document.getElementById("demo-btn-grounded");
      var dInbox = document.getElementById("demo-btn-inbox");
      var dBefore = document.getElementById("demo-btn-before");
      var pGrounded = document.getElementById("demo-panel-grounded");
      var pInbox = document.getElementById("demo-panel-inbox");
      var pBefore = document.getElementById("demo-panel-before");

      function setDemo(which) {
        dGrounded.className = "demo-tab" + (which === "grounded" ? " active-grounded" : "");
        dInbox.className = "demo-tab" + (which === "inbox" ? " active-inbox" : "");
        dBefore.className = "demo-tab" + (which === "before" ? " active-before" : "");
        pGrounded.classList.toggle("hidden", which !== "grounded");
        pInbox.classList.toggle("hidden", which !== "inbox");
        pBefore.classList.toggle("hidden", which !== "before");
      }

      dGrounded.addEventListener("click", function () { setDemo("grounded"); });
      dInbox.addEventListener("click", function () { setDemo("inbox"); });
      dBefore.addEventListener("click", function () { setDemo("before"); });

      /* LP Demo Video Player (prefers-reduced-motion aware, custom minimal HUD) */
      var video = document.getElementById("lp-demo-video");
      var playerRoot = document.getElementById("video-player-root");
      var stage = document.getElementById("video-stage");
      var playBtn = document.getElementById("video-play-btn");
      var centerPlayBtn = document.getElementById("video-center-play");
      var iconPlay = document.getElementById("icon-play");
      var iconPause = document.getElementById("icon-pause");
      var muteTopBtn = document.getElementById("video-mute-top");
      var muteHudBtn = document.getElementById("video-mute-btn");
      var muteTopLabel = document.getElementById("video-mute-top-label");
      var muteHudLabel = document.getElementById("video-mute-hud-label");
      var volOffTop = document.getElementById("icon-vol-off-top");
      var volOnTop = document.getElementById("icon-vol-on-top");
      var volOffHud = document.getElementById("icon-vol-off-hud");
      var volOnHud = document.getElementById("icon-vol-on-hud");
      var statusText = document.getElementById("video-status-text");
      var scrub = document.getElementById("video-scrub");
      var progressEl = document.getElementById("video-progress");
      var timeEl = document.getElementById("video-time");
      var fsBtn = document.getElementById("video-fs-btn");

      if (video && stage) {
        var reducedMotion =
          window.matchMedia &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;

        function fmtTime(sec) {
          if (!isFinite(sec) || sec < 0) return "0:00";
          var total = Math.floor(sec);
          var m = Math.floor(total / 60);
          var s = total % 60;
          return m + ":" + (s < 10 ? "0" : "") + s;
        }

        function syncPlayState() {
          var paused = video.paused;
          stage.classList.toggle("is-paused", paused);
          if (iconPlay) iconPlay.classList.toggle("hidden", !paused);
          if (iconPause) iconPause.classList.toggle("hidden", paused);
          if (playBtn) {
            playBtn.setAttribute("aria-label", paused ? "Play demo video" : "Pause demo video");
          }
          if (statusText) {
            if (paused) {
              statusText.textContent = reducedMotion ? "Paused · Reduced motion" : "Paused";
            } else {
              statusText.textContent = video.muted ? "Autoplay · Muted" : "Audio on";
            }
          }
        }

        function syncMuteState() {
          var unmuted = !video.muted;
          [muteTopBtn, muteHudBtn].forEach(function (btn) {
            if (!btn) return;
            btn.setAttribute("aria-pressed", unmuted ? "true" : "false");
            btn.setAttribute("aria-label", unmuted ? "Mute demo video" : "Unmute demo video");
          });
          if (muteTopLabel) muteTopLabel.textContent = unmuted ? "Mute" : "Sound on";
          if (muteHudLabel) muteHudLabel.textContent = unmuted ? "Mute" : "Sound on";
          if (volOffTop) volOffTop.classList.toggle("hidden", unmuted);
          if (volOnTop) volOnTop.classList.toggle("hidden", !unmuted);
          if (volOffHud) volOffHud.classList.toggle("hidden", unmuted);
          if (volOnHud) volOnHud.classList.toggle("hidden", !unmuted);
          syncPlayState();
        }

        function syncProgress() {
          var dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 28.1;
          var cur = isFinite(video.currentTime) ? video.currentTime : 0;
          var pct = Math.max(0, Math.min(100, (cur / dur) * 100));
          if (progressEl) progressEl.style.width = pct.toFixed(2) + "%";
          if (timeEl) timeEl.textContent = fmtTime(cur) + " / " + fmtTime(dur);
          if (scrub) {
            scrub.setAttribute("aria-valuemax", String(Math.round(dur)));
            scrub.setAttribute("aria-valuenow", String(Math.round(cur)));
            scrub.setAttribute("aria-valuetext", fmtTime(cur) + " of " + fmtTime(dur));
          }
        }

        function togglePlay() {
          if (video.paused) {
            var p = video.play();
            if (p && typeof p.catch === "function") p.catch(function () {});
          } else {
            video.pause();
          }
        }

        function toggleMute() {
          video.muted = !video.muted;
          if (!video.muted && video.volume === 0) {
            video.volume = 1;
          }
          if (!video.muted && video.paused) {
            var p = video.play();
            if (p && typeof p.catch === "function") p.catch(function () {});
          }
          syncMuteState();
        }

        function seekToClientX(clientX) {
          if (!scrub) return;
          var rect = scrub.getBoundingClientRect();
          if (rect.width <= 0) return;
          var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
          var dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 28.1;
          video.currentTime = ratio * dur;
          syncProgress();
        }

        if (reducedMotion) {
          video.removeAttribute("autoplay");
          video.pause();
        } else {
          var initPlay = video.play();
          if (initPlay && typeof initPlay.catch === "function") {
            initPlay.catch(function () { syncPlayState(); });
          }
        }

        video.addEventListener("click", togglePlay);
        if (playBtn) playBtn.addEventListener("click", togglePlay);
        if (centerPlayBtn) centerPlayBtn.addEventListener("click", togglePlay);
        if (muteTopBtn) muteTopBtn.addEventListener("click", toggleMute);
        if (muteHudBtn) muteHudBtn.addEventListener("click", toggleMute);

        if (scrub) {
          var dragging = false;
          scrub.addEventListener("pointerdown", function (e) {
            dragging = true;
            if (scrub.setPointerCapture) scrub.setPointerCapture(e.pointerId);
            seekToClientX(e.clientX);
          });
          scrub.addEventListener("pointermove", function (e) {
            if (dragging) seekToClientX(e.clientX);
          });
          scrub.addEventListener("pointerup", function () { dragging = false; });
          scrub.addEventListener("pointercancel", function () { dragging = false; });
          scrub.addEventListener("keydown", function (e) {
            var dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 28.1;
            if (e.key === "ArrowLeft") { e.preventDefault(); video.currentTime = Math.max(0, video.currentTime - 5); syncProgress(); }
            else if (e.key === "ArrowRight") { e.preventDefault(); video.currentTime = Math.min(dur, video.currentTime + 5); syncProgress(); }
            else if (e.key === "Home") { e.preventDefault(); video.currentTime = 0; syncProgress(); }
            else if (e.key === "End") { e.preventDefault(); video.currentTime = dur; syncProgress(); }
          });
        }

        if (fsBtn) {
          fsBtn.addEventListener("click", function () {
            if (document.fullscreenElement) {
              document.exitFullscreen().catch(function () {});
            } else if (stage.requestFullscreen) {
              stage.requestFullscreen().catch(function () {});
            } else if (video.webkitEnterFullscreen) {
              video.webkitEnterFullscreen();
            }
          });
        }

        if (playerRoot) {
          playerRoot.addEventListener("keydown", function (e) {
            if (e.target === scrub) return;
            if (e.key === " " || e.key === "k" || e.key === "K") {
              e.preventDefault();
              togglePlay();
            } else if (e.key === "m" || e.key === "M") {
              e.preventDefault();
              toggleMute();
            } else if (e.key === "ArrowLeft") {
              e.preventDefault();
              video.currentTime = Math.max(0, video.currentTime - 5);
              syncProgress();
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              var dur = isFinite(video.duration) && video.duration > 0 ? video.duration : 28.1;
              video.currentTime = Math.min(dur, video.currentTime + 5);
              syncProgress();
            }
          });
        }

        video.addEventListener("play", syncPlayState);
        video.addEventListener("pause", syncPlayState);
        video.addEventListener("volumechange", syncMuteState);
        video.addEventListener("loadedmetadata", syncProgress);
        video.addEventListener("timeupdate", syncProgress);
        syncMuteState();
        syncProgress();
      }
    })();
  </script>
</body>
</html>`;
}
