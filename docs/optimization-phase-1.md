# Askpeer optimization baseline and audit

Product revision `cd4bbd6f7b34e2bd00d5a1c790f00f5a4bb65fdd`. The three user-facing screens already deliver HTML in the first response. Two packages contain 13,787 runtime lines. The clearest follow-ups are a Node media correctness fix and a measurement of storage round trips on the room path.

## Reproduce

From a clean checkout, run `./scripts/bench/run.sh` on a POSIX machine with Node 24, pnpm 10.34.9, git, curl, tar, and the OS libraries required by Chromium. The script installs locked packages and the pinned browser, builds both production targets, then runs the suites, benchmark and finite checks. The sample below used macOS 26.5.1 arm64 and Node 24.14.0.

The server binds a system-assigned loopback port with a fresh in-memory store. An explicit test transport supplies two synthetic GitHub identities and rejects every other server fetch. The MCP fixture joins two users, shares a checkpoint and verifies a grounded local-provider answer. The browser blocks external requests, including Google Fonts. OAuth uses a registered client and S256 challenge. Join displays an active room. Results exclude production-network, D1, Durable Object transport, external model, and cold-start latency.

Each API row includes one warmup followed by five sequential requests with complete JSON decoding. Each screen has five fresh browser contexts on the same running Chromium process, with real navigation and cache disabled by request interception. TTFB is navigation start to response start, FCP is first contentful paint, and LCP is the last observed candidate through load plus 500 ms. Ranges show sampled minima and maxima. The landing video and poster are served by the normal Node media handler.

| Package | Runtime LOC | Test LOC | Direct runtime / dev dependencies | Emitted JS bytes / gzip |
|---|---:|---:|---:|---:|
| askpeer-monorepo | 0 | 0 | 0 / 4 | 0 / 0 |
| askpeer | 2276 | 506 | 0 / 4 | 60154 / 16006 |
| @askpeer/server | 11511 | 2292 | 3 / 6 | 1036752 / 230181 |

Standalone worker 702982 bytes (158842 gzip).
- askpeer-lp-demo-poster.webp 69412 bytes
- askpeer-lp-demo.mp4 8703260 bytes

| Package | Unit | Integration | Subprocess/build | Wall seconds |
|---|---:|---:|---:|---:|
| packages/cli | 8 | 1 | 1 | 1.98 |
| apps/server | 2 | 8 | 3 | 3.43 |

Sequential suite wall time 5.41 s.

| Local API | Median ms (min–max) |
|---|---:|
| GET /healthz | 0.79 (0.66–1.00) |
| GET discovery | 0.44 (0.41–0.56) |
| POST /oauth/register | 0.75 (0.73–1.05) |
| MCP tools/list | 0.78 (0.72–0.99) |
| MCP peers | 0.92 (0.83–1.11) |
| MCP grounded ask | 0.82 (0.72–0.95) |

Chromium 145.0.7632.6, 1280 × 800

| Screen | Document TTFB ms | FCP ms | LCP through load + 500 ms |
|---|---:|---:|---:|
| Landing | 3.10 (3.00–5.40) | 68.00 (64.00–72.00) | 84.00 (72.00–92.00) |
| OAuth consent | 3.80 (2.60–6.10) | 40.00 (40.00–40.00) | 40.00 (40.00–40.00) |
| Join active room | 2.40 (2.20–2.90) | 36.00 (32.00–36.00) | 36.00 (32.00–36.00) |

The footprint counts physical lines, including blanks and comments, from git-tracked src, bin and db TS/JS/SQL. Test LOC counts tracked test TS at the baseline revision. Lockfiles, generated output, vendored dependencies, binary media, benchmarks, configuration and prose are outside the runtime denominator. Dependency counts are per manifest and include the new root browser dev dependency (the original root had three). JS size sums emitted files once per package, gzip compresses each file separately, and the server total includes both worker and Node/library builds. Vitest counts executed top-level cases by their outermost boundary. An integration case can exercise many assertions. Suite wall time includes process startup, excluding build and browser installation.

