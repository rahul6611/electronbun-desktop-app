import { Database } from "bun:sqlite";
import { join } from "path";
import { homedir } from "os";
import { existsSync, mkdirSync } from "fs";
import { CREATE_TABLES, CREATE_INDEXES } from "./schema";

const dbDir = join(homedir(), ".music_app_offline");
if (!existsSync(dbDir)) {
  mkdirSync(dbDir, { recursive: true });
}

export const dbPath = join(dbDir, "music_app.db");
console.log(`[SQLite] Database path: ${dbPath}`);

const db = new Database(dbPath);

// Enable WAL mode for better concurrency
db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA foreign_keys = ON;");

/**
 * Initializes the database by creating tables and indexes if they do not exist.
 */
export function initDb() {
  try {
    console.log("[SQLite] Initializing database tables...");
    for (const sql of CREATE_TABLES) {
      db.run(sql);
    }
    console.log("[SQLite] Creating database indexes...");
    for (const sql of CREATE_INDEXES) {
      db.run(sql);
    }
    console.log("[SQLite] Database initialization completed successfully.");
  } catch (error) {
    console.error("[SQLite] Error initializing database:", error);
    throw error;
  }
}

/**
 * Executes a query returning all rows.
 */
export function query<T = any>(sql: string, params: any[] = []): T[] {
  try {
    const stmt = db.prepare(sql);
    return stmt.all(...params) as T[];
  } catch (error) {
    console.error(`[SQLite] Error executing query: ${sql}`, error);
    throw error;
  }
}

/**
 * Executes a query returning a single row, or null.
 */
export function queryOne<T = any>(sql: string, params: any[] = []): T | null {
  try {
    const stmt = db.prepare(sql);
    const result = stmt.get(...params);
    return (result as T) || null;
  } catch (error) {
    console.error(`[SQLite] Error executing queryOne: ${sql}`, error);
    throw error;
  }
}

/**
 * Executes a statement that does not return rows (e.g. INSERT, UPDATE, DELETE).
 * Returns the number of changes and the last insert row ID.
 */
export function execute(sql: string, params: any[] = []): { changes: number; lastInsertRowid: number | bigint } {
  try {
    const stmt = db.prepare(sql);
    const result = stmt.run(...params);
    return {
      changes: result.changes,
      lastInsertRowid: result.lastInsertRowid
    };
  } catch (error) {
    console.error(`[SQLite] Error executing statement: ${sql}`, error);
    throw error;
  }
}

/**
 * Runs operations inside a database transaction.
 * Automatically handles BEGIN, COMMIT, and ROLLBACK.
 */
export function transaction<T>(fn: () => T): T {
  const runTx = db.transaction(fn);
  return runTx();
}

/**
 * Fetches column names for a given table from SQLite.
 */
export function getTableColumns(tableName: string): string[] {
  try {
    const info = query<{ name: string }>(`PRAGMA table_info(${tableName});`);
    return info.map(col => col.name);
  } catch (error) {
    console.error(`[SQLite] Error getting table info for ${tableName}:`, error);
    return [];
  }
}

/**
 * Close database connection.
 */
export function close() {
  db.close();
  console.log("[SQLite] Database connection closed.");
}
