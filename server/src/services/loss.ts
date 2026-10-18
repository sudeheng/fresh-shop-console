/**
 * 报损
 * - 确认报损即扣库存，成本按当时的移动加权平均单价结转。
 * - 支持批量：一次添加多个商品，分别填数量与原因，核对后统一提交（同一事务）。
 * - 来源区分：人工报损 MANUAL / 盘点盘亏 COUNT_SHORTAGE / 退货不可再售 RETURN_SCRAP。
 *   退货报废的不重复扣库存（销售时已出库），只记损耗成本。
 */
import { getDb, inTx, nextNo } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { formatQty, toBaseQty } from '../lib/units.js';
import { toCsv } from '../lib/csv.js';
import { assertPerm, audit, getProductOrThrow, type AuthContext } from './common.js';
import { applyMove, getInventoryRow } from './stock.js';
import { unitLabelOf } from './products.js';

export const LOSS_REASONS = [
  { code: 'ROT', label: '腐坏' },
  { code: 'DEHYDRATION', label: '失水' },
  { code: 'TASTE', label: '试吃' },
  { code: 'TRANSPORT', label: '运输损伤' },
  { code: 'OTHER', label: '其他' },
] as const;

export const LOSS_REASON_LABEL: Record<string, string> = Object.fromEntries(
  LOSS_REASONS.map((r) => [r.code, r.label])
);

export type LossSource = 'MANUAL' | 'COUNT_SHORTAGE' | 'RETURN_SCRAP';

export interface LossItemInput {
  productId: string;
  qty: number;
  unit?: string;
  reasonCode: string;
  reasonNote?: string | null;
}

export interface LossInput {
  lossDate: string;
  items: LossItemInput[];
  note?: string | null;
}

export interface InternalLossItem {
  productId: string;
  qtyBase: number;
  amountCents: number;
  unitCostMilli: number;
  costMissing: boolean;
  reasonCode: string;
  reasonNote?: string | null;
  affectsStock: boolean;
}

export type LossReasonCode = (typeof LOSS_REASONS)[number]['code'];

