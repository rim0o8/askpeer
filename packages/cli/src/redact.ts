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
  "NEXT_RUNTIME",
  "VERCEL_ENV",
  "VERCEL_REGION",
  "ASKPEER_BASE_URL",
  "NEXT_PUBLIC_APP_NAME",
  "NEXT_PUBLIC_BASE_URL",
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
  // Multi-segment file path like src/components/Button or @scope/package-name
  if (candidate.includes("/") && !candidate.endsWith("=")) {
    const segments = candidate.split("/").filter(Boolean);
    if (
      segments.length >= 2 &&
      segments.every((s) => /^[@a-zA-Z0-9._-]+$/.test(s) && s.length < 36)
    ) {
      // Base64 strings sometimes contain '/', check if segments look like words/paths vs random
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
  // Snake_case or kebab-case identifiers with multiple readable segments
  if (/^[a-z0-9]+(?:[_-][a-z0-9]+){2,}$/i.test(candidate) && !/\d{4,}/.test(candidate)) {
    const parts = candidate.split(/[_-]/);
    if (parts.every((p) => /^[a-zA-Z]+$|^\d{1,3}$/.test(p))) {
      return true;
    }
  }
  // Pure alphabetic camelCase / PascalCase identifiers without digits
  if (/^[A-Za-z]+$/.test(candidate)) {
    return true;
  }
  return false;
}

function isHighEntropySecret(candidate: string): boolean {
  if (candidate.length < 24) return false;
  if (looksLikeCodeOrPath(candidate)) return false;

  // Hex secrets >= 48 chars (longer than 40-char git SHA, e.g. 256-bit hex secret)
  if (/^[0-9a-fA-F]{48,}$/.test(candidate) && shannonEntropy(candidate) >= 3.5) {
    return true;
  }

  const hasUpper = /[A-Z]/.test(candidate);
  const hasLower = /[a-z]/.test(candidate);
  const hasDigit = /\d/.test(candidate);
  const hasB64Sym = /[+/=_-]/.test(candidate);
  const classes =
    (hasUpper ? 1 : 0) +
    (hasLower ? 1 : 0) +
    (hasDigit ? 1 : 0) +
    (hasB64Sym ? 1 : 0);

  if (classes < 3) return false;

  const entropy = shannonEntropy(candidate);
  // Count transitions involving digits or rapid case switches typical of random tokens
  let digitAndSymTransitions = 0;
  for (let i = 1; i < candidate.length; i++) {
    const prev = candidate[i - 1]!;
    const curr = candidate[i]!;
    const prevDigit = /\d/.test(prev);
    const currDigit = /\d/.test(curr);
    if (prevDigit !== currDigit) digitAndSymTransitions++;
  }

  if (entropy >= 4.25 && (digitAndSymTransitions >= 3 || candidate.endsWith("="))) {
    return true;
  }
  if (candidate.length >= 32 && entropy >= 4.45) {
    return true;
  }
  return false;
}

export function redactText(input: string): string {
  if (!input) return input;
  let text = input;

  // 1. PEM private keys (multiline)
  text = text.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    REDACTED,
  );

  // 2. Credentialed URLs (postgres://user:pass@host, https://user:pass@host, redis://:pass@host)
  text = text.replace(
    /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)(?:[^:@/\s'"]+:[^@/\s'"]+|:[A-Za-z0-9._~%!$&'()*+,;=-]+)@/g,
    `$1${REDACTED}@`,
  );

  // 3. URL query secret parameters (?token=..., &api_key=..., &password=...)
  text = text.replace(
    /([?&](?:api_key|apikey|access_token|refresh_token|auth_token|token|secret|password|client_secret|sig|signature)=)([^&\s'"]+)/gi,
    `$1${REDACTED}`,
  );

  // 4. Bearer / Basic tokens
  text = text.replace(
    /\b(Bearer|Basic)\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{8,}/gi,
    `$1 ${REDACTED}`,
  );

  // 5. JWTs (eyJ...header.eyJ...payload.signature)
  text = text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    REDACTED,
  );

  // 6. Well-known provider API keys & tokens
  const knownTokenPatterns: RegExp[] = [
    // Anthropic
    /\bsk-ant-[A-Za-z0-9_-]{10,}\b/g,
    // OpenAI
    /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{14,}\b/g,
    // Stripe
    /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g,
    /\bwhsec_[A-Za-z0-9_-]{12,}\b/g,
    // GitHub
    /\bgh[pousr]_[A-Za-z0-9_]{16,}\b/g,
    /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    // Google API / OAuth
    /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    /\bya29\.[0-9A-Za-z_-]{20,}\b/g,
    // Slack
    /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
    // AWS Access Key IDs
    /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g,
    // askpeer & Vercel tokens
    /\bap(?:o_(?:at|rt)|_rec|[cs])?_[A-Za-z0-9_-]{14,}\b/g,
    /\bvc[pak]_[A-Za-z0-9_-]{16,}\b/g,
  ];
  for (const pattern of knownTokenPatterns) {
    text = text.replace(pattern, REDACTED);
  }

  // 7. AWS secret access key assignments (40-char base64)
  text = text.replace(
    /((?:aws_secret_access_key|AWS_SECRET_ACCESS_KEY|awsSecretAccessKey)\s*[:=]\s*['"]?)([A-Za-z0-9/+=]{32,})(['"]?)/g,
    `$1${REDACTED}$3`,
  );

  // 8. JSON / YAML / JS sensitive key-value assignments ("apiKey": "...", password: '...')
  text = text.replace(
    /(['"]?[A-Za-z0-9_]*?(?:secret|token|password|passwd|api_?key|private_?key|access_?key|client_secret|encryption_key)[A-Za-z0-9_]*?['"]?\s*[:=]\s*)(['"])(?!\[REDACTED\])([^'"\r\n]{4,})\2/gi,
    `$1$2${REDACTED}$2`,
  );

  // 9. .env style `KEY=value` and `export KEY=value` lines
  text = text.replace(
    /^(\s*(?:export\s+)?)([A-Z][A-Z0-9_]{1,})(\s*=\s*)(['"]?)([^\r\n#]+?)\4(\s*(?:#.*)?)$/gm,
    (full, prefix: string, key: string, eq: string, quote: string, rawVal: string, trailing: string) => {
      const trimmedVal = rawVal.trim();
      if (!trimmedVal || trimmedVal === REDACTED || trimmedVal.includes(REDACTED)) {
        return full;
      }
      if (SAFE_ENV_KEYS.has(key) && !SENSITIVE_KEY_PATTERN.test(key)) {
        return full;
      }
      if (!SENSITIVE_KEY_PATTERN.test(key) && SAFE_TRIVIAL_VALUES.test(trimmedVal)) {
        return full;
      }
      // Preserve variable interpolation syntax like ${OTHER_VAR} if empty literal
      if (/^\$\{[A-Z0-9_]+\}$/.test(trimmedVal)) {
        return full;
      }
      return `${prefix}${key}${eq}${quote}${REDACTED}${quote}${trailing}`;
    },
  );

  // 10. High-entropy standalone token detector
  text = text.replace(
    /(?<![A-Za-z0-9+/=_-])([A-Za-z0-9+/=_-]{24,})(?![A-Za-z0-9+/=_-])/g,
    (match) => {
      if (isHighEntropySecret(match)) {
        return REDACTED;
      }
      return match;
    },
  );

  return text;
}

export function redactDeep<T>(value: T): T {
  if (typeof value === "string") {
    return redactText(value) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = redactDeep(v);
    }
    return out as T;
  }
  return value;
}
