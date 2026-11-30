const REDACTED = "[REDACTED]";

const SAFE_ENV_KEYS = new Set([
  "NODE_ENV",
  "PORT",
  "HOST",
  "HOSTNAME",
  "TZ",
  "LANG",
  "LC_ALL",
  "LOG_LEVEL",
  "CI",
  "DEBUG",
  "VERBOSE",
  "TERM",
  "COLORTERM",
  "SHELL",
  "EDITOR",
  "ASKPEER_BASE_URL",
]);

const CLI_SAFE_ENV_KEYS = new Set([
  "NEXT_RUNTIME", "VERCEL_ENV", "VERCEL_REGION", "NEXT_PUBLIC_APP_NAME", "NEXT_PUBLIC_BASE_URL",
]);

const SENSITIVE_KEY_PATTERN =
  /(?:SECRET|TOKEN|PASS|PASSWORD|PWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY|CLIENT_SECRET|AUTH|CREDENTIAL|COOKIE|SESSION_KEY|SALT|SIGNING|WEBHOOK|ENCRYPTION|DATABASE_URL|POSTGRES_URL|REDIS_URL|MONGODB_URI|SUPABASE_SERVICE|BEARER)/i;

const SAFE_TRIVIAL_VALUES =
  /^(?:true|false|0|1|yes|no|on|off|null|undefined|development|production|test|staging|local|localhost|\d{1,5}|utf-?8)$/i;

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const GIT_SHA_REGEX = /^[0-9a-f]{7,40}$/;

const FILE_EXTENSION_REGEX =
  /\.(?:ts|tsx|js|jsx|mjs|cjs|json|jsonl|md|mdc|css|scss|html|yml|yaml|toml|sql|py|go|rs|java|kt|swift|rb|php|sh|zsh|lock|png|jpg|jpeg|svg|webp|ico)$/i;

