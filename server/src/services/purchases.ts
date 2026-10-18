/**
 * 采购入库
 * - 草稿不影响库存与统计；确认收货后按「实际收货数量」入库。
 * - 按筐采购时必须填写实际净重，系统不使用固定筐重换算（每筐重量可能不同）。
 * - 收货同时生成到货批次，批次用于追溯和剩余量展示；成本核算用移动加权平均。
 */
import { getDb, inTx, nextNo } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { amountCents, formatQty, toBaseQty, unitCostMilli, yuanToCents } from '../lib/units.js';
import { toCsv } from '../lib/csv.js';
import { assertPerm, audit, getProductOrThrow, type AuthContext } from './common.js';
import { applyMove } from './stock.js';
import { unitLabelOf } from './products.js';

export interface PurchaseItemInput {
  id?: string;
  productId: string;
  qtyOrdered?: number;
  qtyReceived: number;
  unit?: string;
  price: number; // 元 / priceUnit
  priceUnit?: string;
  basketCount?: number | null;
  note?: string | null;
}

export interface PurchaseInput {
  supplierId?: string | null;
  orderDate: string; // YYYY-MM-DD
  note?: string | null;
  items: PurchaseItemInput[];
}

export interface PurchaseListQuery {
  keyword?: string;
  supplierId?: string;
  status?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export function listPurchases(merchantId: string, q: PurchaseListQuery) {
  const db = getDb();
  const where = ['p.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.keyword) {
    where.push(`(p.order_no LIKE ? OR IFNULL(p.supplier_name, '') LIKE ? OR EXISTS (SELECT 1 FROM purchase_items pi JOIN products pr ON pr.id = pi.product_id WHERE pi.purchase_order_id = p.id AND pr.name LIKE ?))`);
    params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  }
  if (q.supplierId) {
    where.push('p.supplier_id = ?');
    params.push(q.supplierId);
  }
  if (q.status) {
    where.push('p.status = ?');
    params.push(q.status);
  }
  if (q.from) {
    where.push('p.order_date >= ?');
    params.push(q.from);
  }
  if (q.to) {
    where.push('p.order_date <= ?');
    params.push(q.to);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT p.*, s.name AS supplier_name_real, u.display_name AS created_by_name,
              (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_order_id = p.id) AS item_count,
              (SELECT IFNULL(SUM(pi.qty_received_base), 0) FROM purchase_items pi WHERE pi.purchase_order_id = p.id) AS received_qty_base
       FROM purchase_orders p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN users u ON u.id = p.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY p.created_at DESC, p.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM purchase_orders p WHERE ${where.join(' AND ')}`).get(...params) as {
      c: number;
    }
  ).c;
  return { rows, total, page, pageSize };
}

export function getPurchase(merchantId: string, id: string) {
  const db = getDb();
  const order = db
    .prepare(
      `SELECT p.*, s.name AS supplier_name_real, u.display_name AS created_by_name, c.display_name AS confirmed_by_name
       FROM purchase_orders p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN users c ON c.id = p.confirmed_by
       WHERE p.id = ? AND p.merchant_id = ?`
    )
    .get(id, merchantId);
  if (!order) throw notFound('采购单不存在或不属于当前商户');
  const items = db
    .prepare(
      `SELECT pi.*, pr.name AS product_name, pr.sku, pr.kind, pr.trade_unit, pr.base_unit
       FROM purchase_items pi JOIN products pr ON pr.id = pi.product_id
       WHERE pi.purchase_order_id = ? ORDER BY pi.sort_order ASC, pi.rowid ASC`
    )
    .all(id);
  const batches = db
    .prepare(
      `SELECT b.* FROM batches b WHERE b.purchase_order_id = ? ORDER BY b.received_at ASC`
    )
    .all(id);
  return { order, items, batches };
}

export function createPurchase(actor: AuthContext, input: PurchaseInput) {
  assertPerm(actor, 'purchase.create');
  const db = getDb();
  const id = newId();
  const ts = nowIso();
  const supplierName = input.supplierId
    ? (
        db.prepare('SELECT name FROM suppliers WHERE id = ? AND merchant_id = ?').get(
          input.supplierId,
          actor.merchantId
        ) as { name: string } | undefined
      )?.name ?? null
    : null;
  const orderNo = nextNo(actor.merchantId, 'purchase', 'PO', new Date(input.orderDate || ts));
  inTx(() => {
    db.prepare(
      `INSERT INTO purchase_orders (id, merchant_id, order_no, supplier_id, supplier_name, status, order_date,
        total_amount_cents, note, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?, 'DRAFT', ?, 0, ?,?,?,?)`
    ).run(
      id,
      actor.merchantId,
      orderNo,
      input.supplierId || null,
      supplierName,
      input.orderDate,
      input.note?.trim() || null,
      actor.userId,
      ts,
      ts
    );
    (input.items ?? []).forEach((it, idx) => {
      const product = getProductOrThrow(actor.merchantId, it.productId);
      if (product.status !== 'ACTIVE') throw bizError(`商品「${product.name}」已停用，不能加入采购单`);
      db.prepare(
        `INSERT INTO purchase_items (id, purchase_order_id, product_id, qty_ordered_base, qty_received_base,
          price_unit, unit_price_cents, amount_cents, basket_count, note, sort_order)
         VALUES (?,?,?,?,0,?,?,0,?,?,?)`
      ).run(
        newId(),
        id,
        it.productId,
        toBaseQty(it.qtyOrdered ?? it.qtyReceived ?? 0, it.unit || product.trade_unit),
        it.priceUnit || product.trade_unit,
        yuanToCents(it.price ?? 0),
        it.basketCount ?? null,
        it.note?.trim() || null,
        idx
      );
    });
    audit(actor, 'purchase.create', 'purchase_order', id, `创建采购单 ${orderNo}（草稿）`);
  });
  return getPurchase(actor.merchantId, id);
}

export interface ReceiveInput {
  receivedAt: string; // ISO 或 YYYY-MM-DD
  items: PurchaseItemInput[];
  note?: string | null;
}

export function receivePurchase(actor: AuthContext, id: string, input: ReceiveInput) {
  assertPerm(actor, 'purchase.receive');
  const db = getDb();
  const order = db
    .prepare('SELECT * FROM purchase_orders WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; order_no: string; supplier_id: string | null; supplier_name: string | null } | undefined;
  if (!order) throw notFound('采购单不存在或不属于当前商户');
  if (order.status === 'RECEIVED') throw conflict('该采购单已收货，不能重复入库');
  if (order.status === 'VOID') throw conflict('该采购单已撤销');

  const receivedAt = input.receivedAt
    ? new Date(input.receivedAt.length === 10 ? `${input.receivedAt}T10:00:00` : input.receivedAt)
    : new Date();
  const receivedIso = receivedAt.toISOString();
  let total = 0;

  inTx(() => {
    // 清空旧明细后按本次提交重建，保证「实际收货数量」与入库一致
    db.prepare('DELETE FROM purchase_items WHERE purchase_order_id = ?').run(id);
    (input.items ?? []).forEach((it, idx) => {
      const product = getProductOrThrow(actor.merchantId, it.productId);
      if (product.status !== 'ACTIVE') throw bizError(`商品「${product.name}」已停用，不能入库`);
      const unit = it.unit || product.trade_unit;
      const qtyBase = toBaseQty(it.qtyReceived, unit);
      if (qtyBase <= 0) throw bizError(`商品「${product.name}」的实际收货数量必须大于 0`);
      const priceUnit = it.priceUnit || unit || product.trade_unit;
      const priceCents = yuanToCents(it.price ?? 0);
      if (priceCents < 0) throw bizError(`商品「${product.name}」的采购单价不能为负数`);
      const amount = amountCents(priceCents, priceUnit, qtyBase);
      const itemId = newId();
      db.prepare(
        `INSERT INTO purchase_items (id, purchase_order_id, product_id, qty_ordered_base, qty_received_base,
          price_unit, unit_price_cents, amount_cents, basket_count, note, sort_order)
         VALUES (?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        itemId,
        id,
        it.productId,
        toBaseQty(it.qtyOrdered ?? it.qtyReceived, unit),
        qtyBase,
        priceUnit,
        priceCents,
        amount,
        it.basketCount ?? null,
        it.note?.trim() || null,
        idx
      );
      total += amount;

      // 生成到货批次
      const batchId = newId();
      const batchNo = `B${receivedAt.getFullYear()}${String(receivedAt.getMonth() + 1).padStart(2, '0')}${String(
        receivedAt.getDate()
      ).padStart(2, '0')}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
      db.prepare(
        `INSERT INTO batches (id, merchant_id, batch_no, product_id, purchase_order_id, supplier_id, supplier_name,
          received_at, initial_qty_base, remaining_qty_base, unit_cost_milli, cost_missing, note)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,0,?)`
      ).run(
        batchId,
        actor.merchantId,
        batchNo,
        it.productId,
        id,
        order.supplier_id,
        order.supplier_name,
        receivedIso,
        qtyBase,
        qtyBase,
        unitCostMilli(amount, qtyBase),
        it.note?.trim() || null
      );

      applyMove({
        merchantId: actor.merchantId,
        productId: it.productId,
        qtyBase,
        sourceType: 'PURCHASE',
        sourceId: id,
        sourceNo: order.order_no,
        direction: 'IN',
        operatorId: actor.userId,
        createdAt: receivedIso,
        unitCostMilli: unitCostMilli(amount, qtyBase),
        batchId,
        note: it.basketCount ? `按筐采购 ${it.basketCount} 筐，实际净重 ${formatQty(qtyBase, unit)}${unitLabelOf(unit)}` : null,
      });
    });

    db.prepare(
      `UPDATE purchase_orders SET status = 'RECEIVED', received_at = ?, total_amount_cents = ?,
        confirmed_by = ?, confirmed_at = ?, updated_at = ? WHERE id = ? AND merchant_id = ?`
    ).run(receivedIso, total, actor.userId, nowIso(), nowIso(), id, actor.merchantId);
    audit(actor, 'purchase.receive', 'purchase_order', id, `采购单 ${order.order_no} 确认收货，入库金额 ${(total / 100).toFixed(2)} 元`);
  });
  return getPurchase(actor.merchantId, id);
}

/** 撤销：已收货的采购单做反向出库冲正，草稿直接作废；均保留记录 */
export function voidPurchase(actor: AuthContext, id: string, reason: string) {
  assertPerm(actor, 'purchase.void');
  const db = getDb();
  const order = db
    .prepare('SELECT * FROM purchase_orders WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; order_no: string; received_at: string } | undefined;
  if (!order) throw notFound('采购单不存在或不属于当前商户');
  if (order.status === 'VOID') throw conflict('该采购单已撤销');
  inTx(() => {
    if (order.status === 'RECEIVED') {
      const items = db
        .prepare('SELECT * FROM purchase_items WHERE purchase_order_id = ?')
        .all(id) as { product_id: string; qty_received_base: number; amount_cents: number }[];
      for (const it of items) {
        if (it.qty_received_base <= 0) continue;
        applyMove({
          merchantId: actor.merchantId,
          productId: it.product_id,
          qtyBase: it.qty_received_base,
          sourceType: 'VOID',
          sourceId: id,
          sourceNo: order.order_no,
          direction: 'OUT',
          operatorId: actor.userId,
          reasonCode: 'PURCHASE_VOID',
          note: `撤销采购收货 ${order.order_no}`,
        });
      }
      // 批次标记清零（保留批次记录用于追溯）
      db.prepare('UPDATE batches SET remaining_qty_base = 0 WHERE purchase_order_id = ? AND merchant_id = ?').run(
        id,
        actor.merchantId
      );
    }
    db.prepare(
      `UPDATE purchase_orders SET status = 'VOID', voided_by = ?, voided_at = ?, void_reason = ?, updated_at = ?
       WHERE id = ? AND merchant_id = ?`
    ).run(actor.userId, nowIso(), reason, nowIso(), id, actor.merchantId);
    audit(actor, 'purchase.void', 'purchase_order', id, `撤销采购单 ${order.order_no}：${reason}`);
  });
  return getPurchase(actor.merchantId, id);
}

export function exportPurchasesCsv(merchantId: string, q: PurchaseListQuery): string {
  const { rows } = listPurchases(merchantId, { ...q, page: 1, pageSize: 5000 });
  const db = getDb();
  const headers = ['采购单号', '日期', '供应商', '状态', '商品', '采购数量', '实际收货', '单位', '单价(元)', '金额(元)', '筐数'];
  const data: unknown[][] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const items = db
      .prepare(
        `SELECT pi.*, pr.name AS product_name, pr.trade_unit FROM purchase_items pi
         JOIN products pr ON pr.id = pi.product_id WHERE pi.purchase_order_id = ?`
      )
      .all(r.id as string) as Record<string, unknown>[];
    if (items.length === 0) {
      data.push([r.order_no, r.order_date, r.supplier_name_real ?? r.supplier_name ?? '', statusLabel(String(r.status)), '', '', '', '', '', '', '']);
    }
    for (const it of items) {
      const unit = String(it.trade_unit);
      data.push([
        r.order_no,
        r.order_date,
        r.supplier_name_real ?? r.supplier_name ?? '',
        statusLabel(String(r.status)),
        it.product_name,
        formatQty(Number(it.qty_ordered_base), unit),
        formatQty(Number(it.qty_received_base), unit),
        unitLabelOf(unit),
        (Number(it.unit_price_cents) / 100).toFixed(2),
        (Number(it.amount_cents) / 100).toFixed(2),
        it.basket_count ?? '',
      ]);
    }
  }
  return toCsv(headers, data);
}

export function statusLabel(s: string): string {
  return s === 'DRAFT' ? '草稿' : s === 'RECEIVED' ? '已收货' : s === 'VOID' ? '已撤销' : s;
}
