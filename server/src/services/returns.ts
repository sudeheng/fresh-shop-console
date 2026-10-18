/**
 * 退货与退款
 * 口径：退货影响货物，退款影响款项，两者分别记录并可互相关联。
 * - RESALABLE 可再次销售：退货入库（按原销售记录的成本单价回库），冲回销售成本。
 * - SCRAP 不可再次销售：不回库存，生成可追溯的退货报废记录，对应成本计入损耗（不重复扣减销售成本）。
 * - REFUND_ONLY 仅退款未退货：不增加库存，只冲回货款。
 * 累计退货数量/退款金额不得超过原单允许范围。
 */
import { getDb, inTx, nextNo } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { costCents, formatQty, toBaseQty, unitCostMilli, yuanToCents } from '../lib/units.js';
import { assertPerm, audit, getProductOrThrow, type AuthContext } from './common.js';
import { applyMove } from './stock.js';
import { createLossInternal } from './loss.js';
import { PAYMENT_METHODS } from './sales.js';
import { unitLabelOf } from './products.js';

export type ReturnType = 'RESALABLE' | 'SCRAP' | 'REFUND_ONLY';

export interface ReturnInput {
  saleItemId: string;
  type: ReturnType;
  qty?: number;
  unit?: string;
  amount?: number; // 元：本次冲回的货款
  reason?: string | null;
  reasonCode?: string;
}

