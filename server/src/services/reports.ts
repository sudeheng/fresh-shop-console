/** 报表：销售明细、损耗明细、商品销售汇总，均可追溯到原始单据 */
import { getDb } from '../db/index.js';
import { formatQty } from '../lib/units.js';
import { toCsv } from '../lib/csv.js';
import { dayRange } from './sales.js';
import { unitLabelOf } from './products.js';
import { LOSS_REASON_LABEL, sourceLabel } from './loss.js';

export interface ReportQuery {
  from?: string;
  to?: string;
  productId?: string;
  keyword?: string;
  page?: number;
  pageSize?: number;
}

export function salesDetail(merchantId: string, q: ReportQuery) {
  const db = getDb();
  const where = ['s.merchant_id = ?', "s.status = 'CONFIRMED'"];
  const params: unknown[] = [merchantId];
  const { fromIso, toIso } = dayRange(q.from, q.to);
  if (fromIso) {
    where.push('s.sold_at >= ?');
    params.push(fromIso);
  }
  if (toIso) {
    where.push('s.sold_at <= ?');
    params.push(toIso);
  }
  if (q.productId) {
    where.push('si.product_id = ?');
    params.push(q.productId);
  }
  if (q.keyword) {
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR s.order_no LIKE ?)');
    params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT s.id AS order_id, s.order_no, s.sold_at, s.status,
              si.id AS item_id, si.product_id, p.name AS product_name, p.sku, p.trade_unit, p.kind,
              si.qty_base, si.price_unit, si.unit_price_cents, si.subtotal_cents, si.discount_cents,
              si.amount_cents, si.cost_cents, si.cost_missing,
              si.returned_qty_base, si.returned_cost_cents, si.returned_amount_cents,
              u.display_name AS operator_name
       FROM sale_items si
       JOIN sales_orders s ON s.id = si.sales_order_id
       JOIN products p ON p.id = si.product_id
       LEFT JOIN users u ON u.id = s.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY s.sold_at DESC, si.sort_order ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM sale_items si
         JOIN sales_orders s ON s.id = si.sales_order_id
         JOIN products p ON p.id = si.product_id
         WHERE ${where.join(' AND ')}`
      )
      .get(...params) as { c: number }
  ).c;
  const agg = db
    .prepare(
      `SELECT IFNULL(SUM(si.amount_cents), 0) AS amount,
              IFNULL(SUM(si.discount_cents), 0) AS discount,
              IFNULL(SUM(si.cost_cents - si.returned_cost_cents), 0) AS cost,
              IFNULL(SUM(si.amount_cents - si.returned_amount_cents), 0) AS net_amount,
              IFNULL(SUM(si.qty_base - si.returned_qty_base), 0) AS qty
       FROM sale_items si
       JOIN sales_orders s ON s.id = si.sales_order_id
       JOIN products p ON p.id = si.product_id
       WHERE ${where.join(' AND ')}`
    )
    .get(...params) as { amount: number; discount: number; cost: number; net_amount: number; qty: number };
  return { rows, total, page, pageSize, agg };
}

export function lossDetail(merchantId: string, q: ReportQuery) {
  const db = getDb();
  const where = ['l.merchant_id = ?', "l.status = 'CONFIRMED'"];
  const params: unknown[] = [merchantId];
  const { fromIso, toIso } = dayRange(q.from, q.to);
  if (fromIso) {
    where.push('l.loss_date >= ?');
    params.push(fromIso);
  }
  if (toIso) {
    where.push('l.loss_date <= ?');
    params.push(toIso);
  }
  if (q.productId) {
    where.push('li.product_id = ?');
    params.push(q.productId);
  }
  if (q.keyword) {
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR l.loss_no LIKE ?)');
    params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT l.id AS loss_id, l.loss_no, l.loss_date, l.source, l.status, l.note AS order_note,
              li.id AS item_id, li.product_id, p.name AS product_name, p.sku, p.trade_unit, p.kind,
              li.qty_base, li.unit_cost_milli, li.amount_cents, li.cost_missing, li.reason_code, li.reason_note,
              u.display_name AS operator_name
       FROM loss_items li
       JOIN loss_orders l ON l.id = li.loss_order_id
       JOIN products p ON p.id = li.product_id
       LEFT JOIN users u ON u.id = l.created_by
       WHERE ${where.join(' AND ')}
       ORDER BY l.loss_date DESC, li.sort_order ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM loss_items li
         JOIN loss_orders l ON l.id = li.loss_order_id
         JOIN products p ON p.id = li.product_id
         WHERE ${where.join(' AND ')}`
      )
      .get(...params) as { c: number }
  ).c;
  const agg = db
    .prepare(
      `SELECT IFNULL(SUM(li.amount_cents), 0) AS amount, IFNULL(SUM(li.qty_base), 0) AS qty
       FROM loss_items li
       JOIN loss_orders l ON l.id = li.loss_order_id
       JOIN products p ON p.id = li.product_id
       WHERE ${where.join(' AND ')}`
    )
    .get(...params) as { amount: number; qty: number };
  return { rows, total, page, pageSize, agg };
}

