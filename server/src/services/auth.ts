import { getDb } from '../db/index.js';
import { AppError, unauthorized } from '../lib/errors.js';
import { signToken, verifyPassword } from '../auth/service.js';
import { permissionsOf, type Role } from '../auth/permissions.js';
import { getMerchant } from './settings.js';

export interface LoginResult {
  token: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    role: Role;
    merchantId: string;
    merchantName: string;
    merchantCode: string;
    isDemo: boolean;
    permissions: string[];
    readOnly?: boolean;
  };
}

export function login(merchantCode: string, username: string, password: string): LoginResult {
  const db = getDb();
  const merchant = db
    .prepare('SELECT * FROM merchants WHERE code = ?')
    .get((merchantCode ?? '').trim().toUpperCase()) as
    | { id: string; name: string; code: string; status: string; is_demo: number }
    | undefined;
  // 不区分「商户不存在」与「账号不存在」，避免暴露商户是否存在
  if (!merchant || merchant.status !== 'ACTIVE') throw new AppError(401, 'LOGIN_FAILED', '商户编号、账号或密码不正确');
  const user = db
    .prepare('SELECT * FROM users WHERE merchant_id = ? AND username = ?')
    .get(merchant.id, (username ?? '').trim()) as
    | { id: string; username: string; display_name: string; role: Role; status: string; password_hash: string }
    | undefined;
  if (!user || user.status !== 'ACTIVE') throw new AppError(401, 'LOGIN_FAILED', '商户编号、账号或密码不正确');
  if (!verifyPassword(password ?? '', user.password_hash))
    throw new AppError(401, 'LOGIN_FAILED', '商户编号、账号或密码不正确');

  const token = signToken({
    sub: user.id,
    merchantId: merchant.id,
    role: user.role,
    username: user.username,
    name: user.display_name,
  });
  return {
    token,
    user: {
      id: user.id,
      username: user.username,
      displayName: user.display_name,
      role: user.role,
      merchantId: merchant.id,
      merchantName: merchant.name,
      merchantCode: merchant.code,
      isDemo: merchant.is_demo === 1,
      permissions: permissionsOf(user.role),
    },
  };
}

export function me(merchantId: string, userId: string, role: Role, username: string) {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ? AND merchant_id = ?').get(userId, merchantId) as
    | { id: string; username: string; display_name: string; role: Role; status: string }
    | undefined;
  if (!user || user.status !== 'ACTIVE') throw unauthorized('登录状态已失效，请重新登录');
  const merchant = getMerchant(merchantId);
  return {
    id: user.id,
    username: user.username ?? username,
    displayName: user.display_name,
    role: user.role ?? role,
    merchantId,
    merchantName: merchant?.name ?? '',
    merchantCode: merchant?.code ?? '',
    isDemo: merchant?.is_demo === 1,
    permissions: permissionsOf(user.role ?? role),
  };
}
