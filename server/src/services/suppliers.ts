import { getDb } from '../db/index.js';
import { conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { assertPerm, audit, type AuthContext } from './common.js';

export interface SupplierInput {
  name: string;
  contact?: string | null;
  phone?: string | null;
  note?: string | null;
}

export function listSuppliers(merchantId: string, keyword?: string) {
  const db = getDb();
  const params: unknown[] = [merchantId];
  let where = "merchant_id = ? AND status = 'ACTIVE'";
  if (keyword) {
    where += ` AND (name LIKE ? OR IFNULL(contact, '') LIKE ? OR IFNULL(phone, '') LIKE ?)`;
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  return db
    .prepare(`SELECT * FROM suppliers WHERE ${where} ORDER BY name ASC`)
    .all(...params);
}

export function createSupplier(actor: AuthContext, input: SupplierInput) {
  assertPerm(actor, 'supplier.create');
  const db = getDb();
  const dup = db
    .prepare('SELECT id FROM suppliers WHERE merchant_id = ? AND name = ?')
    .get(actor.merchantId, input.name.trim());
  if (dup) throw conflict(`供应商「${input.name}」已存在`);
  const id = newId();
  db.prepare(
    `INSERT INTO suppliers (id, merchant_id, name, contact, phone, note, status, created_at, updated_at)
     VALUES (?,?,?,?,?,?, 'ACTIVE', ?,?)`
  ).run(
    id,
    actor.merchantId,
    input.name.trim(),
    input.contact?.trim() || null,
    input.phone?.trim() || null,
    input.note?.trim() || null,
    nowIso(),
    nowIso()
  );
  audit(actor, 'supplier.create', 'supplier', id, `新增供应商 ${input.name}`);
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
}

export function updateSupplier(actor: AuthContext, id: string, patch: Partial<SupplierInput>) {
  assertPerm(actor, 'supplier.update');
  const db = getDb();
  const exist = db
    .prepare('SELECT * FROM suppliers WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId);
  if (!exist) throw notFound('供应商不存在或不属于当前商户');
  db.prepare(
    `UPDATE suppliers SET name = ?, contact = ?, phone = ?, note = ?, updated_at = ?
     WHERE id = ? AND merchant_id = ?`
  ).run(
    patch.name?.trim() ?? (exist as { name: string }).name,
    patch.contact === undefined ? (exist as { contact: string | null }).contact : patch.contact?.trim() || null,
    patch.phone === undefined ? (exist as { phone: string | null }).phone : patch.phone?.trim() || null,
    patch.note === undefined ? (exist as { note: string | null }).note : patch.note?.trim() || null,
    nowIso(),
    id,
    actor.merchantId
  );
  audit(actor, 'supplier.update', 'supplier', id, `编辑供应商 ${patch.name ?? ''}`);
  return db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
}

/** 供应商只做停用，保留历史采购关联 */
export function archiveSupplier(actor: AuthContext, id: string) {
  assertPerm(actor, 'supplier.update');
  const db = getDb();
  db.prepare("UPDATE suppliers SET status = 'INACTIVE', updated_at = ? WHERE id = ? AND merchant_id = ?").run(
    nowIso(),
    id,
    actor.merchantId
  );
  audit(actor, 'supplier.archive', 'supplier', id, '停用供应商');
  return { id };
}
