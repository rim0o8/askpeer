function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface AuthorizePageParams {
  origin: string;
  clientName: string;
  clientId: string;
  redirectUri: string;
  responseType: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state: string;
  scope: string;
  resource: string;
  csrfToken: string;
  sessionUser: {
    handle: string;
    displayName: string | null;
    githubVerified: boolean;
  } | null;
  forceSwitch: boolean;
  githubWebOAuthEnabled: boolean;
  errorMessage?: string;
  requireRecoveryForHandle?: string;
  prefillHandle?: string;
  prefillDisplayName?: string;
  revealedRecoveryKey?: string;
}

export function renderOAuthErrorHtml(opts: {
  title: string;
  message: string;
  origin: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)} — askpeer</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <style>
    body { margin:0; min-height:100vh; display:flex; align-items:center; justify-content:center; background:#08090c; color:#f4f4f5; font-family:-apple-system,BlinkMacSystemFont,"Inter",sans-serif; padding:24px; }
    .card { max-width:460px; width:100%; background:#0d0f15; border:1px solid rgba(251,113,133,0.3); border-radius:16px; padding:28px; box-shadow:0 24px 48px rgba(0,0,0,0.55); }
    .badge { display:inline-block; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:11px; color:#fda4af; background:rgba(244,63,94,0.14); border:1px solid rgba(251,113,133,0.3); padding:3px 9px; border-radius:999px; }
    h1 { font-size:20px; margin:14px 0 8px; }
    p { font-size:14px; line-height:1.6; color:#a1a1aa; margin:0 0 18px; }
    a { color:#6ee7b7; text-decoration:none; font-size:13px; font-family:ui-monospace,monospace; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">OAuth 2.1 Error</span>
    <h1>${escapeHtml(opts.title)}</h1>
    <p>${escapeHtml(opts.message)}</p>
    <a href="${escapeHtml(opts.origin)}">&larr; Back to askpeer</a>
  </div>
</body>
</html>`;
}

export function renderOAuthAuthorizeHtml(p: AuthorizePageParams): string {
  const showOneClick = Boolean(p.sessionUser && !p.forceSwitch && !p.errorMessage);
  const queryParams = new URLSearchParams({
    client_id: p.clientId,
    redirect_uri: p.redirectUri,
    response_type: p.responseType,
    code_challenge: p.codeChallenge,
    code_challenge_method: p.codeChallengeMethod,
  });
  if (p.state) queryParams.set("state", p.state);
  if (p.scope) queryParams.set("scope", p.scope);
  if (p.resource) queryParams.set("resource", p.resource);

  const switchUrl = `/oauth/authorize?${queryParams.toString()}&switch=1`;
  const githubWebStartUrl = `/oauth/github/start?${queryParams.toString()}`;

  const hiddenFields = `
    <input type="hidden" name="csrf_token" value="${escapeHtml(p.csrfToken)}" />
    <input type="hidden" name="client_id" value="${escapeHtml(p.clientId)}" />
    <input type="hidden" name="redirect_uri" value="${escapeHtml(p.redirectUri)}" />
    <input type="hidden" name="response_type" value="${escapeHtml(p.responseType)}" />
    <input type="hidden" name="code_challenge" value="${escapeHtml(p.codeChallenge)}" />
    <input type="hidden" name="code_challenge_method" value="${escapeHtml(p.codeChallengeMethod)}" />
    <input type="hidden" name="state" value="${escapeHtml(p.state)}" />
    <input type="hidden" name="scope" value="${escapeHtml(p.scope)}" />
    <input type="hidden" name="resource" value="${escapeHtml(p.resource)}" />
  `;

  return `<!DOCTYPE html>
<html lang="en" class="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Authorize ${escapeHtml(p.clientName)} — askpeer</title>
  <link rel="icon" type="image/svg+xml" href="/icon.svg" />
  <style>
    :root {
      color-scheme: dark;
      --bg: #08090c;
      --panel: #0d0f15;
      --border: rgba(255,255,255,0.1);
      --text: #f4f4f5;
      --muted: #a1a1aa;
      --dim: #71717a;
      --emerald: #34d399;
      --emerald-bg: rgba(16,185,129,0.14);
      --emerald-border: rgba(52,211,153,0.35);
      --font-sans: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    *, *::before, *::after { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: radial-gradient(ellipse 60% 45% at 50% 0%, rgba(16,185,129,0.13), transparent), var(--bg);
      color: var(--text); font-family: var(--font-sans); padding: 24px;
    }
    .card {
      width: 100%; max-width: 460px; background: var(--panel); border: 1px solid var(--border);
      border-radius: 16px; padding: 28px; box-shadow: 0 24px 54px rgba(0,0,0,0.6);
    }
    .brand { display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; }
    .brand-left { display: flex; align-items: center; gap: 10px; }
    .mark {
      width: 30px; height: 30px; border-radius: 8px; border: 1px solid var(--emerald-border);
      background: rgba(16,185,129,0.1); color: #6ee7b7; font-family: var(--font-mono);
      font-size: 12px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center;
    }
    .brand-title { font-family: var(--font-mono); font-weight: 600; font-size: 14px; }
    .pill {
      font-family: var(--font-mono); font-size: 11px; color: #6ee7b7;
      border: 1px solid var(--emerald-border); background: var(--emerald-bg);
      padding: 2px 9px; border-radius: 999px;
    }
    h1 { font-size: 20px; font-weight: 600; margin: 0 0 6px; letter-spacing: -0.02em; }
    .sub { font-size: 13.5px; color: var(--muted); line-height: 1.55; margin: 0 0 18px; }
    .client-badge { color: #fff; font-family: var(--font-mono); font-size: 13px; background: rgba(255,255,255,0.06); padding: 2px 7px; border-radius: 5px; }
    .alert {
      margin-bottom: 16px; padding: 11px 13px; border-radius: 10px; font-size: 13px; line-height: 1.5;
      border: 1px solid rgba(251,113,133,0.35); background: rgba(244,63,94,0.12); color: #fecdd3;
    }
    .recovery-box {
      margin-bottom: 16px; padding: 12px 14px; border-radius: 10px; font-size: 12.5px; line-height: 1.55;
      border: 1px solid var(--emerald-border); background: rgba(6,78,59,0.22); color: #d1fae5;
    }
    .recovery-code {
      display: block; margin-top: 6px; padding: 8px 10px; background: rgba(0,0,0,0.45);
      border-radius: 6px; font-family: var(--font-mono); font-size: 12px; color: #6ee7b7; word-break: break-all;
    }
    label { display: block; font-size: 12px; font-weight: 500; color: #d4d4d8; margin-bottom: 6px; }
    .field { margin-bottom: 14px; }
    .input-wrap { position: relative; display: flex; align-items: center; }
    .at-prefix {
      position: absolute; left: 12px; font-family: var(--font-mono); font-size: 14px; color: var(--emerald); pointer-events: none;
    }
    input[type="text"], input[type="password"] {
      width: 100%; background: #080a0f; border: 1px solid rgba(255,255,255,0.14); border-radius: 9px;
      padding: 10px 12px; color: #fff; font-size: 14px; font-family: var(--font-sans); outline: none;
    }
    input.handle-input { padding-left: 28px; font-family: var(--font-mono); }
    input:focus { border-color: var(--emerald); box-shadow: 0 0 0 2px rgba(52,211,153,0.18); }
    .btn-primary {
      width: 100%; border: 1px solid var(--emerald-border); background: #10b981; color: #04130d;
      font-weight: 600; font-size: 14px; padding: 11px 16px; border-radius: 9px; cursor: pointer;
      transition: filter 0.15s;
    }
    .btn-primary:hover { filter: brightness(1.08); }
    .btn-secondary {
      width: 100%; border: 1px solid var(--border); background: rgba(255,255,255,0.04); color: #e4e4e7;
      font-weight: 500; font-size: 13px; padding: 9px 14px; border-radius: 9px; cursor: pointer;
      text-align: center; display: inline-block; text-decoration: none; margin-top: 8px;
    }
    .btn-secondary:hover { border-color: rgba(255,255,255,0.25); }
    details {
      margin-top: 16px; border-top: 1px solid rgba(255,255,255,0.08); padding-top: 14px;
    }
    summary {
      cursor: pointer; font-size: 12.5px; color: var(--muted); font-weight: 500; list-style: none;
    }
    summary:hover { color: #fff; }
    .hint { font-size: 11.5px; color: var(--dim); margin-top: 5px; line-height: 1.45; }
    .row-links { margin-top: 14px; display: flex; justify-content: space-between; font-size: 12px; color: var(--muted); }
    .row-links a { color: #6ee7b7; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">
      <div class="brand-left">
        <span class="mark">ap</span>
        <span class="brand-title">askpeer</span>
      </div>
      <span class="pill">MCP OAuth 2.1</span>
    </div>

    <h1>Connect <span class="client-badge">${escapeHtml(p.clientName)}</span></h1>
    <p class="sub">Authorize your coding agent to join peer sessions, share checkpoints, and ask teammates&apos; agents on <code>${escapeHtml(p.origin)}/mcp</code>.</p>

    ${p.errorMessage ? `<div class="alert">${escapeHtml(p.errorMessage)}</div>` : ""}

    ${
      p.revealedRecoveryKey
        ? `<div class="recovery-box">
             <strong>Save your Recovery Key</strong> (needed only to sign in as <code>@${escapeHtml(p.sessionUser?.handle ?? "")}</code> from another browser):
             <code class="recovery-code">${escapeHtml(p.revealedRecoveryKey)}</code>
           </div>`
        : ""
    }

    ${
      showOneClick && p.sessionUser
        ? `
      <form method="POST" action="/oauth/authorize">
        ${hiddenFields}
        <input type="hidden" name="mode" value="session" />
        <button type="submit" class="btn-primary">
          Authorize as @${escapeHtml(p.sessionUser.handle)}${p.sessionUser.displayName ? ` (${escapeHtml(p.sessionUser.displayName)})` : ""}
        </button>
      </form>

      <form method="POST" action="/oauth/authorize" style="margin-top:8px;">
        ${hiddenFields}
        <input type="hidden" name="mode" value="rotate_recovery" />
        <button type="submit" class="btn-secondary">Generate / View Recovery Key for @${escapeHtml(p.sessionUser.handle)}</button>
      </form>

      <div class="row-links">
        <span>${p.sessionUser.githubVerified ? "&#10003; GitHub verified" : "Quick Handle session"}</span>
        <a href="${escapeHtml(switchUrl)}">Switch account</a>
      </div>
    `
        : `
      <form method="POST" action="/oauth/authorize">
        ${hiddenFields}
        <input type="hidden" name="mode" value="handle" />
        <div class="field">
          <label for="handle-input">Your Handle</label>
          <div class="input-wrap">
            <span class="at-prefix">@</span>
            <input
              id="handle-input"
              class="handle-input"
              type="text"
              name="handle"
              required
              pattern="[A-Za-z0-9@][A-Za-z0-9_-]{1,31}"
              placeholder="yuri"
              value="${escapeHtml(p.prefillHandle ?? "")}"
              autofocus
            />
          </div>
          <div class="hint">Zero GitHub or CLI required. Pick a new @handle to claim it immediately.</div>
        </div>

        <div class="field">
          <label for="display-name">Display Name <span style="color:var(--dim);font-weight:400;">(optional)</span></label>
          <input
            id="display-name"
            type="text"
            name="display_name"
            placeholder="Yuri"
            value="${escapeHtml(p.prefillDisplayName ?? "")}"
          />
        </div>

        <details ${p.requireRecoveryForHandle ? "open" : ""} style="margin-top:0;border-top:none;padding-top:0;margin-bottom:14px;">
          <summary style="font-size:12px;">${
            p.requireRecoveryForHandle
              ? `Enter Recovery Key for @${escapeHtml(p.requireRecoveryForHandle)}`
              : "Already claimed this @handle on another browser? Enter Recovery Key"
          }</summary>
          <div class="field" style="margin-top:8px;margin-bottom:0;">
            <input
              type="password"
              name="recovery_key"
              placeholder="ap_rec_..."
              autocomplete="off"
            />
          </div>
        </details>

        <button type="submit" class="btn-primary">Authorize Agent</button>
      </form>

      <details>
        <summary>Optional: Verify with GitHub (for owner/repo collaborator rooms)</summary>
        <form method="POST" action="/oauth/authorize" style="margin-top:12px;">
          ${hiddenFields}
          <input type="hidden" name="mode" value="github" />
          <div class="field">
            <label for="gh-token">GitHub Personal Access Token (<code>gh auth token</code>)</label>
            <input
              id="gh-token"
              type="password"
              name="github_token"
              required
              placeholder="gho_... / ghp_... / github_pat_..."
              autocomplete="off"
            />
            <div class="hint">Verified against GitHub&apos;s /user API and encrypted at rest with AES-256-GCM.</div>
          </div>
          <button type="submit" class="btn-secondary" style="margin-top:0;">Verify GitHub &amp; Authorize</button>
        </form>
        ${
          p.githubWebOAuthEnabled
            ? `<a href="${escapeHtml(githubWebStartUrl)}" class="btn-secondary">Continue with GitHub Web OAuth</a>`
            : ""
        }
      </details>
    `
    }
  </div>
</body>
</html>`;
}
