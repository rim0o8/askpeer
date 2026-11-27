import { DEFAULT_CANONICAL_BASE_URL } from "../lib/github.js";

function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function renderInstallSh(
  baseUrl: string,
  githubRepoUrl = "https://github.com/rim0o8/askpeer",
): string {
  const cleanBaseUrl = baseUrl
    .trim()
    .replace(/[\r\n]+/g, "")
    .replace(/\/+$/, "");
  const cleanGithub = githubRepoUrl
    .trim()
    .replace(/[\r\n]+/g, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  const tarballUrl = `${cleanGithub}/archive/refs/heads/main.tar.gz`;
  const repoSlugMatch = cleanGithub.match(/github\.com\/([^/]+\/[^/]+)$/i);
  const repoLabel = repoSlugMatch?.[1] || cleanGithub;

  return `#!/bin/sh
# askpeer installer — ${cleanBaseUrl}/install.sh
# Usage: curl -fsSL ${cleanBaseUrl}/install.sh | sh
set -eu

TMP_DIR=""
cleanup() {
  if [ -n "\$TMP_DIR" ] && [ -d "\$TMP_DIR" ]; then
    rm -rf "\$TMP_DIR"
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

main() {
  DEFAULT_BASE_URL=${shellSingleQuote(cleanBaseUrl)}
  CANONICAL_BASE_URL=${shellSingleQuote(DEFAULT_CANONICAL_BASE_URL)}
  DEFAULT_TARBALL_URL=${shellSingleQuote(tarballUrl)}
  DEFAULT_REPO_LABEL=${shellSingleQuote(repoLabel)}
  BASE_URL="\${ASKPEER_BASE_URL:-\$DEFAULT_BASE_URL}"
  TARBALL_URL="\${ASKPEER_TARBALL_URL:-\$DEFAULT_TARBALL_URL}"

  printf '\\033[1;32maskpeer\\033[0m — %s\\n' "Ask your teammate's coding agent, without interrupting them."

  if ! command -v node >/dev/null 2>&1; then
    printf '%s\\n' "Error: Node.js (>= 18) is required to run askpeer. Install Node.js from https://nodejs.org and retry." >&2
    exit 1
  fi

  NODE_MAJOR="\$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  case "\$NODE_MAJOR" in
    ''|*[!0-9]*) NODE_MAJOR=0 ;;
  esac
  if [ "\$NODE_MAJOR" -lt 18 ]; then
    NODE_VER="\$(node -v 2>/dev/null || echo unknown)"
    printf '%s\\n' "Error: Node.js >= 18 is required (detected Node \$NODE_VER). Please upgrade Node.js and retry." >&2
    exit 1
  fi

  if [ "\$BASE_URL" != "\$CANONICAL_BASE_URL" ]; then
    set -- --base-url "\$BASE_URL" \${1+"\$@"}
  fi

  CAN_USE_NPX=0
  if [ "\${ASKPEER_SKIP_NPX:-0}" != "1" ] && command -v npx >/dev/null 2>&1; then
    if [ "\${ASKPEER_FORCE_NPX:-0}" = "1" ]; then
      CAN_USE_NPX=1
    elif command -v npm >/dev/null 2>&1 && npm view askpeer version </dev/null >/dev/null 2>&1; then
      CAN_USE_NPX=1
    fi
  fi

  if [ "\$CAN_USE_NPX" = "1" ]; then
    printf '%s\\n' "-> Running npx -y askpeer@latest init..."
    if ASKPEER_BASE_URL="\$BASE_URL" npx -y askpeer@latest init \${1+"\$@"}; then
      exit 0
    fi
    printf '%s\\n' "Note: npx askpeer@latest did not complete; falling back to GitHub source archive (\$TARBALL_URL)..." >&2
  else
    printf '%s\\n' "-> Installing askpeer CLI from GitHub (\$DEFAULT_REPO_LABEL)..."
  fi

  if ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
    printf '%s\\n' "Error: curl and tar are required for GitHub archive fallback." >&2
    exit 1
  fi

  USER_HOME="\${ASKPEER_HOME_DIR:-\${HOME:-\$(pwd)}}"
  INSTALL_ROOT="\${ASKPEER_INSTALL_DIR:-\${USER_HOME}/.askpeer/cli}"
  BIN_DIR="\${ASKPEER_BIN_DIR:-\${USER_HOME}/.local/bin}"
  TMP_DIR="\$(mktemp -d 2>/dev/null || mktemp -d -t askpeer)"

  printf '%s\\n' "-> Downloading askpeer CLI from \$TARBALL_URL..."
  curl -fsSL "\$TARBALL_URL" -o "\$TMP_DIR/askpeer.tar.gz"
  tar -xzf "\$TMP_DIR/askpeer.tar.gz" -C "\$TMP_DIR"

  EXTRACTED_CLI=""
  for dir in "\$TMP_DIR"/*/packages/cli; do
    if [ -d "\$dir" ]; then
      EXTRACTED_CLI="\$dir"
      break
    fi
  done

  if [ -z "\$EXTRACTED_CLI" ]; then
    printf '%s\\n' "Error: Could not locate packages/cli in downloaded archive." >&2
    exit 1
  fi

  if [ ! -f "\$EXTRACTED_CLI/dist/cli.js" ]; then
    if ! command -v npm >/dev/null 2>&1; then
      printf '%s\\n' "Error: npm is required to build askpeer CLI from source archive." >&2
      exit 1
    fi
    printf '%s\\n' "-> Building askpeer CLI in \$INSTALL_ROOT..."
    (cd "\$EXTRACTED_CLI" && npm install --include=dev --no-audit --no-fund --silent </dev/null && ./node_modules/.bin/tsup src/index.ts src/cli.ts --format esm --clean --target node22 --silent </dev/null)
    rm -rf "\$EXTRACTED_CLI/node_modules"
  fi

  mkdir -p "\$(dirname "\$INSTALL_ROOT")"
  rm -rf "\$INSTALL_ROOT"
  cp -R "\$EXTRACTED_CLI" "\$INSTALL_ROOT"

  chmod +x "\$INSTALL_ROOT/bin/askpeer.js"

  mkdir -p "\$BIN_DIR" 2>/dev/null || true
  if [ -d "\$BIN_DIR" ]; then
    ln -sf "\$INSTALL_ROOT/bin/askpeer.js" "\$BIN_DIR/askpeer" 2>/dev/null || true
  fi

  ASKPEER_BASE_URL="\$BASE_URL" node "\$INSTALL_ROOT/bin/askpeer.js" init \${1+"\$@"}
}

main \${1+"\$@"}
`;
}
