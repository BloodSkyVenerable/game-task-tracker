import { MIGRATIONS } from "./schema";

export const EXPECTED_TABLES = 12;

export interface DatabaseStatus {
  bound: boolean;
  migrated: boolean;
  tablesCount: number;
  expectedTables: number;
  appliedMigrations?: string[];
  tables?: string[];
  error?: string;
}

let schemaReadyPromise: Promise<void> | null = null;

async function applyPendingMigrations(db: D1Database): Promise<void> {
  await db
    .prepare(
      `CREATE TABLE IF NOT EXISTS d1_migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE,
        applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
      )`,
    )
    .run();

  const appliedResult = await db
    .prepare("SELECT name FROM d1_migrations ORDER BY id")
    .all<{ name: string }>();

  const appliedNames = new Set(
    (appliedResult.results ?? []).map((row) => row.name),
  );

  for (const migration of MIGRATIONS) {
    if (appliedNames.has(migration.name)) {
      continue;
    }

    await db.batch([
      ...migration.statements.map((sql) => db.prepare(sql)),
      db
        .prepare("INSERT OR IGNORE INTO d1_migrations (name) VALUES (?)")
        .bind(migration.name),
    ]);
  }
}

export async function ensureDatabaseSchema(db: D1Database): Promise<void> {
  if (!schemaReadyPromise) {
    schemaReadyPromise = applyPendingMigrations(db).catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

async function listUserTables(db: D1Database): Promise<string[]> {
  const result = await db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
    )
    .all<{ name: string }>();

  return (result.results ?? []).map((row) => row.name);
}

export async function checkDatabaseStatus(
  db?: D1Database,
): Promise<DatabaseStatus> {
  if (!db) {
    return {
      bound: false,
      migrated: false,
      tablesCount: 0,
      expectedTables: EXPECTED_TABLES,
    };
  }

  try {
    await ensureDatabaseSchema(db);

    let tables = await listUserTables(db);
    if (tables.length < EXPECTED_TABLES) {
      schemaReadyPromise = null;
      await ensureDatabaseSchema(db);
      tables = await listUserTables(db);
    }

    const migrationsResult = await db
      .prepare("SELECT name FROM d1_migrations ORDER BY id")
      .all<{ name: string }>();
    const appliedMigrations = (migrationsResult.results ?? []).map(
      (row) => row.name,
    );

    return {
      bound: true,
      migrated: tables.length >= EXPECTED_TABLES,
      tablesCount: tables.length,
      expectedTables: EXPECTED_TABLES,
      appliedMigrations,
      tables,
    };
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Database query failed";
    return {
      bound: true,
      migrated: false,
      tablesCount: 0,
      expectedTables: EXPECTED_TABLES,
      error: message,
    };
  }
}
