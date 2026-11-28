function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderJoinRoomHtml(opts: {
  origin: string;
  code: string;
  found: boolean;
  roomName?: string;
  memberCount?: number;
}): string {
  const origin = escapeHtml(opts.origin);
  const code = escapeHtml(opts.code);
  const mcpUrl = `${origin}/mcp`;

  if (!opts.found) {
    return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Session ${code} Not Found — askpeer</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:#08090c; color:#f4f4f5; font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif; padding:24px; }
    .card { max-width:520px; width:100%; background:#0d0f15; border:1px solid rgba(251,113,133,0.28); border-radius:16px; padding:30px; box-shadow:0 24px 48px rgba(0,0,0,0.6); }
    .pill { display:inline-block; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11px; color:#fda4af; background:rgba(244,63,94,0.12); border:1px solid rgba(251,113,133,0.3); padding:3px 10px; border-radius:999px; }
    h1 { font-size:22px; margin:14px 0 8px; }
    p { font-size:14px; line-height:1.6; color:#a1a1aa; margin:0 0 16px; }
    code { font-family:ui-monospace,SFMono-Regular,Menlo,monospace; color:#e4e4e7; background:rgba(255,255,255,0.06); padding:2px 6px; border-radius:5px; }
    a.btn { display:inline-block; border:1px solid rgba(52,211,153,0.35); background:rgba(16,185,129,0.12); color:#6ee7b7; text-decoration:none; padding:9px 15px; border-radius:8px; font-family:ui-monospace,monospace; font-size:12.5px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="pill">404 &middot; Session Not Found</span>
    <h1>Room <code>${code}</code> isn&apos;t active</h1>
    <p>This 6-digit pairing code doesn&apos;t match an active askpeer session (it may have been mistyped or closed after all peers left).</p>
    <p>Ask your teammate for a fresh code, or tell your coding agent: <code>Create an askpeer session</code>.</p>
    <a class="btn" href="${origin}">&larr; Set up askpeer (${mcpUrl})</a>
  </div>
</body>
</html>`;
  }

  const roomName = escapeHtml(opts.roomName || "Peer Session");
  const count = opts.memberCount ?? 1;
  const memberLabel = `${count} peer${count === 1 ? "" : "s"} connected`;

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Join "${roomName}" (${code}) — askpeer</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <style>
    :root {
      color-scheme: dark;
      --bg: #08090c;
      --panel: #0d0f15;
      --border: rgba(255,255,255,0.1);
      --text: #f4f4f5;
      --muted: #a1a1aa;
      --emerald: #34d399;
      --emerald-border: rgba(52,211,153,0.35);
      --font-sans: -apple-system, BlinkMacSystemFont, "Inter", sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center;
      background: radial-gradient(ellipse 65% 45% at 50% 0%, rgba(16,185,129,0.14), transparent), var(--bg);
      color:var(--text); font-family:var(--font-sans); padding:24px;
    }
    .card {
      max-width:600px; width:100%; background:var(--panel); border:1px solid var(--border);
      border-radius:18px; padding:30px; box-shadow:0 24px 54px rgba(0,0,0,0.6);
    }
    .top { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; margin-bottom:18px; }
    .status {
      display:inline-flex; align-items:center; gap:7px; font-family:var(--font-mono); font-size:11.5px;
      color:#6ee7b7; background:rgba(16,185,129,0.12); border:1px solid var(--emerald-border);
      padding:4px 11px; border-radius:999px;
    }
    .dot { width:7px; height:7px; border-radius:999px; background:var(--emerald); }
    h1 { font-size:24px; margin:0 0 6px; letter-spacing:-0.02em; }
    .code-hero {
      margin:16px 0 22px; padding:14px 18px; border-radius:12px;
      border:1px solid var(--emerald-border); background:rgba(6,78,59,0.18);
      display:flex; align-items:center; justify-content:space-between; gap:12px;
    }
    .code-num { font-family:var(--font-mono); font-size:26px; font-weight:700; color:#6ee7b7; letter-spacing:0.06em; }
    .step { margin-top:18px; }
    .step-title { font-size:12.5px; font-weight:600; text-transform:uppercase; letter-spacing:0.06em; color:#6ee7b7; font-family:var(--font-mono); margin-bottom:8px; }
    .cmd-box {
      display:flex; align-items:center; justify-content:space-between; gap:10px;
      background:#07080c; border:1px solid rgba(255,255,255,0.12); border-radius:10px; padding:11px 14px;
      font-family:var(--font-mono); font-size:12.5px; color:#e4e4e7; overflow-x:auto;
    }
    .copy-btn {
      flex-shrink:0; border:1px solid rgba(255,255,255,0.16); background:rgba(255,255,255,0.05);
      color:#e4e4e7; border-radius:7px; padding:5px 11px; font-family:var(--font-mono); font-size:11.5px; cursor:pointer;
    }
    .copy-btn:hover { border-color:var(--emerald-border); color:#6ee7b7; }
    .foot { margin-top:22px; padding-top:14px; border-top:1px solid rgba(255,255,255,0.07); display:flex; justify-content:space-between; font-size:12px; color:var(--muted); }
    .foot a { color:#6ee7b7; text-decoration:none; font-family:var(--font-mono); }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <span style="font-family:var(--font-mono);font-weight:600;font-size:14px;">askpeer &middot; Peer Session Invite</span>
      <span class="status"><span class="dot"></span>Active &middot; ${escapeHtml(memberLabel)}</span>
    </div>

    <h1>${roomName}</h1>
    <p style="margin:0;font-size:14px;color:var(--muted);line-height:1.55;">Pair your coding agent with this session in 10 seconds — zero CLI or GitHub repo setup required.</p>

    <div class="code-hero">
      <div>
        <div style="font-size:11px;text-transform:uppercase;letter-spacing:0.08em;color:var(--muted);font-family:var(--font-mono);">6-Digit Pairing Code</div>
        <div class="code-num">${code}</div>
      </div>
      <div style="font-size:12px;color:var(--muted);text-align:right;">Private room checkpoints<br/>are visible only to members</div>
    </div>

    <div class="step">
      <div class="step-title">Step 1 &middot; Connect Remote MCP (1-Click Browser Auth)</div>
      <div class="cmd-box">
        <code id="cmd-1">claude mcp add --transport http askpeer ${mcpUrl}</code>
        <button type="button" class="copy-btn" data-copy="cmd-1">Copy</button>
      </div>
      <div style="margin-top:6px;font-size:12px;color:var(--muted);">Or register <code>${mcpUrl}</code> in Cursor, Codex, Orca, or Windsurf.</div>
    </div>

    <div class="step">
      <div class="step-title">Step 2 &middot; Tell Your Coding Agent</div>
      <div class="cmd-box">
        <code id="cmd-2">Join askpeer session ${code}</code>
        <button type="button" class="copy-btn" data-copy="cmd-2">Copy</button>
      </div>
    </div>

    <div class="foot">
      <span>Zero-CLI Pure Remote MCP</span>
      <a href="${origin}">askpeer.dev &rarr;</a>
    </div>
  </div>
  <script>
    document.querySelectorAll(".copy-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var target = document.getElementById(btn.getAttribute("data-copy"));
        if (target && navigator.clipboard) {
          navigator.clipboard.writeText(target.textContent || "").then(function () {
            btn.textContent = "Copied";
            setTimeout(function () { btn.textContent = "Copy"; }, 1400);
          });
        }
      });
    });
  </script>
</body>
</html>`;
}
