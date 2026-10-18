import type { Request } from 'express';
import { getDb } from '../db/index.js';
import { AuthContext } from '../http/types.js';
import { forbidden, notFound, unauthorized } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { permissionsOf, type Role } from '../auth/permissions.js';

export type { AuthContext };

export function ctx(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/** 后端权限校验：任何业务入口都必须先过这一层 */
export function assertPerm(actor: AuthContext, permission: string): void {
  if (!permissionsOf(actor.role).includes(permission)) {
    throw forbidden(`当前角色（${actor.role}）没有「${permission}」权限`);
  }
}

export interface ProductRow {
  id: string;
  merchant_id: string;
  name: string;
  sku: string;
  barcode: string | null;
  category_id: string | null;
  kind: 'WEIGHT' | 'PIECE';
  base_unit: string;
  trade_unit: string;
  allowed_units: string;
  retail_price_cents: number;
  alert_qty_base: number;
  status: 'ACTIVE' | 'INACTIVE';
  note: string | null;
  created_at: string;
  updated_at: string;
}

/** 读取商品并强制校验归属商户（防止跨商户访问） */
export function getProductOrThrow(merchantId: string, productId: string): ProductRow {
  const row = getDb()
    .prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?')
    .get(productId, merchantId) as ProductRow | undefined;
  if (!row) throw notFound('商品不存在或不属于当前商户');
  return row;
}

export function audit(
  actor: AuthContext,
  action: string,
  entityType: string,
  entityId: string | null,
  summary: string,
  payload?: unknown
): void {
  getDb()
    .prepare(
      `INSERT INTO audit_logs (id, merchant_id, user_id, action, entity_type, entity_id, summary, payload, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      newId(),
      actor.merchantId,
      actor.userId,
      action,
      entityType,
      entityId,
      summary,
      payload ? JSON.stringify(payload) : null,
      nowIso()
    );
}

export function listAudit(merchantId: string, opts: { limit?: number; offset?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const rows = getDb()
    .prepare(
      `SELECT a.*, u.display_name AS operator_name, u.username AS operator_username
       FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.merchant_id = ?
       ORDER BY a.created_at DESC, a.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(merchantId, limit, offset);
  const total = (
    getDb().prepare('SELECT COUNT(*) AS c FROM audit_logs WHERE merchant_id = ?').get(merchantId) as {
      c: number;
    }
  ).c;
  return { rows, total, limit, offset };
}

export function roleLabel(role: Role): string {
  return role === 'OWNER' ? '老板' : role === 'MANAGER' ? '店长' : '店员';
}
