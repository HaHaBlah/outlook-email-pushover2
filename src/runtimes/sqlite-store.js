import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createSqlStore } from "../core/stores/sql.js";

export async function createNodeSqliteStore(dbPath, options = {}) {
  const target = String(dbPath || ":memory:");
  if (target !== ":memory:") {
    mkdirSync(dirname(target), { recursive: true });
  }
  const sqlite = await import("node:sqlite");
  const db = new sqlite.DatabaseSync(target);
  const store = createSqlStore(db, { ...options, dialect: "sqlite" });
  return {
    ...store,
    db,
    close() {
      if (typeof db.close === "function") db.close();
    }
  };
}
