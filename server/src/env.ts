import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const PROJECT_ROOT = path.resolve(SERVER_ROOT, '..');

function int(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const env = {
  NODE_ENV: process.env.NODE_ENV ?? 'development',
  PORT: int(process.env.PORT, 8787),
  /** SQLite 数据文件位置 */
  DB_PATH: process.env.DB_PATH ?? path.join(PROJECT_ROOT, 'data', 'app.db'),
  /** 备份输出目录 */
  BACKUP_DIR: process.env.BACKUP_DIR ?? path.join(PROJECT_ROOT, 'data', 'backups'),
  /** JWT 密钥：生产环境必须通过环境变量注入，禁止写死在代码里 */
  JWT_SECRET: process.env.JWT_SECRET ?? '',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? '12h',
  /** 演示数据开关：只有显式设置为 true 时 seed 才会写入演示商户 */
  ENABLE_DEMO_SEED: process.env.ENABLE_DEMO_SEED === 'true',
  /** 启动时自动执行迁移 */
  AUTO_MIGRATE: process.env.AUTO_MIGRATE !== 'false',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
  /** 平台管理员令牌：用于「管理员创建商户」接口，生产环境必须配置，禁止写入代码仓库 */
  PLATFORM_ADMIN_TOKEN: process.env.PLATFORM_ADMIN_TOKEN ?? '',
  /** 是否允许负库存（默认不允许） */
  ALLOW_NEGATIVE_STOCK: process.env.ALLOW_NEGATIVE_STOCK === 'true',
  /**
   * 公开只读演示模式：开启后无需登录即可浏览演示商户数据，
   * 且仅允许 GET 等只读请求；任何写入（POST/PUT/PATCH/DELETE）一律返回 403。
   * 用于把 demo 部署到公网供他人查看，且不会被人改乱数据。
   */
  PUBLIC_DEMO: process.env.PUBLIC_DEMO === 'true',
};

if (!fs.existsSync(path.dirname(env.DB_PATH))) {
  fs.mkdirSync(path.dirname(env.DB_PATH), { recursive: true });
}

/**
 * 开发环境下自动生成一个只保存在本地 data 目录的临时密钥（该文件已被 .gitignore 忽略）；
 * 生产环境必须显式配置 JWT_SECRET，否则拒绝启动。
 */
export function resolveJwtSecret(): string {
  if (env.JWT_SECRET && env.JWT_SECRET.length >= 16) return env.JWT_SECRET;
  if (env.NODE_ENV === 'production') {
    throw new Error('生产环境必须配置 JWT_SECRET（长度 >= 16），且不得写入代码仓库');
  }
  const p = path.join(PROJECT_ROOT, 'data', '.dev-jwt-secret');
  if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8').trim();
  const generated = randomBytes(48).toString('hex');
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, generated, { mode: 0o600 });
  return generated;
}