export function createReturn(actor: AuthContext, salesOrderId: string, input: ReturnInput) {
  assertPerm(actor, 'sale.return');
  const db = getDb();
  const order = db
    .prepare('SELECT * FROM sales_orders WHERE id = ? AND merchant_id = ?')
    .get(salesOrderId, actor.merchantId) as
    | { id: string; status: string; order_no: string; sold_at: string }
    | undefined;
  if (!order) throw notFound('销售单不存在或不属于当前商户');
  if (order.status === 'VOID') throw conflict('销售单已撤销，不能再退货');
  const item = db
    .prepare(
      `SELECT si.*, pr.name AS product_name, pr.kind, pr.trade_unit FROM sale_items si
       JOIN products pr ON pr.id = si.product_id
       WHERE si.id = ? AND si.sales_order_id = ? AND EXISTS (SELECT 1 FROM sale_items x JOIN sales_orders o ON o.id = x.sales_order_id WHERE x.id = si.id AND o.merchant_id = ?)`
    )
    .get(input.saleItemId, salesOrderId, actor.merchantId) as
    | {
        id: string;
        product_id: string;
        qty_base: number;
        returned_qty_base: number;
        amount_cents: number;
        returned_amount_cents: number;
        cost_cents: number;
        returned_cost_cents: number;
        cost_missing: number;
        product_name: string;
        kind: string;
        trade_unit: string;
      }
    | undefined;
  if (!item) throw notFound('销售明细不存在或不属于当前商户');

  const type = input.type;
  if (!['RESALABLE', 'SCRAP', 'REFUND_ONLY'].includes(type)) throw bizError('退货类型不合法');

  const remainingQty = item.qty_base - item.returned_qty_base;
  const remainingAmount = item.amount_cents - item.returned_amount_cents;
  const amountCentsIn = yuanToCents(input.amount ?? 0);
  if (amountCentsIn < 0) throw bizError('冲回货款不能为负数');
  if (amountCentsIn > remainingAmount)
    throw bizError(
      `冲回货款超出可退范围：该明细最多还能退 ${(remainingAmount / 100).toFixed(2)} 元`
    );

  let qtyBase = 0;
  if (type !== 'REFUND_ONLY') {
    const unit = input.unit || item.trade_unit;
    qtyBase = toBaseQty(input.qty ?? 0, unit);
    if (qtyBase <= 0) throw bizError('退货数量必须大于 0');
    if (qtyBase > remainingQty)
      throw bizError(
        `退货数量超出可退范围：该明细剩余可退 ${formatQty(remainingQty, unit)} ${unitLabelOf(unit)}`
      );
    if (item.kind === 'PIECE' && !Number.isInteger(input.qty ?? 0))
      throw bizError(`计件商品「${item.product_name}」的退货数量必须是整数件`);
  }

  // 退货成本关联原销售记录的成本单价（不使用当前售价或当前成本）
  const origCostMilli = unitCostMilli(item.cost_cents, item.qty_base);
  const returnCost = item.cost_missing === 1 ? 0 : costCents(origCostMilli, qtyBase);
  const costMissing = item.cost_missing === 1;
  const createdAt = nowIso();

  let resultId = '';
  inTx(() => {
    const returnNo = nextNo(actor.merchantId, 'return', 'RT', new Date());
    let lossOrderId: string | null = null;

    if (type === 'RESALABLE') {
      applyMove({
        merchantId: actor.merchantId,
        productId: item.product_id,
        qtyBase,
        sourceType: 'RETURN_IN',
        sourceId: order.id,
        sourceNo: order.order_no,
        direction: 'IN',
        operatorId: actor.userId,
        unitCostMilli: origCostMilli,
        costMissing,
        reasonCode: 'RETURN_RESALABLE',
        note: `退货入库（原单 ${order.order_no}）`,
        createdAt,
      });
    } else if (type === 'SCRAP') {
      const loss = createLossInternal(actor, {
        source: 'RETURN_SCRAP',
        lossDate: new Date().toISOString().slice(0, 10),
        salesOrderId: order.id,
        items: [
          {
            productId: item.product_id,
            qtyBase,
            amountCents: returnCost,
            unitCostMilli: origCostMilli,
            costMissing,
            reasonCode: input.reasonCode ?? 'ROT',
            reasonNote: `退货不可再售，原单 ${order.order_no}`,
            affectsStock: false,
          },
        ],
        note: input.reason ?? '退货报废',
      });
      lossOrderId = loss.id;
    }

    const returnId = newId();
    db.prepare(
      `INSERT INTO sale_returns (id, merchant_id, return_no, sales_order_id, sale_item_id, type, qty_base,
        amount_cents, cost_cents, cost_missing, reason, loss_order_id, operator_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    ).run(
      returnId,
      actor.merchantId,
      returnNo,
      order.id,
      item.id,
      type,
      qtyBase,
      amountCentsIn,
      returnCost,
      costMissing ? 1 : 0,
      input.reason?.trim() || null,
      lossOrderId,
      actor.userId,
      createdAt
    );

    db.prepare(
      `UPDATE sale_items SET returned_qty_base = returned_qty_base + ?,
        returned_cost_cents = returned_cost_cents + ?, returned_amount_cents = returned_amount_cents + ?
       WHERE id = ?`
    ).run(qtyBase, type === 'REFUND_ONLY' ? 0 : returnCost, amountCentsIn, item.id);
    db.prepare(
      `UPDATE sales_orders SET returned_cost_cents = returned_cost_cents + ?,
        returned_amount_cents = returned_amount_cents + ? WHERE id = ?`
    ).run(type === 'REFUND_ONLY' ? 0 : returnCost, amountCentsIn, order.id);

    audit(
      actor,
      'sale.return',
      'sale_return',
      returnId,
      `登记退货 ${returnNo}（${typeLabel(type)}），数量 ${formatQty(qtyBase, item.trade_unit)} ${unitLabelOf(item.trade_unit)}，冲回货款 ${(amountCentsIn / 100).toFixed(2)} 元`
    );
    resultId = returnId;
  });

  return db.prepare('SELECT * FROM sale_returns WHERE id = ?').get(resultId);
}

export function typeLabel(t: string): string {
  return t === 'RESALABLE' ? '可再次销售' : t === 'SCRAP' ? '不可再次销售' : '仅退款未退货';
}

export interface RefundInput {
  amount: number; // 元
  method: string;
  reason?: string | null;
  saleReturnId?: string | null;
}

export function createRefund(actor: AuthContext, salesOrderId: string, input: RefundInput) {
  assertPerm(actor, 'refund.create');
  const db = getDb();
  const order = db
    .prepare('SELECT * FROM sales_orders WHERE id = ? AND merchant_id = ?')
    .get(salesOrderId, actor.merchantId) as
    | { id: string; status: string; order_no: string; receivable_cents: number; returned_amount_cents: number }
    | undefined;
  if (!order) throw notFound('销售单不存在或不属于当前商户');
  if (order.status === 'VOID') throw conflict('销售单已撤销，不能再退款');
  if (!PAYMENT_METHODS.includes(input.method as (typeof PAYMENT_METHODS)[number]))
    throw bizError(`退款方式不合法：${input.method}`);

  const amount = yuanToCents(input.amount);
  if (amount <= 0) throw bizError('退款金额必须大于 0');

  const paid = (
    db
      .prepare(
        "SELECT IFNULL(SUM(amount_cents), 0) AS c FROM payment_records WHERE merchant_id = ? AND ref_type = 'SALE' AND ref_id = ?"
      )
      .get(actor.merchantId, salesOrderId) as { c: number }
  ).c;
  const refunded = (
    db.prepare('SELECT IFNULL(SUM(amount_cents), 0) AS c FROM refunds WHERE sales_order_id = ?').get(salesOrderId) as {
      c: number;
    }
  ).c;
  const goodsRemaining = order.receivable_cents - order.returned_amount_cents;
  const paidRemaining = paid - refunded;
  const limit = paid > 0 ? Math.min(paidRemaining, goodsRemaining) : goodsRemaining;
  if (amount > limit)
    throw bizError(
      `退款金额超出可退范围：最多还能退 ${(Math.max(limit, 0) / 100).toFixed(2)} 元（实收 ${(paid / 100).toFixed(2)}，已退 ${(refunded / 100).toFixed(2)}，可退货款 ${(goodsRemaining / 100).toFixed(2)}）`
    );

  let refundId = '';
  inTx(() => {
    const refundNo = nextNo(actor.merchantId, 'refund', 'RF', new Date());
    refundId = newId();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO refunds (id, merchant_id, refund_no, sales_order_id, sale_return_id, amount_cents, method, reason, operator_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`
    ).run(
      refundId,
      actor.merchantId,
      refundNo,
      salesOrderId,
      input.saleReturnId ?? null,
      amount,
      input.method,
      input.reason?.trim() || null,
      actor.userId,
      ts
    );
    db.prepare(
      `INSERT INTO payment_records (id, merchant_id, ref_type, ref_id, amount_cents, method, paid_at, note, operator_id, created_at)
       VALUES (?,?, 'REFUND', ?,?,?,?,?,?,?)`
    ).run(newId(), actor.merchantId, refundId, amount, input.method, ts, input.reason?.trim() || null, actor.userId, ts);
    audit(
      actor,
      'sale.refund',
      'refund',
      refundId,
      `登记退款 ${refundNo}，${(amount / 100).toFixed(2)} 元（${input.method}）`
    );
  });
  return db.prepare('SELECT * FROM refunds WHERE id = ?').get(refundId);
}

export function getProductNameSafe(merchantId: string, productId: string): string {
  try {
    return getProductOrThrow(merchantId, productId).name;
  } catch {
    return productId;
  }
}
