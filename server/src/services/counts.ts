/**
 * 盘点
 * - 创建盘点任务时按「当时的账面库存」生成快照（DRAFT，不影响库存）。
 * - 录入实盘数量后确认，按确认时刻的实际账面库存重新计算差异，生成调整流水。
 * - 盘盈按当前加权成本入库；盘亏按当前加权成本出库，并生成一条盘点盘亏损耗记录。
 */
import { getDb, inTx, nextNo } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { costCents, formatQty, toBaseQty } from '../lib/units.js';
import { assertPerm, audit, getProductOrThrow, type AuthContext } from './common.js';
import { applyMove, getInventoryRow } from './stock.js';
import { createLossInternal } from './loss.js';

export interface CreateCountInput {
  scope: 'ALL' | 'CATEGORY' | 'SELECTED';
  categoryId?: string | null;
  productIds?: string[];
  note?: string | null;
}

export function listCounts(merchantId: string, q: { status?: string; page?: number; pageSize?: number } = {}) {
  const db = getDb();
  const where = ['c.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.status) {
    where.push('c.status = ?');
    params.push(q.status);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 100);
  const rows = db
    .prepare(
      `SELECT c.*, u.display_name AS created_by_name,
              (SELECT COUNT(*) FROM stock_count_items i WHERE i.stock_count_id = c.id) AS item_count,
              (SELECT COUNT(*) FROM stock_count_items i WHERE i.stock_count_id = c.id AND i.counted_qty_base IS NOT NULL) AS counted_count
       FROM stock_counts c LEFT JOIN users u ON u.id = c.created_by
       WHERE ${where.join(' AND ')} ORDER BY c.created_at DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM stock_counts c WHERE ${where.join(' AND ')}`).get(...params) as {
      c: number;
    }
  ).c;
  return { rows, total, page, pageSize };
}

export function getCount(merchantId: string, id: string) {
  const db = getDb();
  const task = db
    .prepare(
      `SELECT c.*, u.display_name AS created_by_name, v.display_name AS confirmed_by_name
       FROM stock_counts c LEFT JOIN users u ON u.id = c.created_by LEFT JOIN users v ON v.id = c.confirmed_by
       WHERE c.id = ? AND c.merchant_id = ?`
    )
    .get(id, merchantId);
  if (!task) throw notFound('盘点任务不存在或不属于当前商户');
  const items = db
    .prepare(
      `SELECT i.*, p.name AS product_name, p.sku, p.trade_unit, p.kind, p.barcode
       FROM stock_count_items i JOIN products p ON p.id = i.product_id
       WHERE i.stock_count_id = ? ORDER BY i.sort_order, p.name`
    )
    .all(id);
  return { task, items };
}

export function createCount(actor: AuthContext, input: CreateCountInput) {
  assertPerm(actor, 'count.create');
  const db = getDb();
  const id = newId();
  const ts = nowIso();
  let products: { id: string }[] = [];
  if (input.scope === 'CATEGORY') {
    if (!input.categoryId) throw bizError('按分类盘点必须选择分类');
    products = db
      .prepare("SELECT id FROM products WHERE merchant_id = ? AND category_id = ? AND status = 'ACTIVE'")
      .all(actor.merchantId, input.categoryId) as { id: string }[];
  } else if (input.scope === 'SELECTED') {
    if (!input.productIds?.length) throw bizError('请至少选择一个商品');
    products = db
      .prepare(
        `SELECT id FROM products WHERE merchant_id = ? AND status = 'ACTIVE' AND id IN (${input.productIds
          .map(() => '?')
          .join(',')})`
      )
      .all(actor.merchantId, ...input.productIds) as { id: string }[];
  } else {
    products = db
      .prepare("SELECT id FROM products WHERE merchant_id = ? AND status = 'ACTIVE'")
      .all(actor.merchantId) as { id: string }[];
  }
  if (products.length === 0) throw bizError('没有可盘点的启用商品');

  inTx(() => {
    const countNo = nextNo(actor.merchantId, 'count', 'PD', new Date());
    db.prepare(
      `INSERT INTO stock_counts (id, merchant_id, count_no, status, scope, category_id, note, created_by, created_at)
       VALUES (?,?,?, 'DRAFT', ?,?,?,?,?)`
    ).run(id, actor.merchantId, countNo, input.scope, input.categoryId ?? null, input.note?.trim() || null, actor.userId, ts);
    products.forEach((p, idx) => {
      const inv = getInventoryRow(actor.merchantId, p.id);
      db.prepare(
        `INSERT INTO stock_count_items (id, stock_count_id, product_id, system_qty_base, counted_qty_base,
          diff_qty_base, unit_cost_milli, diff_amount_cents, sort_order)
         VALUES (?,?,?,?,NULL,0,?,0,?)`
      ).run(newId(), id, p.id, inv.qty_base, inv.avg_cost_milli, idx);
    });
    audit(actor, 'count.create', 'stock_count', id, `创建盘点任务 ${countNo}，共 ${products.length} 个商品`);
  });
  return getCount(actor.merchantId, id);
}

