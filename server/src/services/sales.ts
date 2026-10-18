/**
 * 销售登记
 * - 确认即扣库存（与库存更新在同一事务内，失败整体回滚）。
 * - 成本按当时的移动加权平均单价结转，写入 sale_items.cost_cents，历史订单不再随后续调价/调成本变化。
 * - 收款记录为人工登记结果，代表「店员登记收了多少钱」，不代表系统已核实用支付渠道到账。
 */
import { getDb, inTx, nextNo } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { amountCents, formatQty, toBaseQty, yuanToCents } from '../lib/units.js';
import { toCsv } from '../lib/csv.js';
import { assertPerm, audit, getProductOrThrow, type AuthContext } from './common.js';
import { applyMove } from './stock.js';
import { unitLabelOf } from './products.js';

export const PAYMENT_METHODS = ['CASH', 'WECHAT', 'ALIPAY', 'CARD', 'OTHER'] as const;
export const PAYMENT_LABEL: Record<string, string> = {
  CASH: '现金',
  WECHAT: '微信',
  ALIPAY: '支付宝',
  CARD: '银行卡',
  OTHER: '其他',
};

export interface SaleItemInput {
  productId: string;
  qty: number;
  unit?: string;
  price: number; // 元 / 计价单位
  priceUnit?: string;
  discount?: number; // 元
}

export interface SalePaymentInput {
  method: string;
  amount: number; // 元
  note?: string | null;
}

export interface SaleInput {
  soldAt?: string;
  items: SaleItemInput[];
  discount?: number; // 整单优惠（元）
  payments?: SalePaymentInput[];
  note?: string | null;
}

export interface SaleListQuery {
  keyword?: string;
  from?: string;
  to?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}

export function dayRange(from?: string, to?: string): { fromIso?: string; toIso?: string } {
  const fromIso = from ? new Date(`${from}T00:00:00`).toISOString() : undefined;
  const toIso = to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined;
  return { fromIso, toIso };
}

