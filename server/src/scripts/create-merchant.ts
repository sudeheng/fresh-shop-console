/**
 * 命令行开通商户（第一版的管理员创建方式）
 * 用法：
 *   npm run create-merchant -w server -- --name "鲜果店" --code SHOP01 --owner boss --password 'Shop@1234'
 * 不传 --password 时会随机生成一个临时密码并打印一次。
 */
import { randomBytes } from 'node:crypto';
import { runMigrations, getDb } from '../db/index.js';
import { createMerchant } from '../services/merchants.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function randomPassword(): string {
  return `Fs${randomBytes(6).toString('base64url').replace(/[^a-zA-Z0-9]/g, '')}x`;
}

function main() {
  runMigrations(getDb());
  const name = arg('name');
  if (!name) {
    console.error('缺少 --name 参数');
    process.exit(1);
  }
  const owner = arg('owner') ?? 'boss';
  const password = arg('password') ?? randomPassword();
  const result = createMerchant({
    name,
    code: arg('code'),
    contact: arg('contact') ?? null,
    phone: arg('phone') ?? null,
    ownerUsername: owner,
    ownerPassword: password,
    ownerDisplayName: arg('ownerName') ?? '老板',
    isDemo: false,
  });
  console.log('商户创建成功：');
  console.log(`  名称：${result.name}`);
  console.log(`  商户编号：${result.code}`);
  console.log(`  老板账号：${result.owner.username}`);
  console.log(`  初始密码：${password}${arg('password') ? '' : '（随机生成，请立即修改并妥善保存）'}`);
}

main();