## Performance priorities

1. **Measure remote round trips on the actual room path.** In `lib/mcp.ts`, tools can await presence heartbeat, membership reads, checkpoint reads, room DO state, then a pending-inbox count during response finalization. The grounded-answer path can also wait on the model. Add counting/timing hooks to local D1/DO doubles and vary members, checkpoints, misses and injected RTT. Coalesce redundant reads within one request first. A separate consistency design is needed before extending cache lifetime. The in-memory fixture quantifies local overhead only.
2. **Measure landing media on constrained links.** The MP4 is 8,703,260 bytes, the poster 69,412 bytes, and the landing page requests metadata. The full file costs about 7 seconds at 10 Mbit/s before protocol overhead if requested in full. Transfer size and startup bytes are different quantities. Measure range bytes, LCP and first playback on a capped link before changing preload or encoding.
3. **Node media reads are synchronous.** Full GET reads the whole file into a buffer. Partial GET opens, reads and closes synchronously on the event loop. Compare streamed delivery under local concurrent playback with byte-for-byte parity, range and HEAD checks. Worker static delivery uses a separate deployment path.
4. **Keep latency estimates tied to the measured operation.** A 100× improvement on these warm APIs requires 4.4–9.2 microseconds including loopback HTTP, parsing and the application. A 100× FCP improvement would require a 0.36–0.68 ms browser paint before even the observed document TTFB. Neither target is supported by this baseline. Scope a first screen experiment to the difference between landing and the simpler pages (tens of milliseconds). Measure authenticated remote-bound work separately before estimating end-user gains. Achieved speedup in Phase 1 is zero.

## Deletion audit

| Rank | Candidate | Evidence and estimate |
|---|---|---|
| 1 | Redaction duplication | CLI and server implementations have 203 aligned identical physical lines, including blanks, out of 267 and 229 respectively. This is an upper bound for factoring their common text, about 1.5% of runtime LOC. The allowlists and entry points differ. Preserve adversarial parity fixtures and the standalone CLI tarball build before considering a shared module. |
| 2 | Unused internal storage | Running tsc with --noUnusedLocals and --noUnusedParameters on both packages reports exactly one unused parameter property, PeerRoomDO._env. A tracked-source search finds only its declaration. The constructor is a runtime entry point, so retaining its second argument and removing the parameter-property modifier saves no physical lines. |
| 3 | CLI build:bin script | Tracked source, docs and scripts contain zero callers. The installer invokes the compiler directly. It is a published package script, so downstream use is unknown. Possible saving is one manifest line outside the runtime denominator. |
| 4 | Large maintained implementations | storage.ts has 2,753 lines for both adapters. mcp.ts has 1,843 for room and repo tools. app.ts has 1,724 for the HTTP protocols. The runtime entry points, tests and public package contracts use these. Retiring a backend, CLI mode or protocol requires a product decision. |

All 17 server and nine CLI source modules are reachable by following relative imports and re-exports from the package's declared entry points. The audit also checked the bin launcher, Worker bindings and entry points, static paths, installer shell, package scripts, test bundle imports, and dynamic import/require text. Both packages expose broad re-exports. Internal reference counts cannot establish downstream non-use. No whole product file met the zero-reference deletion criterion. Halving requires 6,894 lines. Verified behavior-preserving dead-file savings are zero.

## History and mutation evidence

Reviewed the four commits on main through the baseline and the pre-squash development refs, including askpeer-v0-1, the v0.2 branch, and the landing demo branch. Grouped equivalent squash and branch changes once. These are the identifiable corrective changes in the available history.

