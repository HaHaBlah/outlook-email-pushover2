const VALID_TABLE_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function toPostgresParams(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function resolveExpiryMs(options, nowMs) {
  const ttl = Number(options?.expirationTtl);
  if (Number.isFinite(ttl) && ttl > 0) {
    return nowMs + Math.ceil(ttl) * 1000;
  }
  return null;
}

function createDriver(db, dialect) {
  const formatSql = (sql) => (dialect === "postgres" ? toPostgresParams(sql) : sql);

  const runStatement = async (sql, params = []) => {
    const formatted = formatSql(sql);
    if (typeof db.prepare === "function") {
      const stmt = db.prepare(formatted);
      if (typeof stmt.bind === "function") {
        const bound = stmt.bind(...params);
        if (typeof bound.run === "function") return await bound.run();
      }
      if (typeof stmt.run === "function") return await stmt.run(...params);
    }
    if (typeof db.execute === "function") {
      return await db.execute(formatted, params);
    }
    if (typeof db.query === "function") {
      return await db.query(formatted, params);
    }
    throw new Error("createSqlStore: unsupported SQL database driver");
  };

  const getRow = async (sql, params = []) => {
    const formatted = formatSql(sql);
    if (typeof db.prepare === "function") {
      const stmt = db.prepare(formatted);
      if (typeof stmt.bind === "function") {
        const bound = stmt.bind(...params);
        if (typeof bound.first === "function") return (await bound.first()) || null;
        if (typeof bound.all === "function") {
          const out = await bound.all();
          const rows = Array.isArray(out) ? out : out?.results;
          return rows?.[0] || null;
        }
      }
      if (typeof stmt.get === "function") return (await stmt.get(...params)) || null;
      if (typeof stmt.all === "function") {
        const rows = await stmt.all(...params);
        return rows?.[0] || null;
      }
    }
    if (typeof db.query === "function") {
      const out = await db.query(formatted, params);
      const rows = Array.isArray(out) ? out : (out?.rows || out?.results);
      return rows?.[0] || null;
    }
    throw new Error("createSqlStore: unsupported SQL database driver");
  };

  return { runStatement, getRow };
}

export function createSqlStore(db, options = {}) {
  if (!db || typeof db !== "object") {
    throw new Error("createSqlStore: db handle is required");
  }
  const tableName = String(options.tableName || "triage_kv");
  if (!VALID_TABLE_NAME.test(tableName)) {
    throw new Error(`createSqlStore: invalid tableName "${tableName}"`);
  }
  const dialect = options.dialect === "postgres" ? "postgres" : "sqlite";
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const { runStatement, getRow } = createDriver(db, dialect);
  let schemaReady = false;
  let schemaPromise = null;

  const ensureSchema = async () => {
    if (schemaReady) return;
    if (!schemaPromise) {
      const ddl = `CREATE TABLE IF NOT EXISTS ${tableName} (key TEXT PRIMARY KEY, value TEXT NOT NULL, expires_at BIGINT)`;
      schemaPromise = runStatement(ddl, []).then(() => {
        schemaReady = true;
      }).catch((err) => {
        schemaPromise = null;
        throw err;
      });
    }
    await schemaPromise;
  };

  const readValidText = async (key) => {
    await ensureSchema();
    const row = await getRow(`SELECT value, expires_at FROM ${tableName} WHERE key = ?`, [String(key)]);
    if (!row || row.value === undefined || row.value === null) return null;
    const expiresAt = row.expires_at === null || row.expires_at === undefined ? null : Number(row.expires_at);
    if (expiresAt !== null && Number.isFinite(expiresAt) && now() >= expiresAt) {
      await runStatement(`DELETE FROM ${tableName} WHERE key = ?`, [String(key)]);
      return null;
    }
    return String(row.value);
  };

  const writeText = async (key, value, putOptions) => {
    await ensureSchema();
    const expiresAt = resolveExpiryMs(putOptions, now());
    const upsertSql = `INSERT INTO ${tableName} (key, value, expires_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`;
    await runStatement(upsertSql, [String(key), String(value), expiresAt]);
  };

  return {
    async getJson(key) {
      const raw = await readValidText(key);
      return raw === null ? null : JSON.parse(raw);
    },
    async putJson(key, value, putOptions) {
      await writeText(key, JSON.stringify(value), putOptions);
    },
    async getText(key) {
      return readValidText(key);
    },
    async putText(key, value, putOptions) {
      await writeText(key, String(value), putOptions);
    },
    async delete(key) {
      await ensureSchema();
      await runStatement(`DELETE FROM ${tableName} WHERE key = ?`, [String(key)]);
    }
  };
}
