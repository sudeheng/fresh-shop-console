import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { env, SERVER_ROOT } from '../env.js';

let db: Database.Database | null = null;

/** 切换当前进程使用的数据库（测试与备份脚本用），会关闭已有连接 */
export function useDb(dbPath: string): Database.Database {
  if (db) {
    try {
      db.close();
    } catch {
      /* 忽略关闭异常 */
    }
    db = null;
  }
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const conn = new Database(dbPath);
  conn.pragma('journal_mode = WAL');
  conn.pragma('foreign_keys = ON');
  conn.pragma('busy_timeout = 5000');
  env.DB_PATH = dbPath;
  db = conn;
  return conn;
}

export function openDb(dbPath = env.DB_PATH): Database.Database {
  if (db && dbPath === env.DB_PATH) return db;
  return useDb(dbPath);
}

export function getDb(): Database.Database {
  if (!db) db = openDb();
  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export const MIGRATIONS_DIR = path.join(SERVER_ROOT, 'migrations');

export function runMigrations(conn = getDb()): string[] {
  conn.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
      version TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );`
  );
  const applied = new Set(
    conn.prepare('SELECT version FROM _migrations').all().map((r) => (r as { version: string }).version)
  );
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const done: string[] = [];
  for (const file of files) {
    const version = file.split('_')[0];
    if (applied.has(version)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    conn.exec('BEGIN');
    try {
      conn.exec(sql);
      conn
        .prepare('INSERT INTO _migrations (version, name, applied_at) VALUES (?, ?, ?)')
        .run(version, file, new Date().toISOString());
      conn.exec('COMMIT');
      done.push(file);
    } catch (err) {
      conn.exec('ROLLBACK');
      throw err;
    }
  }
  return done;
}

/**
 * 事务包装：统一使用 BEGIN IMMEDIATE，写事务一开始就拿写锁，
 * 避免两个请求同时读-改-写库存造成超卖。
 */
export function inTx<T>(fn: () => T): T {
  const conn = getDb();
  return conn.transaction(fn).immediate();
}

export interface SeqResult {
  no: string;
}

/** 生成商户内唯一单据号，格式：前缀-年月日-四位序号 */
export function nextNo(
  merchantId: string,
  name: string,
  prefix: string,
  at: Date = new Date()
): string {
  const conn = getDb();
  const period = `${at.getFullYear()}${String(at.getMonth() + 1).padStart(2, '0')}${String(
    at.getDate()
  ).padStart(2, '0')}`;
  const row = conn
    .prepare('SELECT value FROM sequences WHERE merchant_id = ? AND name = ? AND period = ?')
    .get(merchantId, name, period) as { value: number } | undefined;
  const next = (row?.value ?? 0) + 1;
  conn.prepare(
    `INSERT INTO sequences (merchant_id, name, period, value) VALUES (?, ?, ?, ?)
     ON CONFLICT(merchant_id, name, period) DO UPDATE SET value = excluded.value`
  ).run(merchantId, name, period, next);
  return `${prefix}-${period}-${String(next).padStart(4, '0')}`;
}