export function productSummary(merchantId: string, q: ReportQuery) {
  const db = getDb();
  const where = ['s.merchant_id = ?', "s.status = 'CONFIRMED'"];
  const params: unknown[] = [merchantId];
  const { fromIso, toIso } = dayRange(q.from, q.to);
  if (fromIso) {
    where.push('s.sold_at >= ?');
    params.push(fromIso);
  }
  if (toIso) {
    where.push('s.sold_at <= ?');
    params.push(toIso);
  }
  if (q.productId) {
    where.push('si.product_id = ?');
    params.push(q.productId);
  }
  const rows = db
    .prepare(
      `SELECT si.product_id, p.name AS product_name, p.sku, p.trade_unit, p.kind,
              SUM(si.qty_base) AS qty_base,
              SUM(si.amount_cents) AS amount_cents,
              SUM(si.discount_cents) AS discount_cents,
              SUM(si.cost_cents - si.returned_cost_cents) AS cost_cents,
              SUM(si.amount_cents - si.returned_amount_cents) AS net_amount_cents,
              SUM(si.returned_qty_base) AS returned_qty_base
       FROM sale_items si
       JOIN sales_orders s ON s.id = si.sales_order_id
       JOIN products p ON p.id = si.product_id
       WHERE ${where.join(' AND ')}
       GROUP BY si.product_id
       ORDER BY net_amount_cents DESC`
    )
    .all(...params);
  return { rows };
}

export function exportSalesDetailCsv(merchantId: string, q: ReportQuery): string {
  const { rows } = salesDetail(merchantId, { ...q, page: 1, pageSize: 10000 });
  const data = (rows as Record<string, unknown>[]).map((r) => {
    const unit = String(r.price_unit ?? r.trade_unit);
    const netAmount = Number(r.amount_cents) - Number(r.returned_amount_cents);
    const netCost = Number(r.cost_cents) - Number(r.returned_cost_cents);
    return [
      r.order_no,
      String(r.sold_at).slice(0, 19).replace('T', ' '),
      r.product_name,
      formatQty(Number(r.qty_base), unit),
      unitLabelOf(unit),
      (Number(r.unit_price_cents) / 100).toFixed(2),
      (Number(r.subtotal_cents) / 100).toFixed(2),
      (Number(r.discount_cents) / 100).toFixed(2),
      (Number(r.amount_cents) / 100).toFixed(2),
      (Number(r.returned_qty_base) > 0 ? formatQty(Number(r.returned_qty_base), unit) : '0'),
      (netAmount / 100).toFixed(2),
      (netCost / 100).toFixed(2),
      ((netAmount - netCost) / 100).toFixed(2),
      r.cost_missing ? '成本不完整' : '',
      r.operator_name ?? '',
    ];
  });
  return toCsv(
    ['销售单号', '时间', '商品', '数量', '单位', '单价(元)', '小计(元)', '优惠(元)', '金额(元)', '退货数量', '净销售额(元)', '销售成本(元)', '毛利(元)', '数据质量', '操作人'],
    data
  );
}

export function exportLossDetailCsv(merchantId: string, q: ReportQuery): string {
  const { rows } = lossDetail(merchantId, { ...q, page: 1, pageSize: 10000 });
  const data = (rows as Record<string, unknown>[]).map((r) => {
    const unit = String(r.trade_unit);
    return [
      r.loss_no,
      String(r.loss_date).slice(0, 10),
      sourceLabel(String(r.source)),
      r.product_name,
      formatQty(Number(r.qty_base), unit),
      unitLabelOf(unit),
      LOSS_REASON_LABEL[String(r.reason_code)] ?? String(r.reason_code),
      (Number(r.amount_cents) / 100).toFixed(2),
      r.cost_missing ? '成本不完整' : '',
      r.operator_name ?? '',
    ];
  });
  return toCsv(['报损单号', '日期', '来源', '商品', '数量', '单位', '原因', '损耗成本(元)', '数据质量', '操作人'], data);
}