export function listSales(merchantId: string, q: SaleListQuery) {
  const db = getDb();
  const where = ['s.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.keyword) {
    where.push('(s.order_no LIKE ? OR EXISTS (SELECT 1 FROM sale_items si JOIN products pr ON pr.id = si.product_id WHERE si.sales_order_id = s.id AND pr.name LIKE ?))');
    params.push(`%${q.keyword}%`, `%${q.keyword}%`);
  }
  const { fromIso, toIso } = dayRange(q.from, q.to);
  if (fromIso) {
    where.push('s.sold_at >= ?');
    params.push(fromIso);
  }
  if (toIso) {
    where.push('s.sold_at <= ?');
    params.push(toIso);
  }
  if (q.status) {
    where.push('s.status = ?');
    params.push(q.status);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT s.*, u.display_name AS created_by_name,
              (SELECT IFNULL(SUM(p.amount_cents), 0) FROM payment_records p WHERE p.merchant_id = s.merchant_id AND p.ref_type = 'SALE' AND p.ref_id = s.id) AS paid_cents,
              (SELECT IFNULL(SUM(r.amount_cents), 0) FROM refunds r WHERE r.sales_order_id = s.id) AS refund_cents
       FROM sales_orders s
       LEFT JOIN users u ON u.id = s.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY s.sold_at DESC, s.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM sales_orders s WHERE ${where.join(' AND ')}`).get(...params) as {
      c: number;
    }
  ).c;
  return { rows, total, page, pageSize };
}

export function getSale(merchantId: string, id: string) {
  const db = getDb();
  const order = db
    .prepare(
      `SELECT s.*, u.display_name AS created_by_name, v.display_name AS voided_by_name
       FROM sales_orders s
       LEFT JOIN users u ON u.id = s.created_by
       LEFT JOIN users v ON v.id = s.voided_by
       WHERE s.id = ? AND s.merchant_id = ?`
    )
    .get(id, merchantId);
  if (!order) throw notFound('销售单不存在或不属于当前商户');
  const items = db
    .prepare(
      `SELECT si.*, pr.name AS product_name, pr.sku, pr.kind, pr.trade_unit
       FROM sale_items si JOIN products pr ON pr.id = si.product_id
       WHERE si.sales_order_id = ? ORDER BY si.sort_order ASC, si.rowid ASC`
    )
    .all(id);
  const payments = db
    .prepare(`SELECT * FROM payment_records WHERE merchant_id = ? AND ref_type = 'SALE' AND ref_id = ?`)
    .all(merchantId, id);
  const refunds = db
    .prepare(`SELECT * FROM refunds WHERE sales_order_id = ? ORDER BY created_at ASC`)
    .all(id);
  const returns = db
    .prepare(
      `SELECT sr.*, pr.name AS product_name, pr.trade_unit
       FROM sale_returns sr JOIN sale_items si ON si.id = sr.sale_item_id JOIN products pr ON pr.id = si.product_id
       WHERE sr.sales_order_id = ? ORDER BY sr.created_at ASC`
    )
    .all(id);
  return { order, items, payments, refunds, returns };
}

export function createSale(actor: AuthContext, input: SaleInput) {
  assertPerm(actor, 'sale.create');
  const db = getDb();
  const items = input.items ?? [];
  if (items.length === 0) throw bizError('销售单至少需要一行商品');
  const soldAt = input.soldAt ? new Date(input.soldAt.length === 10 ? `${input.soldAt}T10:00:00` : input.soldAt) : new Date();
  const soldIso = soldAt.toISOString();
  const id = newId();
  const ts = nowIso();

  let subtotal = 0;
  let itemDiscount = 0;
  let costTotal = 0;
  let costMissing = false;

  inTx(() => {
    const orderNo = nextNo(actor.merchantId, 'sale', 'SALE', soldAt);
    const prepared = items.map((it, idx) => {
      const product = getProductOrThrow(actor.merchantId, it.productId);
      if (product.status !== 'ACTIVE') throw bizError(`商品「${product.name}」已停用，不能销售`);
      const unit = it.unit || product.trade_unit;
      if (product.kind === 'PIECE' && !Number.isInteger(it.qty))
        throw bizError(`计件商品「${product.name}」的数量必须是整数件`);
      const qtyBase = toBaseQty(it.qty, unit);
      if (qtyBase <= 0) throw bizError(`商品「${product.name}」的数量必须大于 0`);
      // 未指定计价单位时，按录入数量所用的单位计价（避免把「元/斤」当成「元/公斤」）
      const priceUnit = it.priceUnit || unit || product.trade_unit;
      const priceCents = yuanToCents(it.price);
      if (priceCents < 0) throw bizError(`商品「${product.name}」的单价不能为负数`);
      const lineSubtotal = amountCents(priceCents, priceUnit, qtyBase);
      const lineDiscount = yuanToCents(it.discount ?? 0);
      if (lineDiscount < 0) throw bizError(`商品「${product.name}」的优惠不能为负数`);
      if (lineDiscount > lineSubtotal)
        throw bizError(`商品「${product.name}」的优惠不能超过小计金额`);
      const lineAmount = lineSubtotal - lineDiscount;
      subtotal += lineSubtotal;
      itemDiscount += lineDiscount;
      return { product, unit, qtyBase, priceUnit, priceCents, lineSubtotal, lineDiscount, lineAmount, idx };
    });

    const orderDiscount = yuanToCents(input.discount ?? 0);
    if (orderDiscount < 0) throw bizError('整单优惠不能为负数');
    const receivable = subtotal - itemDiscount - orderDiscount;
    if (receivable < 0) throw bizError('优惠金额不能超过销售额');

    db.prepare(
      `INSERT INTO sales_orders (id, merchant_id, order_no, status, sold_at, subtotal_cents, discount_cents,
        receivable_cents, cost_cents, note, created_by, created_at)
       VALUES (?,?,?, 'CONFIRMED', ?,?,?,?,0,?,?,?)`
    ).run(
      id,
      actor.merchantId,
      orderNo,
      soldIso,
      subtotal,
      itemDiscount + orderDiscount,
      receivable,
      input.note?.trim() || null,
      actor.userId,
      ts
    );

    for (const l of prepared) {
      const move = applyMove({
        merchantId: actor.merchantId,
        productId: l.product.id,
        qtyBase: l.qtyBase,
        sourceType: 'SALE',
        sourceId: id,
        sourceNo: orderNo,
        direction: 'OUT',
        operatorId: actor.userId,
        createdAt: soldIso,
        note: null,
      });
      costTotal += move.amountCents;
      if (move.costMissing) costMissing = true;
      db.prepare(
        `INSERT INTO sale_items (id, sales_order_id, product_id, qty_base, price_unit, unit_price_cents,
          subtotal_cents, discount_cents, amount_cents, cost_cents, cost_missing, sort_order)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
      ).run(
        newId(),
        id,
        l.product.id,
        l.qtyBase,
        l.priceUnit,
        l.priceCents,
        l.lineSubtotal,
        l.lineDiscount,
        l.lineAmount,
        move.amountCents,
        move.costMissing ? 1 : 0,
        l.idx
      );
    }

    db.prepare('UPDATE sales_orders SET cost_cents = ? WHERE id = ?').run(costTotal, id);

    for (const p of input.payments ?? []) {
      const amount = yuanToCents(p.amount);
      if (amount <= 0) continue;
      if (!PAYMENT_METHODS.includes(p.method as (typeof PAYMENT_METHODS)[number]))
        throw bizError(`收款方式不合法：${p.method}`);
      db.prepare(
        `INSERT INTO payment_records (id, merchant_id, ref_type, ref_id, amount_cents, method, paid_at, note, operator_id, created_at)
         VALUES (?,?, 'SALE', ?,?,?,?,?,?,?)`
      ).run(newId(), actor.merchantId, id, amount, p.method, soldIso, p.note?.trim() || null, actor.userId, ts);
    }

    audit(
      actor,
      'sale.create',
      'sales_order',
      id,
      `登记销售 ${orderNo}，应收 ${(receivable / 100).toFixed(2)} 元`,
      { items: prepared.length }
    );
  });

  return { ...getSale(actor.merchantId, id), costMissing };
}

