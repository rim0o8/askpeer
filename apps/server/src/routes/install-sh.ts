import { DEFAULT_CANONICAL_BASE_URL } from "../lib/github.js";

export function renderInstallSh(
  baseUrl: string,
  githubRepoUrl = "https://github.com/rim0o8/askpeer",
): string {
  const cleanGithub = githubRepoUrl.replace(/\.git$/i, "").replace(/\/+$/, "");
  const tarballUrl = `${cleanGithub}/archive/refs/heads/main.tar.gz`;

  return `#!/bin/sh
# askpeer installer — ${baseUrl}/install.sh
# Usage: curl -fsSL ${baseUrl}/install.sh | sh
set -eu

DEFAULT_BASE_URL="${baseUrl}"
BASE_URL="\${ASKPEER_BASE_URL:-\$DEFAULT_BASE_URL}"
TARBALL_URL="${tarballUrl}"

printf "\\033[1;32maskpeer\\033[0m — Ask your teammate's coding agent, without interrupting them.\\n"

if ! command -v node >/dev/null 2>&1; then
  printf "Error: Node.js (>= 18) is required to run askpeer. Install Node.js from https://nodejs.org and retry.\\n" >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "\$NODE_MAJOR" -lt 18 ]; then
  printf "Error: Node.js >= 18 is required (detected Node %s). Please upgrade Node.js and retry.\\n" "\$(node -v)" >&2
  exit 1
fi

BASE_ARGS=""
if [ "\$BASE_URL" != "${DEFAULT_CANONICAL_BASE_URL}" ]; then
  BASE_ARGS="--base-url \$BASE_URL"
fi

if command -v npx >/dev/null 2>&1; then
  printf "-> Running npx -y askpeer@latest init...\\n"
  # shellcheck disable=SC2086
  if ASKPEER_BASE_URL="\$BASE_URL" npx -y askpeer@latest init \$BASE_ARGS "\$@"; then
    exit 0
  fi
  printf "Note: npx askpeer@latest did not complete; falling back to GitHub source archive (%s)...\\n" "\$TARBALL_URL" >&2
fi

if ! command -v curl >/dev/null 2>&1 || ! command -v tar >/dev/null 2>&1; then
  printf "Error: curl and tar are required for GitHub archive fallback.\\n" >&2
  exit 1
fi

INSTALL_ROOT="\${HOME}/.askpeer/cli"
TMP_DIR="\$(mktemp -d)"
cleanup() {
  rm -rf "\$TMP_DIR"
}
trap cleanup EXIT INT TERM

printf "-> Downloading askpeer CLI from %s...\\n" "\$TARBALL_URL"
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
  printf "Error: Could not locate packages/cli in downloaded archive.\\n" >&2
  exit 1
fi

mkdir -p "\$(dirname "\$INSTALL_ROOT")"
rm -rf "\$INSTALL_ROOT"
cp -R "\$EXTRACTED_CLI" "\$INSTALL_ROOT"

if [ ! -f "\$INSTALL_ROOT/dist/cli.js" ]; then
  printf "-> Building askpeer CLI in %s...\\n" "\$INSTALL_ROOT"
  (cd "\$INSTALL_ROOT" && npm install --no-audit --no-fund && npm run build)
fi

chmod +x "\$INSTALL_ROOT/bin/askpeer.js"

mkdir -p "\${HOME}/.local/bin" 2>/dev/null || true
if [ -d "\${HOME}/.local/bin" ]; then
  ln -sf "\$INSTALL_ROOT/bin/askpeer.js" "\${HOME}/.local/bin/askpeer" 2>/dev/null || true
fi

# shellcheck disable=SC2086
exec env ASKPEER_BASE_URL="\$BASE_URL" node "\$INSTALL_ROOT/bin/askpeer.js" init \$BASE_ARGS "\$@"
`;
}
