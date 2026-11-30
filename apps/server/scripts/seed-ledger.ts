import { readFileSync } from "node:fs";
import { expectedTrigger } from "../src/lib/refresh-schema.js";

const legacy = "0002_v0_2_oauth_and_rooms.sql";
const family = "0003_refresh_family.sql";
const quote = (text: string) => "'" + text.replaceAll("'", "''") + "'";

function definition(name: string, candidates: string[]): string {
  return `EXISTS (SELECT 1 FROM sqlite_master WHERE name=${quote(name)} AND sql IN (${candidates.map(quote).join(",")}))`;
}

export const familyIndexCheck = definition("idx_oauth_tokens_family_live", [
  "CREATE INDEX idx_oauth_tokens_family_live ON oauth_tokens(family_id) WHERE revoked = 0",
]);

// SQLite removes IF NOT EXISTS when saving CREATE statements in sqlite_master.
function stored(sql: string): string {
  return sql.trim().replace(" IF NOT EXISTS", "").replace(/;$/, "");
}

// Base adoption on every schema change made by a migration. A partial schema
// gets no receipt. Wrangler then applies the outstanding migration or stops.
export function ledgerSeedSql(): string {
  const sql = readFileSync(new URL("../db/migrations/" + legacy, import.meta.url), "utf8");
  const snapshot = readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8");
  const legacyChecks = sql.split(";").map(s => s.trim()).filter(Boolean).map(statement => {
    const column = /^ALTER TABLE (\w+) ADD COLUMN (\w+) TEXT( NOT NULL DEFAULT 'github')?$/.exec(statement);
    if (column) {
      const [, table, name, required] = column;
      return `EXISTS (SELECT 1 FROM pragma_table_info(${quote(table!)})
        WHERE name=${quote(name!)} AND type='TEXT' AND "notnull"=${required ? 1 : 0}
        AND dflt_value IS ${required ? quote("'github'") : "NULL"})`;
    }
    const create = /^CREATE (?:VIRTUAL )?(?:TABLE|INDEX) IF NOT EXISTS (\w+)\b/.exec(statement);
    if (!create) throw new Error("Unsupported legacy migration statement: " + statement);
    const candidates = [stored(statement)];
    if (create[1] === "oauth_tokens") {
      // Snapshot installs include family_id inline. ALTER installs append it.
      candidates.push(stored(snapshot.match(/CREATE TABLE IF NOT EXISTS oauth_tokens \([\s\S]*?\);/)![0]));
      candidates.push(stored(statement).replace(/\)$/, ", family_id TEXT)"));
    }
    return definition(create[1]!, candidates);
  });
  const familyChecks = [
    "EXISTS (SELECT 1 FROM pragma_table_info('oauth_tokens') WHERE name='family_id' AND type='TEXT' AND \"notnull\"=0 AND dflt_value IS NULL)",
    definition("oauth_refresh_predecessor", [expectedTrigger]),
    familyIndexCheck,
  ];
  return `CREATE TABLE IF NOT EXISTS d1_migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
  );
  INSERT OR IGNORE INTO d1_migrations(name) SELECT '${legacy}' WHERE ${legacyChecks.join("\n AND ")};
  INSERT OR IGNORE INTO d1_migrations(name) SELECT '${family}' WHERE
    EXISTS (SELECT 1 FROM d1_migrations WHERE name='${legacy}') AND ${familyChecks.join("\n AND ")};`;
}