| Revision | Observable invariant | Evidence |
|---|---|---|
| 032a8a0, incorporated in b5dd7f8 | Provider fetch accepts a valid global/unbound receiver for default and injected transports and honors explicit/default models. | 18 generated configurations. Restoring the unwrapped member call fails on the first default transport. The existing integration suite exercises GitHub fetch and worker bundling. |
| 0eb4bf4 | Shell startup supports an empty argument list, dash-prefixed progress messages and intact argument boundaries. Failed npm lookup stays quiet and selects fallback. Standalone source builds without the monorepo tsconfig. | 16 installer cases plus four source/prebuilt archive cases. Old installer emits “printf: ->: invalid option” on macOS. Bypassing the registry precheck runs npx when the registry double reports absence. Restoring --dts emits TS5083 for the first standalone source archive. Existing fixture verifies the full archive build using the actual CLI sources. |
| 68d9b6e, incorporated in cd4bbd6 | Mobile sound label fits on one line and its button fits the header. | Browser property checks every integer viewport width 320–640 at default zoom. With the parent revision's CSS the label has two text rectangles at 320 px. |
| 6186cd1 | A test fixture can exercise redaction without storing a contiguous provider-like token in tracked source. | Test-data representation change. Existing behavior tests check generated fixture values. A repository scanner would guard the source convention separately. |

The runtime tests and the opt-in browser property live in [PR 3](https://github.com/rim0o8/askpeer/pull/3) and [PR 4](https://github.com/rim0o8/askpeer/pull/4).

## Invariants, proof boundaries and counterexamples

| Invariant | Status and evidence |
|---|---|
| Every six-digit code normalizes identically in compact and canonical form | Exhaustively checked both forms for all 1,000,000 inputs using the built implementation. |
| Encoding then decoding valid bytes preserves the original | Exhausted all 256 byte values including uppercase hex decoding. Each encoded byte has exactly two digits and the decoder consumes independent pairs. Concatenation extends the result to finite arrays within runtime allocation limits. |
| Random pairing-code residues have equal probability | Arithmetic counterexample in mintPairingCode. The accepted domain has 4,294,000,000 values, and division by 900,000 leaves 100,000. Some residues have 4,772 preimages and others 4,771. Derive the rejection threshold from the domain size and add a deterministic boundary test. |
| A suffix media range returns the last requested bytes | Local production Node counterexample on the 69,412-byte poster. A 16-byte suffix returned 17 bytes with Content-Range bytes 0-16/69412. Expected bytes 69396-69411/69412. The Worker static-assets path was outside this experiment. |
| At most one successful consume per inserted OAuth code | In-memory consume tests and sets used without an await. D1 does this in one guarded UPDATE RETURNING. Given one insertion per key and atomic SQLite statements, only the first eligible update can return a row. Clock and expiry assumptions remain separate. |
| A successful refresh durably installs its successor | D1 revokes then awaits a separate insert. A failed insert between operations leaves an already-revoked old row and no successor. This is a control-flow counterexample under a modeled write failure. The suite exercises sequential rotation. A transactional failure-injection test is still needed. |
| MCP session lookup is scoped to its owner | Both adapters test session ID and user ID in the lookup itself. This establishes the lookup invariant assuming correct caller identity. End-to-end authentication and all callers have a larger proof surface. |
| Every active room code is unique | D1 enforces UNIQUE(code). Memory checks at most 20 collisions, generates a final candidate and stores it without a final uniqueness check. A collision on that last draw disproves the unconditional memory guarantee. |
| D1 state and room projections agree after writes | Share persists a checkpoint then awaits the DO update. A failing second write leaves the two views out of sync. Normal-path tests cover both views. A synthetic failure-and-retry model is a next step. |
| Grounded single-peer output contains a citation | ensureCitationsWhenGrounded adds one when needs_human is false and the list is empty. This proves presence at that function's return. It cannot establish semantic support for a generated answer. |
| Redaction, session import, migration and harness settings preserve their contracts | Existing suites cover examples of redacted payloads, repo-filtered transcripts, v0.1 migrations and idempotent config writes. Exhaustiveness over arbitrary secrets, filesystem failures, SQL histories, and TOML inputs remains open. |

Next PRs, in order: fix Node suffix range semantics with generated checks against buffer slices, derive an unbiased code-sampling threshold and handle collision exhaustion, then instrument remote-operation counts on the room path. Separate work should model storage partial failures and apply parity tests before extracting shared redaction logic. This phase leaves production behavior unchanged.
