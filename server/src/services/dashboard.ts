/**
 * 经营首页指标
 * 口径说明（前端同步展示，避免误解）：
 * - 销售额：区间内已确认销售单的成交金额（已扣除优惠）。
 * - 退货冲回：区间内退货/仅退款冲回的货款。
 * - 销售净额：销售额 - 退货冲回。
 * - 销售成本：区间内已售商品的结转成本（移动加权平均），已扣除退货冲回的成本。
 * - 销售毛利：销售净额 - 销售成本。
 * - 损耗成本：区间内报损 + 退货报废 + 盘点盘亏的成本，单独展示，不并入销售成本。
 * - 毛利减损耗：销售毛利 - 损耗成本，仅用于经营参考；未扣除租金、人工、水电等费用，**不是净利润**。
 * - 实收金额：人工登记的收款 - 退款，仅代表登记结果，不代表系统已核实支付渠道到账。
 */
import { getDb } from '../db/index.js';
import { dayRange } from './sales.js';

export interface DashboardResult {
  range: { from: string; to: string };
  sales: {
    grossAmountCents: number;
    discountCents: number;
    salesAmountCents: number;
    returnedAmountCents: number;
    netSalesCents: number;
    costCents: number;
    grossProfitCents: number;
    profitAfterLossCents: number;
    orderCount: number;
  };
  refund: { refundCents: number };
  payment: { paidCents: number; refundPaidCents: number; netPaidCents: number };
  loss: { amountCents: number; qtyBase: number; orderCount: number };
  stock: { valueCents: number; kinds: number; lowStockCount: number };
  dataQuality: { costMissing: boolean; costMissingCount: number };
  trend: { date: string; salesCents: number; profitCents: number; lossCents: number }[];
  lowStock: unknown[];
  todos: { key: string; label: string; count: number; link: string }[];
}

