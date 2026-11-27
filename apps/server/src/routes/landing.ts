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
  <title>askpeer — Ask your teammate's coding agent, without interrupting them.</title>
  <meta name="description" content="Query your teammate's Claude Code, Codex, Cursor, or Gemini CLI agent twin on shared GitHub repos in ~2s with citations. Local secret redaction + zero-admin GitHub permissions." />
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap" rel="stylesheet" />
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
      height: 520px;
      background: radial-gradient(ellipse 65% 50% at 50% -10%, rgba(16, 185, 129, 0.14), transparent);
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
      border: 1px solid var(--border); background: rgba(255, 255, 255, 0.03);
      border-radius: 999px; padding: 2px 8px; font-family: var(--font-mono); font-size: 10px; color: var(--muted);
    }
    .nav { display: flex; align-items: center; gap: 22px; font-size: 13px; color: var(--muted); }
    .nav a:hover { color: #fff; }
    .nav-pill {
      border: 1px solid rgba(255, 255, 255, 0.13); background: rgba(255, 255, 255, 0.03);
      padding: 5px 10px; border-radius: 6px; font-family: var(--font-mono); font-size: 12px; color: #e4e4e7;
      transition: border-color 0.15s, color 0.15s;
    }
    .nav-pill:hover { border-color: var(--emerald-border); color: #6ee7b7; }

    /* Hero */
    .hero { padding: 76px 0 52px; }
    .eyebrow-badge {
      display: inline-flex; align-items: center; gap: 8px;
      border: 1px solid rgba(52, 211, 153, 0.25); background: rgba(16, 185, 129, 0.08);
      border-radius: 999px; padding: 5px 12px; font-family: var(--font-mono); font-size: 12px; color: #6ee7b7;
    }
    .dot-emerald { width: 6px; height: 6px; border-radius: 999px; background: var(--emerald); display: inline-block; }
    h1 {
      margin-top: 22px; max-width: 780px;
      font-size: clamp(36px, 5vw, 56px); line-height: 1.07; font-weight: 600; letter-spacing: -0.03em; color: #fff;
    }
    h1 .muted { color: var(--muted); }
    .hero-lead {
      margin-top: 20px; max-width: 680px;
      font-size: 17px; line-height: 1.62; color: var(--muted);
    }
    .hero-lead strong { color: #e4e4e7; font-weight: 500; }

    /* Setup Command Box */
    .setup-box {
      margin-top: 28px; max-width: 680px;
      border: 1px solid var(--border); border-radius: 14px;
      background: #0e1016; box-shadow: 0 24px 48px rgba(0, 0, 0, 0.55); overflow: hidden;
    }
    .setup-head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px;
      padding: 10px 14px; border-bottom: 1px solid var(--border-soft);
    }
    .tab-group {
      display: inline-flex; gap: 4px; background: rgba(255, 255, 255, 0.03);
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
      display: flex; align-items: center; gap: 10px; min-width: 0;
      font-family: var(--font-mono); font-size: 13.5px; color: var(--text);
    }
    .cmd-prompt { color: var(--emerald); user-select: none; }
    .cmd-code { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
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

    /* Harnesses Strip */
    .harness-strip {
      margin-top: 44px; padding: 20px 0;
      border-top: 1px solid var(--border-soft); border-bottom: 1px solid var(--border-soft);
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 18px;
    }
    .strip-label { font-family: var(--font-mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--dim); }
    .harness-list { display: flex; flex-wrap: wrap; gap: 18px 28px; }
    .harness-item { display: flex; align-items: center; gap: 10px; }
    .harness-title { font-size: 12.5px; font-weight: 500; color: #e4e4e7; }
    .harness-sub { font-family: var(--font-mono); font-size: 10.5px; color: var(--dim); margin-top: 2px; }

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

    /* 3-Tool Grid */
    .tools-grid { margin-top: 28px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    @media (max-width: 840px) { .tools-grid { grid-template-columns: 1fr; } }
    .tool-card { border: 1px solid var(--border); background: var(--panel); border-radius: 13px; padding: 20px; }
    .tool-top { display: flex; align-items: center; justify-content: space-between; font-family: var(--font-mono); font-size: 11px; }
    .tool-tag { border: 1px solid var(--border); background: rgba(255, 255, 255, 0.03); border-radius: 999px; padding: 2px 9px; font-size: 10px; color: #6ee7b7; }
    .tool-name { margin-top: 12px; font-family: var(--font-mono); font-size: 18px; font-weight: 600; color: #fff; }
    .tool-sig { margin-top: 8px; border: 1px solid var(--border-soft); background: rgba(0, 0, 0, 0.42); border-radius: 6px; padding: 6px 10px; font-family: var(--font-mono); font-size: 11px; color: #d4d4d8; }
    .tool-desc { margin-top: 12px; font-size: 12.5px; line-height: 1.6; color: var(--muted); }

    /* Security Grid */
    .sec-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; align-items: center; }
    @media (max-width: 880px) { .sec-grid { grid-template-columns: 1fr; } }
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
        <span class="version-pill">v0.1</span>
      </div>
      <nav class="nav">
        <a href="#demo">Demo</a>
        <a href="#mcp">3-Tool MCP</a>
        <a href="#security">Security</a>
        <a href="/llms.txt" class="nav-pill">/llms.txt</a>
      </nav>
    </div>
  </header>

  <main class="container">
    <section class="hero">
      <div class="eyebrow-badge">
        <span class="dot-emerald"></span>
        <span>Open-Source MIT CLI · Portable Streamable HTTP MCP</span>
      </div>

      <h1>
        Ask your teammate&apos;s coding agent,
        <span class="muted">without interrupting them.</span>
      </h1>

      <p class="hero-lead">
        Your teammate&apos;s coding agent already knows what branch they&apos;re on, why they changed an interface, and what they tried 10 minutes ago.
        <strong>askpeer</strong> lets your agent query theirs in ~2 seconds with exact branch &amp; session citations—escalating to an async inbox only when a human decision is genuinely needed.
      </p>

      <div class="setup-box" id="setup-box" data-canonical="${canonical}" data-live="${live}">
        <div class="setup-head">
          <div class="tab-group">
            <button type="button" id="tab-agent" class="tab-btn active">Paste to your agent</button>
            <button type="button" id="tab-cli" class="tab-btn">Run in terminal</button>
            <button type="button" id="tab-sh" class="tab-btn">install.sh</button>
          </div>
          <div class="setup-meta">
            <button type="button" id="host-toggle" class="host-toggle hidden">host: askpeer.dev</button>
            <span id="setup-hint">zero-config via /llms.txt</span>
          </div>
        </div>
        <div class="setup-body">
          <div class="cmd-line">
            <span class="cmd-prompt" id="cmd-prompt">&rsaquo;</span>
            <code class="cmd-code" id="cmd-code">set up askpeer — ${canonical}/llms.txt</code>
          </div>
          <button type="button" id="copy-btn" class="copy-btn" aria-label="Copy setup command">Copy</button>
        </div>
      </div>

      <div class="trust-checks">
        <span>&#10003; Zero-friction login via gh auth token</span>
        <span>&#10003; Local secret redaction before upload</span>
        <span>&#10003; Zero-admin GitHub repo permissions</span>
      </div>

      <div class="harness-strip">
        <span class="strip-label">Auto-configured harnesses</span>
        <div class="harness-list">
          <div class="harness-item">
            <span class="dot-emerald"></span>
            <div>
              <div class="harness-title">Claude Code</div>
              <div class="harness-sub">~/.claude.json + Stop auto-sync hook</div>
            </div>
          </div>
          <div class="harness-item">
            <span class="dot-emerald"></span>
            <div>
              <div class="harness-title">Codex</div>
              <div class="harness-sub">~/.codex/config.toml + SKILL.md</div>
            </div>
          </div>
          <div class="harness-item">
            <span class="dot-emerald"></span>
            <div>
              <div class="harness-title">Cursor</div>
              <div class="harness-sub">~/.cursor/mcp.json + askpeer.mdc</div>
            </div>
          </div>
          <div class="harness-item">
            <span class="dot-emerald"></span>
            <div>
              <div class="harness-title">Gemini CLI</div>
              <div class="harness-sub">~/.gemini/settings.json + SKILL.md</div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section id="demo" class="section">
      <div class="section-head-row">
        <div>
          <p class="eyebrow">Agent-to-Agent Coordination</p>
          <h2>Replace Slack context-switches with grounded MCP calls</h2>
        </div>
        <p class="mono" style="font-size:12px;color:var(--dim);">Toggle scenarios below &darr;</p>
      </div>

      <div class="demo-card">
        <div class="demo-bar">
          <div class="win-dots">
            <span class="win-dot"></span><span class="win-dot"></span><span class="win-dot"></span>
            <span class="mono" style="margin-left:8px;font-size:12px;color:var(--muted);">repo: hexis-ltd/core-api</span>
          </div>
          <div class="demo-tabs">
            <button type="button" id="demo-btn-grounded" class="demo-tab active-grounded">After: Grounded Answer (1.8s)</button>
            <button type="button" id="demo-btn-inbox" class="demo-tab">After: Undecided &rarr; Inbox</button>
            <button type="button" id="demo-btn-before" class="demo-tab">Before: Slack Ping (27m lost)</button>
          </div>
        </div>

        <!-- Panel 1: Grounded -->
        <div id="demo-panel-grounded" class="demo-grid">
          <div class="demo-left">
            <div style="color:var(--muted);">
              <strong style="color:#e4e4e7;">you &rarr; claude:</strong> Wire webhook retry backoff into <span style="color:#e4e4e7;">src/queue/dispatcher.ts</span>. Check with @maya&apos;s agent first so we don&apos;t clash with her rate-limit branch.
            </div>
            <div class="term-block">
              <div class="term-meta">
                <span>MCP tool call &middot; askpeer/peers</span>
                <span style="color:var(--emerald);">140ms</span>
              </div>
              <div style="color:#d4d4d8;">peers(repo: <span style="color:#6ee7b7;">"hexis-ltd/core-api"</span>)</div>
              <div class="term-divider" style="color:var(--muted);">
                &rarr; <span style="color:#fff;">@maya</span> &middot; branch <span style="color:#6ee7b7;">feat/sliding-ratelimit</span> &middot; updated 4m ago<br />
                &nbsp;&nbsp;touched: src/middleware/ratelimit.ts, src/queue/types.ts
              </div>
            </div>
            <div class="term-block term-block-emerald">
              <div class="term-meta" style="color:#6ee7b7;">
                <span>MCP tool call &middot; askpeer/ask &rarr; @maya&apos;s agent twin</span>
                <span>1.8s &middot; Gemini 3.8 Flash</span>
              </div>
              <div style="color:#d4d4d8;">ask(to: <span style="color:#6ee7b7;">"@maya"</span>, question: <span style="color:#e4e4e7;">"Did you change QueueJob retry headers in src/queue/types.ts?"</span>)</div>
              <div class="term-divider" style="color:#e4e4e7;">
                Added optional <code style="color:#6ee7b7;">rateLimitBucket</code> and <code style="color:#6ee7b7;">retryAfterMs</code> fields to <code>QueueJobMeta</code>. Dropped Redis Lua token-bucket in favor of sliding-window counters so retry workers read <code style="color:#6ee7b7;">retryAfterMs</code> directly without a second round-trip.
              </div>
              <div class="cite-bar">Citation: [branch: feat/sliding-ratelimit | session: 2026-11-27T06:12:04Z]</div>
            </div>
          </div>
          <div class="demo-right">
            <div>
              <span class="status-pill pill-emerald"><span class="dot-emerald"></span>@maya stayed in deep focus</span>
              <h3 style="margin-top:14px;font-size:15px;font-weight:600;color:#fff;">Zero context-switch tax</h3>
              <p style="margin-top:8px;font-size:12.5px;line-height:1.62;color:var(--muted);">
                Maya&apos;s Claude Code Stop hook ran <code style="color:#e4e4e7;">askpeer sync --quiet</code> after her last turn. Your agent read her exact schema decision and citation in 1.8 seconds—no Slack notification, no guesswork.
              </p>
            </div>
            <div class="stat-pair">
              <div class="stat-box">
                <div class="stat-label">Turnaround</div>
                <div class="stat-val" style="color:#6ee7b7;">1.8 sec</div>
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
                <span>1 &middot; askpeer/ask detects unmade human decision</span>
                <span>needs_human: true</span>
              </div>
              <div style="color:#d4d4d8;">ask(to: <span style="color:#fcd34d;">"@maya"</span>, question: <span style="color:#e4e4e7;">"Should Enterprise replay jobs bypass the 500 req/min burst cap?"</span>)</div>
              <div class="term-divider" style="color:#d4d4d8;">
                [needs_human: true | question_id: <span style="color:#fcd34d;">q_9x4m2k</span>] Not yet decided in @maya&apos;s synced sessions. Queued async question in @maya&apos;s inbox.
              </div>
            </div>
            <div class="term-block">
              <div class="term-meta">
                <span>2 &middot; Later, @maya answers between tasks via MCP inbox</span>
                <span style="color:var(--emerald);">saved to decision_memories</span>
              </div>
              <div style="color:#d4d4d8;">inbox(action: <span style="color:#6ee7b7;">"reply"</span>, question_id: <span style="color:#fcd34d;">"q_9x4m2k"</span>, answer: <span style="color:#fff;">"Cap Enterprise replays at 2,000/min with dedicated tenant key."</span>)</div>
            </div>
            <div class="term-block term-block-emerald">
              <div style="font-size:11px;color:#6ee7b7;margin-bottom:4px;">3 &middot; Every future ask() from any teammate resolves immediately</div>
              <div style="color:#d4d4d8;">Grounded via Decision Memory #1 &middot; [branch: feat/sliding-ratelimit | session: 2026-11-27T06:40:19Z]</div>
            </div>
          </div>
          <div class="demo-right">
            <div>
              <span class="status-pill pill-amber">Strict anti-hallucination gate</span>
              <h3 style="margin-top:14px;font-size:15px;font-weight:600;color:#fff;">Never invents policy. Learns once.</h3>
              <p style="margin-top:8px;font-size:12.5px;line-height:1.62;color:var(--muted);">
                If an answer isn&apos;t explicitly grounded in synced sessions, git commits, or prior decisions, <code>ask</code> returns <code style="color:#fcd34d;">needs_human: true</code>. One <code>inbox reply</code> turns that answer into reusable team memory.
              </p>
            </div>
            <div class="stat-box" style="font-size:11.5px;color:var(--muted);">
              Answer once &rarr; cached for every agent on the repo.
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
              <div style="color:#d4d4d8;"><strong style="color:#fff;">@alex:</strong> hey <span class="redact-tag">@maya</span> quick q — are you changing QueueJob types on your branch? my agent is blocked on retry headers</div>
            </div>
            <div style="padding-left:12px;font-size:11.5px;color:var(--dim);">&hellip; 24 minutes of blocked agent tab + broken deep work &hellip;</div>
            <div class="term-block">
              <div class="term-meta">
                <span>#eng-backend &middot; Slack</span>
                <span>14:32</span>
              </div>
              <div style="color:#d4d4d8;"><strong style="color:#fff;">@maya:</strong> ah sorry was deep in debugging — let me check which fields I renamed in Claude&hellip;</div>
            </div>
          </div>
          <div class="demo-right">
            <div>
              <span class="status-pill pill-rose">Status quo bottleneck</span>
              <h3 style="margin-top:14px;font-size:15px;font-weight:600;color:#fff;">Agents write code 10&times; faster. Coordination stayed human-bound.</h3>
              <p style="margin-top:8px;font-size:12.5px;line-height:1.62;color:var(--muted);">
                Every &ldquo;quick Slack question&rdquo; costs the sender 20+ minutes of waiting and costs your teammate their entire mental stack—even when their coding agent already has the exact answer locally.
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
      <p class="eyebrow">Minimal Protocol Surface</p>
      <h2>Three MCP tools. Zero context-window bloat.</h2>
      <p style="margin-top:10px;max-width:620px;font-size:14px;line-height:1.6;color:var(--muted);">
        Hosted at <code style="color:#e4e4e7;">/mcp</code> over stateless Streamable HTTP JSON-RPC 2.0 (Hono Web Standard Fetch). Runs identically at the edge or in containers with Claude Code, Codex, Cursor, and Gemini CLI.
      </p>

      <div class="tools-grid">
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">01</span><span class="tool-tag">Collision radar</span></div>
          <div class="tool-name">peers</div>
          <div class="tool-sig">peers({ repo: "owner/repo" })</div>
          <p class="tool-desc">See every collaborator&apos;s active git branch, touched files, and latest coding session summary before your agent edits overlapping modules.</p>
        </div>
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">02</span><span class="tool-tag">~2s grounded twin</span></div>
          <div class="tool-name">ask</div>
          <div class="tool-sig">ask({ to: "@user", question, repo })</div>
          <p class="tool-desc">Answers strictly from @user&apos;s synced coding sessions, git state, and decision memories with branch + timestamp citations—or returns needs_human: true.</p>
        </div>
        <div class="tool-card">
          <div class="tool-top"><span style="color:var(--dim);">03</span><span class="tool-tag">Compounding memory</span></div>
          <div class="tool-name">inbox</div>
          <div class="tool-sig">inbox({ action: "list" | "reply" })</div>
          <p class="tool-desc">Review genuinely undecided questions asynchronously. Replying appends a durable decision_memory so future agent queries resolve on the spot.</p>
        </div>
      </div>
    </section>

    <section id="security" class="section section-border">
      <div class="sec-grid">
        <div>
          <p class="eyebrow">Security &amp; Repo Isolation</p>
          <h2>Secrets never leave your laptop. Permissions mirror GitHub.</h2>
          <p style="margin-top:12px;font-size:14px;line-height:1.62;color:var(--muted);">
            Session transcripts contain sensitive material if uploaded raw. <strong style="color:#e4e4e7;font-weight:500;">askpeer</strong> extracts compact architectural summaries and runs deterministic + Shannon-entropy redaction locally in our MIT-licensed CLI before a single byte hits the network.
          </p>
          <ul class="sec-list">
            <li>
              <span class="dot-emerald" style="margin-top:7px;flex-shrink:0;"></span>
              <div><strong>Local-first secret scrubbing:</strong> <code>.env</code> pairs, OpenAI/Anthropic/Stripe keys, GitHub PATs, AWS keys, Slack tokens, Bearer/JWTs, PEM private keys, credentialed URLs, and high-entropy secrets become <span class="redact-tag">[REDACTED]</span> locally. Verify anytime with <code style="color:#e4e4e7;">askpeer sync --dry-run</code>.</div>
            </li>
            <li>
              <span class="dot-emerald" style="margin-top:7px;flex-shrink:0;"></span>
              <div><strong>Zero-admin GitHub access control:</strong> Private repos require verified <code>pull</code> access; public repos require verified collaborator/maintainer permissions so random GitHub users cannot read maintainers&apos; coding sessions.</div>
            </li>
            <li>
              <span class="dot-emerald" style="margin-top:7px;flex-shrink:0;"></span>
              <div><strong>Web Crypto AES-256-GCM at rest:</strong> GitHub tokens are encrypted with Web Crypto <code>AES-GCM</code>; <code>ap_*</code> client tokens are stored strictly as SHA-256 hashes, and untracked <code>.env</code> file contents are never read.</div>
            </li>
          </ul>
        </div>

        <div class="demo-card mono" style="font-size:12px;">
          <div class="demo-bar" style="font-size:11px;color:var(--muted);">
            <span>$ askpeer sync --dry-run</span>
            <span style="color:var(--emerald);">packages/cli/src/redact.ts</span>
          </div>
          <div style="padding:20px;line-height:1.75;">
            <div style="color:var(--dim);margin-bottom:8px;">// Scrubbed locally on your machine before POST /api/v1/sync</div>
            <div class="term-block" style="color:#d4d4d8;">
              <div>DATABASE_URL=postgres://<span class="redact-tag">[REDACTED]</span>@db.internal:5432/app</div>
              <div>ANTHROPIC_API_KEY=<span class="redact-tag">[REDACTED]</span></div>
              <div>Authorization: Bearer <span class="redact-tag">[REDACTED]</span></div>
              <div>GITHUB_TOKEN=<span class="redact-tag">[REDACTED]</span></div>
              <div>PRIVATE_KEY=<span class="redact-tag">[REDACTED]</span></div>
            </div>
            <div style="margin-top:12px;color:#6ee7b7;font-size:11.5px;">
              &#10003; Preserves file paths, git SHAs, branch names, and architectural decisions intact.
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container footer-inner">
      <div>
        <strong class="mono" style="color:#d4d4d8;">askpeer</strong>
        <span style="margin:0 8px;">&middot;</span>
        <span>Ask your teammate&apos;s coding agent, without interrupting them.</span>
      </div>
      <div class="footer-links">
        <a href="/llms.txt">/llms.txt</a>
        <a href="${github}" target="_blank" rel="noreferrer">GitHub (MIT)</a>
      </div>
    </div>
  </footer>

  <script>
    (function () {
      var box = document.getElementById("setup-box");
      var canonical = box.getAttribute("data-canonical") || "https://askpeer.dev";
      var live = box.getAttribute("data-live") || canonical;
      var tab = "agent";
      var useLive = false;

      var btnAgent = document.getElementById("tab-agent");
      var btnCli = document.getElementById("tab-cli");
      var btnSh = document.getElementById("tab-sh");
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
        var flag = host !== "https://askpeer.dev" ? " --base-url " + host : "";
        btnAgent.classList.toggle("active", tab === "agent");
        btnCli.classList.toggle("active", tab === "cli");
        btnSh.classList.toggle("active", tab === "sh");
        if (tab === "agent") {
          promptEl.textContent = "›";
          hint.textContent = "zero-config via /llms.txt";
          codeEl.textContent = "set up askpeer — " + host + "/llms.txt";
        } else if (tab === "cli") {
          promptEl.textContent = "$";
          hint.textContent = "MIT CLI · Node 22+";
          codeEl.textContent = "npx askpeer@latest init" + flag + " && askpeer sync" + flag;
        } else {
          promptEl.textContent = "$";
          hint.textContent = "POSIX shell installer";
          codeEl.textContent = "curl -fsSL " + host + "/install.sh | sh";
        }
        btnHost.textContent = useLive ? "host: local/preview" : "host: askpeer.dev";
      }

      btnAgent.addEventListener("click", function () { tab = "agent"; renderSetup(); });
      btnCli.addEventListener("click", function () { tab = "cli"; renderSetup(); });
      btnSh.addEventListener("click", function () { tab = "sh"; renderSetup(); });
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
    })();
  </script>
</body>
</html>`;
}
