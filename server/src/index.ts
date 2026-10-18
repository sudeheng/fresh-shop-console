import { env } from './env.js';
import { runMigrations, getDb } from './db/index.js';
import { logger } from './lib/logger.js';
import { startServer } from './app.js';
import { seedDemo } from './db/seed.js';

if (env.AUTO_MIGRATE) {
  const applied = runMigrations();
  if (applied.length > 0) logger.info({ files: applied }, '数据库迁移已执行');
}

// 公开只读演示模式：若尚未存在演示商户，则自动生成演示数据，实现「启动即可看」
if (env.PUBLIC_DEMO) {
  const hasDemo = getDb().prepare('SELECT 1 FROM merchants WHERE is_demo = 1').get();
  if (!hasDemo) {
    logger.info('公开演示模式：未检测到演示商户，正在自动生成演示数据');
    await seedDemo({ force: true });
  }
}

const server = startServer();

function shutdown(signal: string) {
  logger.info(`收到 ${signal}，正在关闭服务`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