/** 撤销销售单：库存按原成本冲正回库，单据保留 */
export function voidSale(actor: AuthContext, id: string, reason: string) {
  assertPerm(actor, 'sale.void');
  const db = getDb();
  const order = db
    .prepare('SELECT * FROM sales_orders WHERE id = ? AND merchant_id = ?')
    .get(id, actor.merchantId) as { id: string; status: string; order_no: string; sold_at: string } | undefined;
  if (!order) throw notFound('销售单不存在或不属于当前商户');
  if (order.status === 'VOID') throw conflict('该销售单已撤销');
  inTx(() => {
    const items = db
      .prepare('SELECT * FROM sale_items WHERE sales_order_id = ?')
      .all(id) as { product_id: string; qty_base: number; returned_qty_base: number; cost_cents: number; returned_cost_cents: number }[];
    for (const it of items) {
      const back = it.qty_base - it.returned_qty_base;
      if (back <= 0) continue;
      const unitCost = Math.round(((it.cost_cents - it.returned_cost_cents) * 1000) / Math.max(it.qty_base, 1));
      applyMove({
        merchantId: actor.merchantId,
        productId: it.product_id,
        qtyBase: back,
        sourceType: 'VOID',
        sourceId: id,
        sourceNo: order.order_no,
        direction: 'IN',
        operatorId: actor.userId,
        unitCostMilli: unitCost,
        reasonCode: 'SALE_VOID',
        note: `撤销销售单 ${order.order_no}`,
      });
    }
    db.prepare(
      `UPDATE sales_orders SET status = 'VOID', voided_by = ?, voided_at = ?, void_reason = ? WHERE id = ? AND merchant_id = ?`
    ).run(actor.userId, nowIso(), reason, id, actor.merchantId);
    audit(actor, 'sale.void', 'sales_order', id, `撤销销售单 ${order.order_no}：${reason}`);
  });
  return getSale(actor.merchantId, id);
}

export function exportSalesCsv(merchantId: string, q: SaleListQuery): string {
  const { rows } = listSales(merchantId, { ...q, page: 1, pageSize: 5000 });
  const db = getDb();
  const headers = ['销售单号', '时间', '状态', '商品', '数量', '单位', '单价(元)', '小计(元)', '优惠(元)', '金额(元)', '成本(元)', '已退数量', '退款(元)', '实收(元)'];
  const data: unknown[][] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const items = db
      .prepare(
        `SELECT si.*, pr.name AS product_name, pr.trade_unit FROM sale_items si
         JOIN products pr ON pr.id = si.product_id WHERE si.sales_order_id = ? ORDER BY si.sort_order`
      )
      .all(r.id as string) as Record<string, unknown>[];
    const refunds = db
      .prepare('SELECT IFNULL(SUM(amount_cents),0) AS c FROM refunds WHERE sales_order_id = ?')
      .get(r.id as string) as { c: number };
    for (const it of items) {
      const unit = String(it.price_unit ?? it.trade_unit);
      data.push([
        r.order_no,
        r.sold_at,
        r.status === 'VOID' ? '已撤销' : '已确认',
        it.product_name,
        formatQty(Number(it.qty_base), unit),
        unitLabelOf(unit),
        (Number(it.unit_price_cents) / 100).toFixed(2),
        (Number(it.subtotal_cents) / 100).toFixed(2),
        (Number(it.discount_cents) / 100).toFixed(2),
        (Number(it.amount_cents) / 100).toFixed(2),
        (Number(it.cost_cents) / 100).toFixed(2),
        formatQty(Number(it.returned_qty_base), unit),
        (Number(it.returned_amount_cents) / 100).toFixed(2),
        (Number(r.paid_cents) / 100).toFixed(2),
      ]);
    }
    if (items.length === 0) {
      data.push([r.order_no, r.sold_at, r.status === 'VOID' ? '已撤销' : '已确认', '', '', '', '', '', '', '', '', '', (refunds.c / 100).toFixed(2), (Number(r.paid_cents) / 100).toFixed(2)]);
    }
  }
  return toCsv(headers, data);
}
