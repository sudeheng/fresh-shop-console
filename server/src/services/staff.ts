/** 员工账号与角色 */
import { getDb } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { hashPassword, validatePassword, verifyPassword } from '../auth/service.js';
import { type Role } from '../auth/permissions.js';
import { assertPerm, audit, type AuthContext } from './common.js';

export function listStaff(merchantId: string) {
  return getDb()
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.role, u.status, u.created_at
       FROM users u WHERE u.merchant_id = ? ORDER BY CASE u.role WHEN 'OWNER' THEN 0 WHEN 'MANAGER' THEN 1 ELSE 2 END, u.username`
    )
    .all(merchantId);
}

export interface StaffInput {
  username: string;
  displayName: string;
  role: Role;
  password: string;
}

export function createStaff(actor: AuthContext, input: StaffInput) {
  assertPerm(actor, 'staff.manage');
  const db = getDb();
  const username = input.username.trim();
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username)) throw bizError('账号只能包含字母、数字、下划线，长度 3-32');
  const pwdError = validatePassword(input.password);
  if (pwdError) throw bizError(pwdError);
  if (!['OWNER', 'MANAGER', 'CLERK'].includes(input.role)) throw bizError('角色不合法');
  const dup = db
    .prepare('SELECT id FROM users WHERE merchant_id = ? AND username = ?')
    .get(actor.merchantId, username);
  if (dup) throw conflict(`账号「${username}」已存在`);
  const id = newId();
  db.prepare(
    `INSERT INTO users (id, merchant_id, username, password_hash, display_name, role, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?, 'ACTIVE', ?,?)`
  ).run(
    id,
    actor.merchantId,
    username,
    hashPassword(input.password),
    input.displayName.trim(),
    input.role,
    nowIso(),
    nowIso()
  );
  audit(actor, 'staff.create', 'user', id, `新增员工 ${input.displayName}（${username}）`);
  return db
    .prepare('SELECT id, username, display_name, role, status, created_at FROM users WHERE id = ?')
    .get(id);
}

export function updateStaff(
  actor: AuthContext,
  id: string,
  patch: { displayName?: string; role?: Role; status?: 'ACTIVE' | 'INACTIVE' }
) {
  assertPerm(actor, 'staff.manage');
  const db = getDb();
  const user = db
    .prepare('SELECT * FROM users WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; role: string; username: string; display_name: string } | undefined;
  if (!user) throw notFound('员工不存在或不属于当前商户');
  if (patch.status === 'INACTIVE' || (patch.role && patch.role !== user.role)) {
    if (user.role === 'OWNER') {
      const owners = db
        .prepare("SELECT COUNT(*) AS c FROM users WHERE merchant_id = ? AND role = 'OWNER' AND status = 'ACTIVE'")
        .get(actor.merchantId) as { c: number };
      if (owners.c <= 1) throw bizError('至少保留一个启用状态的老板账号');
    }
  }
  db.prepare(
    `UPDATE users SET display_name = ?, role = ?, status = ?, updated_at = ? WHERE id = ? AND merchant_id = ?`
  ).run(
    patch.displayName?.trim() ?? user.display_name,
    patch.role ?? user.role,
    patch.status ?? 'ACTIVE',
    nowIso(),
    id,
    actor.merchantId
  );
  audit(actor, 'staff.update', 'user', id, `修改员工 ${user.username}`);
  return db
    .prepare('SELECT id, username, display_name, role, status, created_at FROM users WHERE id = ?')
    .get(id);
}

export function resetStaffPassword(actor: AuthContext, id: string, newPassword: string) {
  assertPerm(actor, 'staff.manage');
  const db = getDb();
  const pwdError = validatePassword(newPassword);
  if (pwdError) throw bizError(pwdError);
  const user = db
    .prepare('SELECT * FROM users WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; username: string } | undefined;
  if (!user) throw notFound('员工不存在或不属于当前商户');
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(newPassword),
    nowIso(),
    id
  );
  audit(actor, 'staff.reset_password', 'user', id, `重置 ${user.username} 的密码`);
  return { id };
}

export function changeSelfPassword(actor: AuthContext, oldPassword: string, newPassword: string) {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(actor.userId) as
    | { id: string; password_hash: string }
    | undefined;
  if (!user) throw notFound('账号不存在');
  if (!verifyPassword(oldPassword, user.password_hash)) throw bizError('原密码不正确');
  const pwdError = validatePassword(newPassword);
  if (pwdError) throw bizError(pwdError);
  db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(
    hashPassword(newPassword),
    nowIso(),
    actor.userId
  );
  audit(actor, 'user.change_password', 'user', actor.userId, '修改本人密码');
  return { ok: true };
}
