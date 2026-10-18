/** 库存查询：当前库存、库存流水、到货批次、低库存提醒 */
import { getDb } from '../db/index.js';
import { costCents, formatQty } from '../lib/units.js';
import { toCsv } from '../lib/csv.js';
import { dayRange } from './sales.js';
import { unitLabelOf } from './products.js';

export interface InventoryQuery {
  keyword?: string;
  categoryId?: string;
  lowOnly?: boolean;
  page?: number;
  pageSize?: number;
  sort?: 'qty' | 'value' | 'name';
  order?: 'asc' | 'desc';
}

export function listInventory(merchantId: string, q: InventoryQuery) {
  const db = getDb();
  const where = ['i.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.keyword) {
    where.push(`(p.name LIKE ? OR p.sku LIKE ? OR IFNULL(p.barcode, '') LIKE ?)`);
    params.push(`%${q.keyword}%`, `%${q.keyword}%`, `%${q.keyword}%`);
  }
  if (q.categoryId) {
    where.push('p.category_id = ?');
    params.push(q.categoryId);
  }
  if (q.lowOnly) where.push('p.alert_qty_base > 0 AND i.qty_base <= p.alert_qty_base');
  const sortMap: Record<string, string> = {
    qty: 'i.qty_base',
    value: 'i.qty_base * i.avg_cost_milli',
    name: 'p.name',
  };
  const sortCol = sortMap[q.sort ?? 'name'] ?? 'p.name';
  const order = q.order === 'desc' ? 'DESC' : 'ASC';
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT i.*, p.name, p.sku, p.barcode, p.kind, p.trade_unit, p.base_unit, p.alert_qty_base, p.status,
              p.retail_price_cents, c.name AS category_name,
              (SELECT IFNULL(MIN(b.received_at), '') FROM batches b WHERE b.merchant_id = i.merchant_id AND b.product_id = i.product_id AND b.remaining_qty_base > 0) AS earliest_batch_at
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${sortCol} ${order}, p.name ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM inventory i JOIN products p ON p.id = i.product_id WHERE ${where.join(' AND ')}`
      )
      .get(...params) as { c: number }
  ).c;
  const summary = db
    .prepare(
      `SELECT IFNULL(SUM(i.qty_base * i.avg_cost_milli), 0) / 1000.0 AS value_cents,
              COUNT(*) AS kinds
       FROM inventory i JOIN products p ON p.id = i.product_id WHERE i.merchant_id = ?`
    )
    .get(merchantId) as { value_cents: number; kinds: number };
  return { rows, total, page, pageSize, summary };
}

export function lowStockList(merchantId: string, limit = 10) {
  const db = getDb();
  return db
    .prepare(
      `SELECT i.*, p.name, p.sku, p.trade_unit, p.kind, p.alert_qty_base, p.status, c.name AS category_name
       FROM inventory i JOIN products p ON p.id = i.product_id
       LEFT JOIN categories c ON c.id = p.category_id
       WHERE i.merchant_id = ? AND p.status = 'ACTIVE' AND p.alert_qty_base > 0 AND i.qty_base <= p.alert_qty_base
       ORDER BY (CAST(i.qty_base AS REAL) / p.alert_qty_base) ASC, p.name ASC
       LIMIT ?`
    )
    .all(merchantId, limit);
}

export function listLedger(
  merchantId: string,
  q: { productId?: string; sourceType?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}
) {
  const db = getDb();
  const where = ['l.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.productId) {
    where.push('l.product_id = ?');
    params.push(q.productId);
  }
  if (q.sourceType) {
    where.push('l.source_type = ?');
    params.push(q.sourceType);
  }
  const { fromIso, toIso } = dayRange(q.from, q.to);
  if (fromIso) {
    where.push('l.created_at >= ?');
    params.push(fromIso);
  }
  if (toIso) {
    where.push('l.created_at <= ?');
    params.push(toIso);
  }
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT l.*, p.name AS product_name, p.trade_unit, p.kind, u.display_name AS operator_name, b.batch_no
       FROM stock_ledger l
       JOIN products p ON p.id = l.product_id
       LEFT JOIN users u ON u.id = l.operator_id
       LEFT JOIN batches b ON b.id = l.batch_id
       WHERE ${where.join(' AND ')}
       ORDER BY l.created_at DESC, l.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM stock_ledger l WHERE ${where.join(' AND ')}`).get(...params) as {
      c: number;
    }
  ).c;
  return { rows, total, page, pageSize };
}

