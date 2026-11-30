# Room storage round trips and interrupted writes

The measurements below use the real MCP handler, D1 adapter, migration and SQLite-backed Durable Object in a local synthetic room. Each executed D1 statement or batch crosses one simulated D1 boundary. Each DO fetch crosses one simulated DO boundary. Internal SQLite statements within a DO are local to that object. Counts include request authentication, session/presence updates and the final pending-inbox count.

Run with Node 24 after installing locked dependencies. The optional profile also exercises transport loss immediately before and immediately after a DO checkpoint write.

```sh
ASKPEER_PROFILE_STORAGE=1 pnpm --filter @askpeer/server exec vitest run \
  --disableConsoleIntercept --silent=false test/v02-oauth-and-rooms.test.ts -t 'upgrades v0.1'
```

| Tool operation | D1 calls before → after | DO calls before → after |
|---|---:|---:|
| Room create | 13 → 13 | 1 → 1 |
| Room join | 15 → 15 | 1 → 1 |
| Room share | 15 → 12 | 2 → 2 |
| Room peers | 11 → 11 | 2 → 2 |
| Grounded ask, two members | 12 → 12 | 1 → 1 |
| Ask queued for human | 14 → 14 | 2 → 2 |
| Inbox reply | 14 → 14 | 2 → 2 |

The room checkpoint write group drops from four D1 requests to one. The full share drops from 17 binding calls to 14. Under an illustrative 10 ms per sequential call with equal D1 and DO RTT, the modeled transport component goes from 170 to 140 ms (1.21×). With a 10 ms timer injected at each binding boundary, five paired local measurements after one warmup per mode gave 203 ms (203–208) sequential and 167 ms (167–172) batched, a 1.22× median improvement. Pair order alternates. Real transport latency, model inference, and the replica topology are unmeasured. Stateless lightweight pages require a different performance model.

The refresh-token result below was recorded before atomic replacement. Current D1 rotation updates the hash pair in one guarded statement. A forced write failure now leaves the original pair valid, and concurrent retries yield one successor. Migration 0003 must precede the server rollout. Its SQLite trigger retains the predecessor and family ID in the same transaction as replacement. Presenting a rotated refresh token revokes its live family. Existing active tokens acquire a family ID on their first rotation. Historical rows already revoked before migration lack lineage and cannot identify a successor.

## Fault model

A SQLite trigger interrupts the final room-update statement. Before batching, both the checkpoint and its search row survived a failed share. A D1 batch rolls back both rows and earlier membership updates when any statement fails. The fallback for existing adapters implementing only prepare retains sequential writes. Cloudflare documents the batch transaction and rollback contract in its [D1 bindings reference](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch).

The D1 transaction ends before the DO fetch. Each row below reports counts for one distinct checkpoint title, with the application receiving a transport exception and the client retrying once.

| Interruption | D1 / DO after interrupted request | D1 / DO after retry |
|---|---:|---:|
| Before DO receives the write | 1 / 0 | 2 / 1 |
| After DO commits, before its response arrives | 1 / 1 | 2 / 2 |

An idempotency key stable across client retries and durable projection replay are prerequisites for guaranteeing exactly one logical share across those boundaries. Retrying with the current fresh server-generated checkpoint ID cannot provide that guarantee. The profile also interrupts an OAuth refresh successor insert on SQLite. The old row is revoked, there are zero successor rows, and retry returns no token. Atomic rotation and room-owner creation need separate recovery changes. A 100× end-to-end claim would require representative remote latency and a way to eliminate nearly the entire existing request path.

### Keyed room shares

The interruption table records behavior before replay protection. Current room shares derive an operation ID from the room, authenticated user, caller’s latest checkpoint ID and canonical scrubbed fields. A consecutive identical payload reuses that latest checkpoint, even after an MCP reconnect. Returning to an older payload after an intervening change creates a new checkpoint. To create two distinct checkpoints with identical content, provide different explicit operation keys of up to 128 characters. Reusing an explicit key with different content returns an error. Lost-request and lost-response tests both end with one primary row, one search row and one projection.