export interface CountItemInput {
  productId: string;
  countedQty: number | null;
  unit?: string;
  note?: string | null;
}

export function saveCountItems(actor: AuthContext, id: string, items: CountItemInput[]) {
  assertPerm(actor, 'count.create');
  const db = getDb();
  const task = db
    .prepare('SELECT * FROM stock_counts WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; count_no: string } | undefined;
  if (!task) throw notFound('盘点任务不存在或不属于当前商户');
  if (task.status !== 'DRAFT') throw conflict('只有草稿状态的盘点任务可以录入');
  inTx(() => {
    for (const it of items) {
      const product = getProductOrThrow(actor.merchantId, it.productId);
      const row = db
        .prepare('SELECT id FROM stock_count_items WHERE stock_count_id = ? AND product_id = ?')
        .get(id, it.productId) as { id: string } | undefined;
      if (!row) throw notFound(`盘点任务中没有商品「${product.name}」`);
      const base = it.countedQty === null || it.countedQty === undefined
        ? null
        : toBaseQty(it.countedQty, it.unit || product.trade_unit);
      if (base !== null && base < 0) throw bizError(`商品「${product.name}」的实盘数量不能为负数`);
      db.prepare('UPDATE stock_count_items SET counted_qty_base = ?, note = ? WHERE id = ?').run(
        base,
        it.note?.trim() || null,
        row.id
      );
    }
    audit(actor, 'count.save', 'stock_count', id, `录入盘点实盘数量 ${items.length} 行`);
  });
  return getCount(actor.merchantId, id);
}

export function confirmCount(actor: AuthContext, id: string) {
  assertPerm(actor, 'count.confirm');
  const db = getDb();
  const task = db
    .prepare('SELECT * FROM stock_counts WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; count_no: string } | undefined;
  if (!task) throw notFound('盘点任务不存在或不属于当前商户');
  if (task.status === 'CONFIRMED') throw conflict('该盘点任务已确认');
  if (task.status === 'VOID') throw conflict('该盘点任务已作废');

  let diffTotal = 0;
  inTx(() => {
    const items = db
      .prepare('SELECT * FROM stock_count_items WHERE stock_count_id = ?')
      .all(id) as { id: string; product_id: string; system_qty_base: number; counted_qty_base: number | null }[];
    const counted = items.filter((i) => i.counted_qty_base !== null);
    if (counted.length === 0) throw bizError('请先录入实盘数量再确认');
    const ts = nowIso();
    const shortageItems: {
      productId: string;
      qtyBase: number;
      amountCents: number;
      unitCostMilli: number;
      costMissing: boolean;
      reasonCode: string;
      reasonNote: string | null;
      affectsStock: boolean;
    }[] = [];

    for (const it of counted) {
      const product = db
        .prepare('SELECT name, trade_unit, kind FROM products WHERE id = ? AND merchant_id = ?')
        .get(it.product_id, actor.merchantId) as { name: string; trade_unit: string; kind: string } | undefined;
      if (!product) continue;
      const inv = getInventoryRow(actor.merchantId, it.product_id);
      const countedBase = it.counted_qty_base as number;
      // 以确认时刻的账面库存为准重新计算差异，避免期间单据造成的口径不一致
      const diff = countedBase - inv.qty_base;
      let amount = 0;
      let unitMilli = inv.avg_cost_milli;
      let missing = inv.cost_missing === 1;
      if (diff > 0) {
        const move = applyMove({
          merchantId: actor.merchantId,
          productId: it.product_id,
          qtyBase: diff,
          sourceType: 'COUNT',
          sourceId: id,
          sourceNo: task.count_no,
          direction: 'IN',
          operatorId: actor.userId,
          createdAt: ts,
          unitCostMilli: inv.avg_cost_milli,
          reasonCode: 'COUNT_SURPLUS',
          note: `盘点盘盈（${task.count_no}）`,
        });
        amount = move.amountCents;
        unitMilli = move.unitCostMilli;
        missing = move.costMissing;
      } else if (diff < 0) {
        const move = applyMove({
          merchantId: actor.merchantId,
          productId: it.product_id,
          qtyBase: -diff,
          sourceType: 'COUNT',
          sourceId: id,
          sourceNo: task.count_no,
          direction: 'OUT',
          operatorId: actor.userId,
          createdAt: ts,
          reasonCode: 'COUNT_SHORTAGE',
          note: `盘点盘亏（${task.count_no}）`,
        });
        amount = -move.amountCents;
        unitMilli = move.unitCostMilli;
        missing = move.costMissing;
        shortageItems.push({
          productId: it.product_id,
          qtyBase: -diff,
          amountCents: move.amountCents,
          unitCostMilli: move.unitCostMilli,
          costMissing: move.costMissing,
          reasonCode: 'OTHER',
          reasonNote: `盘点盘亏（${task.count_no}）：账面 ${formatQty(inv.qty_base, product.trade_unit)}，实盘 ${formatQty(countedBase, product.trade_unit)}`,
          affectsStock: false,
        });
      }
      diffTotal += amount;
      db.prepare(
        `UPDATE stock_count_items SET system_qty_base = ?, diff_qty_base = ?, unit_cost_milli = ?,
          diff_amount_cents = ?, cost_missing = ? WHERE id = ?`
      ).run(inv.qty_base, diff, unitMilli, amount, missing ? 1 : 0, it.id);
    }

    if (shortageItems.length > 0) {
      createLossInternal(actor, {
        source: 'COUNT_SHORTAGE',
        lossDate: new Date().toISOString().slice(0, 10),
        items: shortageItems,
        note: `盘点盘亏（${task.count_no}）`,
      });
    }

    db.prepare(
      `UPDATE stock_counts SET status = 'CONFIRMED', confirmed_by = ?, confirmed_at = ?, diff_amount_cents = ?
       WHERE id = ? AND merchant_id = ?`
    ).run(actor.userId, ts, diffTotal, id, actor.merchantId);
    audit(actor, 'count.confirm', 'stock_count', id, `确认盘点 ${task.count_no}，差异金额 ${(diffTotal / 100).toFixed(2)} 元`);
  });
  return getCount(actor.merchantId, id);
}

export function voidCount(actor: AuthContext, id: string, reason: string) {
  assertPerm(actor, 'count.confirm');
  const db = getDb();
  const task = db
    .prepare('SELECT * FROM stock_counts WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; count_no: string } | undefined;
  if (!task) throw notFound('盘点任务不存在或不属于当前商户');
  if (task.status === 'CONFIRMED') throw conflict('已确认的盘点不能作废，请通过新的盘点任务调整');
  db.prepare(
    `UPDATE stock_counts SET status = 'VOID', voided_by = ?, voided_at = ? WHERE id = ? AND merchant_id = ?`
  ).run(actor.userId, nowIso(), id, actor.merchantId);
  audit(actor, 'count.void', 'stock_count', id, `作废盘点任务 ${task.count_no}：${reason}`);
  return getCount(actor.merchantId, id);
}

export function costOf(costMilli: number, qtyBase: number): number {
  return costCents(costMilli, qtyBase);
}