export function listBatches(
  merchantId: string,
  q: { productId?: string; onlyRemaining?: boolean; page?: number; pageSize?: number } = {}
) {
  const db = getDb();
  const where = ['b.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.productId) {
    where.push('b.product_id = ?');
    params.push(q.productId);
  }
  if (q.onlyRemaining) where.push('b.remaining_qty_base > 0');
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const rows = db
    .prepare(
      `SELECT b.*, p.name AS product_name, p.trade_unit, p.kind, po.order_no AS purchase_no
       FROM batches b JOIN products p ON p.id = b.product_id
       LEFT JOIN purchase_orders po ON po.id = b.purchase_order_id
       WHERE ${where.join(' AND ')}
       ORDER BY b.received_at DESC, b.rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize);
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM batches b WHERE ${where.join(' AND ')}`).get(...params) as {
      c: number;
    }
  ).c;
  return { rows, total, page, pageSize };
}

export function exportInventoryCsv(merchantId: string, q: InventoryQuery): string {
  const { rows } = listInventory(merchantId, { ...q, page: 1, pageSize: 5000 });
  const data = (rows as Record<string, unknown>[]).map((r) => {
    const unit = String(r.trade_unit);
    return [
      r.sku,
      r.name,
      r.category_name ?? '',
      r.kind === 'WEIGHT' ? '称重' : '计件',
      formatQty(Number(r.qty_base), unit),
      unitLabelOf(unit),
      formatQty(Number(r.alert_qty_base), unit),
      (Number(r.avg_cost_milli) / 100000).toFixed(2),
      (costCents(Number(r.avg_cost_milli), Number(r.qty_base)) / 100).toFixed(2),
      (Number(r.retail_price_cents) / 100).toFixed(2),
      r.status === 'ACTIVE' ? '启用' : '停用',
    ];
  });
  return toCsv(
    ['内部编号', '商品名称', '分类', '类型', '当前库存', '单位', '预警值', '成本单价(元)', '账面成本(元)', '零售价(元/单位)', '状态'],
    data
  );
}

export function exportLedgerCsv(merchantId: string, q: Parameters<typeof listLedger>[1]): string {
  const { rows } = listLedger(merchantId, { ...q, page: 1, pageSize: 5000 });
  const data = (rows as Record<string, unknown>[]).map((r) => {
    const unit = String(r.trade_unit);
    return [
      String(r.created_at).slice(0, 19).replace('T', ' '),
      r.source_no ?? '',
      sourceTypeLabel(String(r.source_type)),
      r.product_name,
      r.direction === 'IN' ? '入库' : '出库',
      formatQty(Math.abs(Number(r.qty_delta_base)), unit),
      unitLabelOf(unit),
      formatQty(Number(r.balance_after_base), unit),
      (Number(r.amount_cents) / 100).toFixed(2),
      r.reason_code ?? '',
      r.batch_no ?? '',
      r.operator_name ?? '',
    ];
  });
  return toCsv(
    ['时间', '来源单号', '来源类型', '商品', '方向', '数量', '单位', '变更后库存', '金额(元)', '原因', '批次', '操作人'],
    data
  );
}

export function sourceTypeLabel(t: string): string {
  const map: Record<string, string> = {
    PURCHASE: '采购收货',
    SALE: '销售出库',
    RETURN_IN: '退货入库',
    LOSS: '报损出库',
    COUNT: '盘点调整',
    OPENING: '期初库存',
    VOID: '撤销冲正',
  };
  return map[t] ?? t;
}
