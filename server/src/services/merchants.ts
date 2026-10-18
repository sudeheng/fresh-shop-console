/**
 * 商户开通：第一版采用「管理员创建」方式，不提供公开注册与订阅收费。
 * 入口有两个：管理员接口（需要 X-Admin-Token）与命令行脚本 scripts/create-merchant.ts。
 */
import { getDb, inTx } from '../db/index.js';
import { bizError, conflict } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { hashPassword, validatePassword } from '../auth/service.js';
import { audit, type AuthContext } from './common.js';

export interface CreateMerchantInput {
  name: string;
  code?: string;
  contact?: string | null;
  phone?: string | null;
  ownerUsername: string;
  ownerPassword: string;
  ownerDisplayName?: string;
  isDemo?: boolean;
}

function generateCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i += 1) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return s;
}

export function createMerchant(input: CreateMerchantInput) {
  const db = getDb();
  const code = (input.code ?? generateCode()).trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,20}$/.test(code)) throw bizError('商户编号只能包含大写字母、数字、下划线或短横线，长度 3-20');
  const pwdError = validatePassword(input.ownerPassword);
  if (pwdError) throw bizError(`老板账号密码不符合要求：${pwdError}`);
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(input.ownerUsername)) throw bizError('老板账号只能包含字母、数字、下划线，长度 3-32');
  if (db.prepare('SELECT id FROM merchants WHERE code = ?').get(code)) throw conflict(`商户编号「${code}」已存在`);

  const merchantId = newId();
  const userId = newId();
  const ts = nowIso();
  inTx(() => {
    db.prepare(
      `INSERT INTO merchants (id, name, code, contact, phone, status, is_demo, settings, created_at, updated_at)
       VALUES (?,?,?,?,?, 'ACTIVE', ?, '{}', ?,?)`
    ).run(merchantId, input.name.trim(), code, input.contact ?? null, input.phone ?? null, input.isDemo ? 1 : 0, ts, ts);
    db.prepare(
      `INSERT INTO users (id, merchant_id, username, password_hash, display_name, role, status, created_at, updated_at)
       VALUES (?,?,?,?,?, 'OWNER', 'ACTIVE', ?,?)`
    ).run(
      userId,
      merchantId,
      input.ownerUsername.trim(),
      hashPassword(input.ownerPassword),
      input.ownerDisplayName?.trim() || '老板',
      ts,
      ts
    );
  });
  const actor: AuthContext = {
    userId,
    merchantId,
    role: 'OWNER',
    username: input.ownerUsername.trim(),
    name: input.ownerDisplayName?.trim() || '老板',
  };
  audit(actor, 'merchant.create', 'merchant', merchantId, `创建商户 ${input.name}（编号 ${code}）`);
  return {
    merchantId,
    code,
    name: input.name.trim(),
    owner: { id: userId, username: input.ownerUsername.trim() },
  };
}

export function listMerchants(limit = 100) {
  return getDb()
    .prepare(
      `SELECT m.*, (SELECT COUNT(*) FROM users u WHERE u.merchant_id = m.id) AS user_count
       FROM merchants m ORDER BY m.created_at DESC LIMIT ?`
    )
    .all(limit);
}

export function findMerchantByCode(code: string) {
  return getDb().prepare('SELECT * FROM merchants WHERE code = ?').get(code.trim().toUpperCase()) as
    | { id: string; name: string; code: string; status: string }
    | undefined;
}
