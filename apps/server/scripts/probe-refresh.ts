import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { expectedTrigger } from "../src/lib/refresh-schema.js";

// Probe the attested remote program against disposable local rows.
export function probeRefresh(program: unknown) {
  if (program !== expectedTrigger) throw new Error("Unexpected D1 refresh trigger program.");
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
    db.exec("PRAGMA foreign_keys=OFF; DROP TRIGGER oauth_refresh_predecessor");
    db.exec(program);
    db.exec(`INSERT INTO oauth_tokens
      (access_token_hash, refresh_token_hash, client_id, user_id, scope, access_expires_at, created_at)
      VALUES ('old','refresh','client','user','test','future','now');
      UPDATE oauth_tokens SET access_token_hash='new', refresh_token_hash='next', family_id='old'
      WHERE access_token_hash='old';`);
    const count = db.prepare(`SELECT COUNT(*) AS n FROM oauth_tokens WHERE family_id='old'
      AND ((access_token_hash='old' AND refresh_token_hash='refresh' AND revoked=1)
        OR (access_token_hash='new' AND refresh_token_hash='next' AND revoked=0))`).get();
    if (count?.n !== 2) throw new Error("D1 refresh trigger failed the predecessor rotation probe.");
  } finally { db.close(); }
}