export function shannonEntropy(str: string): number {
  if (!str) return 0;
  const counts = new Map<string, number>();
  for (const ch of str) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function looksLikeCodeOrPath(candidate: string): boolean {
  if (candidate.includes(REDACTED)) return true;
  if (UUID_REGEX.test(candidate)) return true;
  if (GIT_SHA_REGEX.test(candidate)) return true;
  if (FILE_EXTENSION_REGEX.test(candidate)) return true;
  if (candidate.startsWith("-Users-") || candidate.startsWith("/Users/")) return true;
  if (
    candidate.startsWith("http://") ||
    candidate.startsWith("https://") ||
    candidate.startsWith("file://")
  ) {
    return true;
  }
  if (candidate.includes("/") && !candidate.endsWith("=")) {
    const segments = candidate.split("/").filter(Boolean);
    if (
      segments.length >= 2 &&
      segments.every((s) => /^[@a-zA-Z0-9._-]+$/.test(s) && s.length < 36)
    ) {
      const hasMixedRandomSegment = segments.some(
        (s) =>
          s.length >= 20 &&
          /[A-Z]/.test(s) &&
          /[a-z]/.test(s) &&
          /\d/.test(s) &&
          shannonEntropy(s) >= 4.2,
      );
      if (!hasMixedRandomSegment) return true;
    }
  }
  if (/^[a-z0-9]+(?:[_-][a-z0-9]+){2,}$/i.test(candidate) && !/\d{4,}/.test(candidate)) {
    const parts = candidate.split(/[_-]/);
    if (parts.every((p) => /^[a-zA-Z]+$|^\d{1,3}$/.test(p))) {
      return true;
    }
  }
  if (/^[A-Za-z]+$/.test(candidate)) {
    return true;
  }
  return false;
}

function isHighEntropySecret(candidate: string): boolean {
  if (candidate.length < 24) return false;
  if (looksLikeCodeOrPath(candidate)) return false;

  if (/^[0-9a-fA-F]{48,}$/.test(candidate) && shannonEntropy(candidate) >= 3.5) {
    return true;
  }

  const classes =
    (/[A-Z]/.test(candidate) ? 1 : 0) +
    (/[a-z]/.test(candidate) ? 1 : 0) +
    (/\d/.test(candidate) ? 1 : 0) +
    (/[+/=_-]/.test(candidate) ? 1 : 0);

  if (classes < 3) return false;

  const entropy = shannonEntropy(candidate);
  let digitTransitions = 0;
  for (let i = 1; i < candidate.length; i++) {
    if (/\d/.test(candidate[i - 1]!) !== /\d/.test(candidate[i]!)) {
      digitTransitions++;
    }
  }

  if (entropy >= 4.25 && (digitTransitions >= 3 || candidate.endsWith("="))) {
    return true;
  }
  if (candidate.length >= 32 && entropy >= 4.45) {
    return true;
  }
  return false;
}

// Each key is scanned from a word boundary exactly once. A value scan
// stops at the next quote or newline, even when the quote is unmatched.
function redactQuotedAssignments(text: string): string {
  const heads = /\b([A-Za-z0-9_]+)['"]?\s*[:=]\s*(['"])/g;
  const sensitive = /secret|token|password|passwd|api_?key|private_?key|access_?key|client_secret|encryption_key/i;
  const value = /[^'"\r\n]*/y;
  const parts: string[] = [];
  let copied = 0;
  for (let head; (head = heads.exec(text));) {
    if (!sensitive.test(head[1]!)) continue;
    const start = heads.lastIndex;
    value.lastIndex = start;
    value.exec(text);
    const end = value.lastIndex;
    if (text[end] !== head[2] || end - start < 4 || text.startsWith(REDACTED, start)) continue;
    parts.push(text.slice(copied, start), REDACTED);
    copied = end;
    heads.lastIndex = end + 1;
  }
  if (!parts.length) return text;
  parts.push(text.slice(copied));
  return parts.join("");
}

// The historical inline rule requires one uppercase letter before the
// sensitive substring. Test that suffix on a complete key to avoid rescans.
const legacyInlineKey = /SECRET|TOKEN|PASS|PWD|API_KEY|APIKEY|PRIVATE_KEY|ACCESS_KEY|CLIENT_SECRET|CREDENTIAL|SESSION_KEY|ENCRYPTION_KEY|WEBHOOK_SECRET/;

function redactInlineAssignments(text: string, policy: "legacy" | "extended"): string {
  const keys = /\b([A-Z][A-Z0-9_]*)(\s*=\s*)/g;
  const value = /(['"]?)(?!\[REDACTED\])([^\s'"`,;)]+)\1/y;
  const parts: string[] = [];
  let copied = 0;
  for (let key; (key = keys.exec(text));) {
    const name = key[1]!;
    const sensitive = policy === "legacy" ? legacyInlineKey.test(name.slice(1)) : SENSITIVE_KEY_PATTERN.test(name);
    if (!sensitive) continue;
    value.lastIndex = keys.lastIndex;
    const match = value.exec(text);
    if (!match || SAFE_TRIVIAL_VALUES.test(match[2]!) || /^\$\{[A-Z0-9_]+\}$/.test(match[2]!)) continue;
    parts.push(text.slice(copied, keys.lastIndex), match[1]!, REDACTED, match[1]!);
    copied = keys.lastIndex = value.lastIndex;
  }
  return parts.length ? parts.join("") + text.slice(copied) : text;
}

export function redactWithPolicy(input: string, policy: "cli" | "server"): string {
  if (!input) return input;
  let text = input;

  // Scan delimiters once. An incomplete private key is sensitive through EOF.
  const delimiters = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY-----/g;
  let start = -1;
  let copied = 0;
  const segments: string[] = [];
  for (const match of text.matchAll(delimiters)) {
    if (match[1] === "BEGIN" && start < 0) {
      start = match.index!;
    } else if (match[1] === "END" && start >= 0) {
      segments.push(text.slice(copied, start), REDACTED);
      copied = match.index! + match[0].length;
      start = -1;
    }
  }
  if (start >= 0) segments.push(text.slice(copied, start), REDACTED);
  else if (segments.length) segments.push(text.slice(copied));
  if (segments.length) text = segments.join("");
  text = text.replace(
    /(?<![a-zA-Z0-9+.-])([a-zA-Z0-9+.-]+)(:\/\/)(?:[^:@/\s'"]+:[^@/\s'"]+|:[A-Za-z0-9._~%!$&'()*+,;=-]+)@/g,
    (full, run: string, separator: string, offset: number) => {
      const validStart = (/^[a-z]/i.test(run) && text[offset - 1] !== "_") || /[.+-][a-z]/i.test(run);
      return validStart ? run + separator + REDACTED + "@" : full;
    },
  );
  text = text.replace(
    /([?&](?:api_key|apikey|access_token|refresh_token|auth_token|token|secret|password|client_secret|sig|signature)=)([^&\s'"]+)/gi,
    `$1${REDACTED}`,
  );
  text = text.replace(
    /\b(Bearer|Basic)\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/gi,
    `$1 ${REDACTED}`,
  );
  // Visit each dotted header run once, including JWTs introduced by a dash.
  const headers = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+(?=\.)/g;
  const suffix = /\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/y;
  const jwtParts: string[] = [];
  let jwtEnd = 0;
  for (let run; (run = headers.exec(text));) {
    const start = run[0].search(/\beyJ(?=[A-Za-z0-9_-]{8})/);
    if (start < 0) continue;
    suffix.lastIndex = headers.lastIndex;
    if (!suffix.test(text)) continue;
    jwtParts.push(text.slice(jwtEnd, run.index + start), REDACTED);
    jwtEnd = headers.lastIndex = suffix.lastIndex;
  }
  if (jwtParts.length) text = jwtParts.join("") + text.slice(jwtEnd);

  const knownTokenPatterns: RegExp[] = [
    /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g,
    /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{14,}\b/g,
    /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
    /\bwhsec_[A-Za-z0-9_-]{12,}\b/g,
    /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    /\bya29\.[0-9A-Za-z_-]{20,}\b/g,
    /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
    /\bap(?:o_(?:at|rt)|_rec|[cs])?_[A-Za-z0-9_-]{14,}\b/g,
    /\bvc[pak]_[A-Za-z0-9_-]{16,}\b/g,
  ];
  for (const pattern of knownTokenPatterns) {
    text = text.replace(pattern, REDACTED);
  }

  text = text.replace(
    /((?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY|awsSecretAccessKey)\s*[:=]\s*['"]?)([A-Za-z0-9/+=]{32,})(['"]?)/g,
    `$1${REDACTED}$3`,
  );
  text = redactQuotedAssignments(text);
  text = text.replace(
    /^([^\S\r\n\u2028\u2029]*(?:export\s+)?)([A-Z][A-Z0-9_]+)(\s*=\s*)([^\r\n#]*)(#.*)?$/gm,
    (full, prefix: string, key: string, eq: string, value: string, comment = "") => {
      const trimmed = value.trimEnd();
      const trailing = value.slice(trimmed.length) + comment;
      const first = trimmed[0];
      const quote = (first === "'" || first === '"') && trimmed.endsWith(first) ? first : "";
      const trimmedVal = (quote ? trimmed.slice(1, -1) : trimmed).trim();
      if (!trimmedVal || trimmedVal === REDACTED || trimmedVal.includes(REDACTED)) {
        return full;
      }
      const allowed = SAFE_ENV_KEYS.has(key) || (policy === "cli" && CLI_SAFE_ENV_KEYS.has(key));
      if (allowed && !SENSITIVE_KEY_PATTERN.test(key)) {
        return full;
      }
      if (!SENSITIVE_KEY_PATTERN.test(key) && SAFE_TRIVIAL_VALUES.test(trimmedVal)) {
        return full;
      }
      if (/^\$\{[A-Z0-9_]+\}$/.test(trimmedVal)) {
        return full;
      }
      return `${prefix}${key}${eq}${quote}${REDACTED}${quote}${trailing}`;
    },
  );
  // Preserve the legacy grouping before any broader key can split an
  // entropy candidate or consume the introducer of a nested assignment.
  if (policy === "server") text = redactInlineAssignments(text, "legacy");
  text = text.replace(
    /(?<![A-Za-z0-9+/=_-])([A-Za-z0-9+/=_-]{24,})(?![A-Za-z0-9+/=_-])/g,
    (match) => (isHighEntropySecret(match) ? REDACTED : match),
  );

  return policy === "server" ? redactInlineAssignments(text, "extended") : text;
}

export function redactNested<T>(value: T, policy: "cli" | "server"): T {
  if (typeof value === "string") {
    return redactWithPolicy(value, policy) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactNested(item, policy)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactNested(v, policy);
    }
    return out as T;
  }
  return value;
}
