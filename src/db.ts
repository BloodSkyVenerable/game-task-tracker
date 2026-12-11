export const EXPECTED_TABLES = 12;

export interface DatabaseStatus {
  bound: boolean;
  migrated: boolean;
  tablesCount: number;
  expectedTables: number;
  tables?: string[];
  error?: string;
}

export async function checkDatabaseStatus(db?: D1Database): Promise<DatabaseStatus> {
  if (!db) {
    return {
      bound: false,
      migrated: false,
      tablesCount: 0,
      expectedTables: EXPECTED_TABLES,
    };
  }

  try {
    const result = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name != 'd1_migrations' ORDER BY name",
      )
      .all<{ name: string }>();

    const tables = (result.results ?? []).map((row) => row.name);
    return {
      bound: true,
      migrated: tables.length >= EXPECTED_TABLES,
      tablesCount: tables.length,
      expectedTables: EXPECTED_TABLES,
      tables,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Database query failed";
    return {
      bound: true,
      migrated: false,
      tablesCount: 0,
      expectedTables: EXPECTED_TABLES,
      error: message,
    };
  }
}
