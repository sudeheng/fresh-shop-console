import { getDb, runMigrations } from './index.js';
import { logger } from '../lib/logger.js';

const applied = runMigrations(getDb());
if (applied.length === 0) {
  logger.info('数据库已是最新，无需迁移');
} else {
  logger.info({ files: applied }, '迁移完成');
}
