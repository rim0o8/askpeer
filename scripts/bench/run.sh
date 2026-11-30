#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
pnpm install --frozen-lockfile
pnpm exec playwright-core install chromium
pnpm build
node scripts/bench/inventory.mjs
node scripts/bench/latency.mjs
node scripts/bench/invariants.mjs