export function getDashboard(merchantId: string, from?: string, to?: string): DashboardResult {
  const db = getDb();
  const { fromIso, toIso } = dayRange(from, to);
  const rFrom = fromIso ?? new Date(new Date().setHours(0, 0, 0, 0)).toISOString();
  const rTo = toIso ?? new Date(new Date().setHours(23, 59, 59, 999)).toISOString();

  const salesRow = db
    .prepare(
      `SELECT
         IFNULL(SUM(s.subtotal_cents), 0) AS gross,
         IFNULL(SUM(s.discount_cents), 0) AS discount,
         IFNULL(SUM(s.receivable_cents), 0) AS sales,
         IFNULL(SUM(s.returned_amount_cents), 0) AS returned,
         IFNULL(SUM(s.cost_cents), 0) - IFNULL(SUM(s.returned_cost_cents), 0) AS cost,
         COUNT(DISTINCT s.id) AS orders
       FROM sales_orders s
       WHERE s.merchant_id = ? AND s.status = 'CONFIRMED' AND s.sold_at >= ? AND s.sold_at <= ?`
    )
    .get(merchantId, rFrom, rTo) as {
    gross: number;
    discount: number;
    sales: number;
    returned: number;
    cost: number;
    orders: number;
  };

  const refundRow = db
    .prepare(
      `SELECT IFNULL(SUM(r.amount_cents), 0) AS c FROM refunds r
       WHERE r.merchant_id = ? AND r.created_at >= ? AND r.created_at <= ?`
    )
    .get(merchantId, rFrom, rTo) as { c: number };

  const paidRow = db
    .prepare(
      `SELECT
         IFNULL(SUM(CASE WHEN p.ref_type = 'SALE' THEN p.amount_cents ELSE 0 END), 0) AS paid,
         IFNULL(SUM(CASE WHEN p.ref_type = 'REFUND' THEN p.amount_cents ELSE 0 END), 0) AS refund_paid
       FROM payment_records p WHERE p.merchant_id = ? AND p.paid_at >= ? AND p.paid_at <= ?`
    )
    .get(merchantId, rFrom, rTo) as { paid: number; refund_paid: number };

  const lossRow = db
    .prepare(
      `SELECT IFNULL(SUM(l.total_amount_cents), 0) AS amount, IFNULL(SUM(l.total_qty_base), 0) AS qty,
              COUNT(*) AS orders
       FROM loss_orders l WHERE l.merchant_id = ? AND l.status = 'CONFIRMED' AND l.loss_date >= ? AND l.loss_date <= ?`
    )
    .get(merchantId, rFrom, rTo) as { amount: number; qty: number; orders: number };

  const stockRow = db
    .prepare(
      `SELECT IFNULL(SUM(i.qty_base * i.avg_cost_milli), 0) AS raw, COUNT(*) AS kinds
       FROM inventory i WHERE i.merchant_id = ?`
    )
    .get(merchantId) as { raw: number; kinds: number };

  const missingRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM stock_ledger l
       WHERE l.merchant_id = ? AND l.cost_missing = 1 AND l.created_at >= ? AND l.created_at <= ?`
    )
    .get(merchantId, rFrom, rTo) as { c: number };

  const lowStock = db
    .prepare(
      `SELECT i.*, p.name, p.sku, p.trade_unit, p.kind, p.alert_qty_base, p.retail_price_cents
       FROM inventory i JOIN products p ON p.id = i.product_id
       WHERE i.merchant_id = ? AND p.status = 'ACTIVE' AND p.alert_qty_base > 0 AND i.qty_base <= p.alert_qty_base
       ORDER BY (CAST(i.qty_base AS REAL) / p.alert_qty_base) ASC
       LIMIT 10`
    )
    .all(merchantId);

  const lowStockCount = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM inventory i JOIN products p ON p.id = i.product_id
         WHERE i.merchant_id = ? AND p.status = 'ACTIVE' AND p.alert_qty_base > 0 AND i.qty_base <= p.alert_qty_base`
      )
      .get(merchantId) as { c: number }
  ).c;

  const draftPurchases = (
    db
      .prepare("SELECT COUNT(*) AS c FROM purchase_orders WHERE merchant_id = ? AND status = 'DRAFT'")
      .get(merchantId) as { c: number }
  ).c;
  const draftCounts = (
    db
      .prepare("SELECT COUNT(*) AS c FROM stock_counts WHERE merchant_id = ? AND status = 'DRAFT'")
      .get(merchantId) as { c: number }
  ).c;

  // 趋势：按天聚合销售净额、毛利、损耗
  const trendRows = db
    .prepare(
      `SELECT d,
              IFNULL(SUM(sales), 0) AS sales,
              IFNULL(SUM(profit), 0) AS profit
       FROM (
         SELECT date(s.sold_at, 'localtime') AS d,
                (s.receivable_cents - s.returned_amount_cents) AS sales,
                (s.receivable_cents - s.returned_amount_cents) - (s.cost_cents - s.returned_cost_cents) AS profit
         FROM sales_orders s
         WHERE s.merchant_id = ? AND s.status = 'CONFIRMED' AND s.sold_at >= ? AND s.sold_at <= ?
       ) GROUP BY d ORDER BY d ASC`
    )
    .all(merchantId, rFrom, rTo) as { d: string; sales: number; profit: number }[];

  const lossTrend = db
    .prepare(
      `SELECT substr(l.loss_date, 1, 10) AS d, IFNULL(SUM(l.total_amount_cents), 0) AS loss
       FROM loss_orders l
       WHERE l.merchant_id = ? AND l.status = 'CONFIRMED' AND l.loss_date >= ? AND l.loss_date <= ?
       GROUP BY d`
    )
    .all(merchantId, rFrom, rTo) as { d: string; loss: number }[];

  const lossMap = new Map(lossTrend.map((x) => [x.d, x.loss]));
  const trend = trendRows.map((t) => ({
    date: t.d,
    salesCents: t.sales,
    profitCents: t.profit,
    lossCents: lossMap.get(t.d) ?? 0,
  }));

  const netSales = salesRow.sales - salesRow.returned;
  const grossProfit = netSales - salesRow.cost;

  return {
    range: { from: from ?? String(rFrom).slice(0, 10), to: to ?? String(rTo).slice(0, 10) },
    sales: {
      grossAmountCents: salesRow.gross,
      discountCents: salesRow.discount,
      salesAmountCents: salesRow.sales,
      returnedAmountCents: salesRow.returned,
      netSalesCents: netSales,
      costCents: salesRow.cost,
      grossProfitCents: grossProfit,
      profitAfterLossCents: grossProfit - lossRow.amount,
      orderCount: salesRow.orders,
    },
    refund: { refundCents: refundRow.c },
    payment: {
      paidCents: paidRow.paid,
      refundPaidCents: paidRow.refund_paid,
      netPaidCents: paidRow.paid - paidRow.refund_paid,
    },
    loss: { amountCents: lossRow.amount, qtyBase: lossRow.qty, orderCount: lossRow.orders },
    stock: {
      valueCents: Math.round(stockRow.raw / 1000),
      kinds: stockRow.kinds,
      lowStockCount,
    },
    dataQuality: {
      costMissing: missingRow.c > 0,
      costMissingCount: missingRow.c,
    },
    trend,
    lowStock,
    todos: [
      { key: 'low_stock', label: '低库存商品，需要补货', count: lowStockCount, link: '/inventory?lowOnly=1' },
      { key: 'draft_purchase', label: '待确认收货的采购草稿', count: draftPurchases, link: '/purchases?status=DRAFT' },
      { key: 'draft_count', label: '待确认的盘点任务', count: draftCounts, link: '/inventory?tab=count' },
      {
        key: 'cost_missing',
        label: '成本数据不完整的流水（需补成本）',
        count: missingRow.c,
        link: '/reports?tab=loss',
      },
    ],
  };
}
