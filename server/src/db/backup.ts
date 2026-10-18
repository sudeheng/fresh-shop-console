/**
 * 数据库备份：使用 SQLite 官方 backup API，在线备份不阻塞业务读写。
 * 用法：npm run backup -w server -- [输出目录]
 */
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../env.js';
import { getDb } from './index.js';
import { logger } from '../lib/logger.js';

async function main() {
  const dir = process.argv[2] ?? env.BACKUP_DIR;
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const target = path.join(dir, `app-${stamp}.db`);
  const db = getDb();
  await db.backup(target);
  const size = fs.statSync(target).size;
  logger.info({ target, size }, '备份完成');
  console.log(`备份完成：${target}（${(size / 1024).toFixed(0)} KB）`);
}

main().catch((err) => {
  logger.error({ err: String(err) }, '备份失败');
  process.exit(1);
});