export function createLossInternal(
  actor: AuthContext,
  input: {
    source: LossSource;
    lossDate: string;
    salesOrderId?: string | null;
    items: InternalLossItem[];
    note?: string | null;
  }
) {
  const db = getDb();
  const id = newId();
  const ts = nowIso();
  const lossDate = input.lossDate ? new Date(`${input.lossDate}T10:00:00`) : new Date();
  const lossIso = lossDate.toISOString();
  const lossNo = nextNo(actor.merchantId, 'loss', 'LS', lossDate);
  let totalAmount = 0;
  let totalQty = 0;
  let missing = false;

  db.prepare(
    `INSERT INTO loss_orders (id, merchant_id, loss_no, source, status, loss_date, total_qty_base,
      total_amount_cents, cost_missing, sales_order_id, note, created_by, created_at)
     VALUES (?,?,?,?, 'CONFIRMED', ?,0,0,0,?,?,?,?)`
  ).run(
    id,
    actor.merchantId,
    lossNo,
    input.source,
    lossIso,
    input.salesOrderId ?? null,
    input.note?.trim() || null,
    actor.userId,
    ts
  );

  input.items.forEach((it, idx) => {
    if (it.affectsStock) {
      const move = applyMove({
        merchantId: actor.merchantId,
        productId: it.productId,
        qtyBase: it.qtyBase,
        sourceType: 'LOSS',
        sourceId: id,
        sourceNo: lossNo,
        direction: 'OUT',
        operatorId: actor.userId,
        createdAt: lossIso,
        reasonCode: it.reasonCode,
        note: it.reasonNote ?? null,
      });
      it.amountCents = move.amountCents;
      it.unitCostMilli = move.unitCostMilli;
      it.costMissing = move.costMissing;
    }
    if (it.costMissing) missing = true;
    totalAmount += it.amountCents;
    totalQty += it.qtyBase;
    db.prepare(
      `INSERT INTO loss_items (id, loss_order_id, product_id, qty_base, unit_cost_milli, amount_cents,
        cost_missing, reason_code, reason_note, affects_stock, sort_order)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      newId(),
      id,
      it.productId,
      it.qtyBase,
      it.unitCostMilli,
      it.amountCents,
      it.costMissing ? 1 : 0,
      it.reasonCode,
      it.reasonNote?.trim() || null,
      it.affectsStock ? 1 : 0,
      idx
    );
  });

  db.prepare(
    'UPDATE loss_orders SET total_qty_base = ?, total_amount_cents = ?, cost_missing = ? WHERE id = ?'
  ).run(totalQty, totalAmount, missing ? 1 : 0, id);
  return { id, lossNo, totalAmount, totalQty };
}

export function createLoss(actor: AuthContext, input: LossInput) {
  assertPerm(actor, 'loss.create');
  const db = getDb();
  const items = input.items ?? [];
  if (items.length === 0) throw bizError('请至少添加一个报损商品');
  const reasonCodes: string[] = LOSS_REASONS.map((r) => r.code);
  const prepared: InternalLossItem[] = items.map((it) => {
    const product = getProductOrThrow(actor.merchantId, it.productId);
    if (product.status !== 'ACTIVE') throw bizError(`商品「${product.name}」已停用，不能报损`);
    const unit = it.unit || product.trade_unit;
    const qtyBase = toBaseQty(it.qty, unit);
    if (qtyBase <= 0) throw bizError(`商品「${product.name}」的报损数量必须大于 0`);
    if (product.kind === 'PIECE' && !Number.isInteger(it.qty))
      throw bizError(`计件商品「${product.name}」的报损数量必须是整数件`);
    if (!reasonCodes.includes(it.reasonCode)) throw bizError(`商品「${product.name}」的报损原因不合法`);
    const inv = getInventoryRow(actor.merchantId, it.productId, true);
    return {
      productId: it.productId,
      qtyBase,
      amountCents: 0,
      unitCostMilli: inv.avg_cost_milli,
      costMissing: false,
      reasonCode: it.reasonCode,
      reasonNote: it.reasonNote ?? null,
      affectsStock: true,
    };
  });

  let result!: { id: string; lossNo: string; totalAmount: number };
  inTx(() => {
    result = createLossInternal(actor, {
      source: 'MANUAL',
      lossDate: input.lossDate,
      items: prepared,
      note: input.note,
    });
    audit(
      actor,
      'loss.create',
      'loss_order',
      result.id,
      `登记报损 ${result.lossNo}，${prepared.length} 个商品，损耗成本 ${(result.totalAmount / 100).toFixed(2)} 元`
    );
  });
  return getLoss(actor.merchantId, result.id);
}

export function listLosses(
  merchantId: string,
  q: { from?: string; to?: string; source?: string; page?: number; pageSize?: number; keyword?: string } = {}
) {
  const db = getDb();
  const where = ['l.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.from) {
    where.push('l.loss_date >= ?');
    params.push(new Date(`${q.from}T00:00:00`).toISOString());
  }
  if (q.to) {
    where.push('l.loss_date <= ?');
    params.push(new Date(`${q.to}T23:59:59.999`).toISOString());
  }
  if (q.source) {
    where.push('l.source = ?');
    params.push(q.source);
  }
  if (q.keyword) {
    where.push('(l.loss_no LIKE ? OR EXISTS (SELECT 1 FROM loss_items li JOIN products pr ON pr.id = li.product_id WHERE li.loss_order_id = l.id AND pr.name LIKE ?))');
    params.push(`%${q.keyword}%`, `%${q.keyword}%`);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT l.*, u.display_name AS created_by_name
       FROM loss_orders l LEFT JOIN users u ON u.id = l.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY l.loss_date DESC, l.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM loss_orders l WHERE ${where.join(' AND ')}`).get(...params) as {
      c: number;
    }
  ).c;
  return { rows, total, page, pageSize };
}

export function getLoss(merchantId: string, id: string) {
  const db = getDb();
  const order = db
    .prepare(
      `SELECT l.*, u.display_name AS created_by_name FROM loss_orders l
       LEFT JOIN users u ON u.id = l.created_by WHERE l.id = ? AND l.merchant_id = ?`
    )
    .get(id, merchantId);
  if (!order) throw notFound('报损单不存在或不属于当前商户');
  const items = db
    .prepare(
      `SELECT li.*, pr.name AS product_name, pr.sku, pr.trade_unit FROM loss_items li
       JOIN products pr ON pr.id = li.product_id WHERE li.loss_order_id = ? ORDER BY li.sort_order, li.rowid`
    )
    .all(id);
  return { order, items };
}

/** 撤销报损：库存按原成本冲正回库 */
export function voidLoss(actor: AuthContext, id: string, reason: string) {
  assertPerm(actor, 'loss.void');
  const db = getDb();
  const order = db
    .prepare('SELECT * FROM loss_orders WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; loss_no: string; loss_date: string } | undefined;
  if (!order) throw notFound('报损单不存在或不属于当前商户');
  if (order.status === 'VOID') throw conflict('该报损单已撤销');
  inTx(() => {
    const items = db
      .prepare('SELECT * FROM loss_items WHERE loss_order_id = ?')
      .all(id) as { product_id: string; qty_base: number; unit_cost_milli: number; amount_cents: number; affects_stock: number; cost_missing: number }[];
    for (const it of items) {
      if (!it.affects_stock) continue;
      applyMove({
        merchantId: actor.merchantId,
        productId: it.product_id,
        qtyBase: it.qty_base,
        sourceType: 'VOID',
        sourceId: id,
        sourceNo: order.loss_no,
        direction: 'IN',
        operatorId: actor.userId,
        unitCostMilli: it.unit_cost_milli,
        costMissing: it.cost_missing === 1,
        reasonCode: 'LOSS_VOID',
        note: `撤销报损单 ${order.loss_no}`,
      });
    }
    db.prepare(
      `UPDATE loss_orders SET status = 'VOID', voided_by = ?, voided_at = ?, void_reason = ? WHERE id = ? AND merchant_id = ?`
    ).run(actor.userId, nowIso(), reason, id, actor.merchantId);
    audit(actor, 'loss.void', 'loss_order', id, `撤销报损单 ${order.loss_no}：${reason}`);
  });
  return getLoss(actor.merchantId, id);
}

export function exportLossesCsv(merchantId: string, q: { from?: string; to?: string } = {}): string {
  const { rows } = listLosses(merchantId, { ...q, page: 1, pageSize: 5000 });
  const db = getDb();
  const headers = ['报损单号', '日期', '来源', '状态', '商品', '数量', '单位', '原因', '成本单价(元)', '损耗金额(元)', '操作人'];
  const data: unknown[][] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const items = db
      .prepare(
        `SELECT li.*, pr.name AS product_name, pr.trade_unit FROM loss_items li
         JOIN products pr ON pr.id = li.product_id WHERE li.loss_order_id = ?`
      )
      .all(r.id as string) as Record<string, unknown>[];
    for (const it of items) {
      const unit = String(it.trade_unit);
      data.push([
        r.loss_no,
        String(r.loss_date).slice(0, 10),
        sourceLabel(String(r.source)),
        r.status === 'VOID' ? '已撤销' : '已确认',
        it.product_name,
        formatQty(Number(it.qty_base), unit),
        unitLabelOf(unit),
        LOSS_REASON_LABEL[String(it.reason_code)] ?? it.reason_code,
        (Number(it.unit_cost_milli) / 100000).toFixed(2),
        (Number(it.amount_cents) / 100).toFixed(2),
        r.created_by_name ?? '',
      ]);
    }
  }
  return toCsv(headers, data);
}

export function sourceLabel(s: string): string {
  return s === 'MANUAL' ? '人工报损' : s === 'COUNT_SHORTAGE' ? '盘点盘亏' : s === 'RETURN_SCRAP' ? '退货报废' : s;
}
