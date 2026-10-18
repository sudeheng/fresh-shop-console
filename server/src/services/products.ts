import { getDb, inTx } from '../db/index.js';
import { bizError, conflict, notFound } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { factorOf, toBaseQty, yuanToCents, formatQty } from '../lib/units.js';
import { toCsv } from '../lib/csv.js';
import { audit, assertPerm, ctx, type AuthContext, type ProductRow } from './common.js';
import {
  PIECE_UNITS,
  UNIT_LABEL,
  WEIGHT_UNITS,
  baseUnitOf,
  normalizeUnit,
  type ProductKind,
  type UnitCode,
} from '../lib/units.js';

export interface ProductListQuery {
  keyword?: string;
  categoryId?: string;
  kind?: ProductKind;
  status?: 'ACTIVE' | 'INACTIVE';
  page?: number;
  pageSize?: number;
  sort?: 'name' | 'sku' | 'retail_price_cents' | 'created_at';
  order?: 'asc' | 'desc';
}

export interface ProductInput {
  name: string;
  sku: string;
  barcode?: string | null;
  categoryId?: string | null;
  kind: ProductKind;
  tradeUnit: UnitCode;
  allowedUnits: UnitCode[];
  retailPrice: number; // 元 / 计价单位
  alertQty: number;
  alertUnit: UnitCode;
  note?: string | null;
}

export function listProducts(merchantId: string, q: ProductListQuery) {
  const db = getDb();
  const where: string[] = ['p.merchant_id = ?'];
  const params: unknown[] = [merchantId];
  if (q.keyword) {
    where.push(`(p.name LIKE ? OR p.sku LIKE ? OR IFNULL(p.barcode, '') LIKE ?)`);
    const kw = `%${q.keyword}%`;
    params.push(kw, kw, kw);
  }
  if (q.categoryId) {
    where.push('p.category_id = ?');
    params.push(q.categoryId);
  }
  if (q.kind) {
    where.push('p.kind = ?');
    params.push(q.kind);
  }
  if (q.status) {
    where.push('p.status = ?');
    params.push(q.status);
  }
  const sortMap: Record<string, string> = {
    name: 'p.name',
    sku: 'p.sku',
    retail_price_cents: 'p.retail_price_cents',
    created_at: 'p.created_at',
  };
  const sortCol = sortMap[q.sort ?? 'created_at'] ?? 'p.created_at';
  const order = q.order === 'asc' ? 'ASC' : 'DESC';
  const page = Math.max(q.page ?? 1, 1);
  const pageSize = Math.min(Math.max(q.pageSize ?? 20, 1), 200);
  const offset = (page - 1) * pageSize;

  const rows = db
    .prepare(
      `SELECT p.*, c.name AS category_name,
              IFNULL(i.qty_base, 0) AS stock_qty_base,
              IFNULL(i.avg_cost_milli, 0) AS avg_cost_milli,
              IFNULL(i.cost_missing, 0) AS cost_missing
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory i ON i.product_id = p.id AND i.merchant_id = p.merchant_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${sortCol} ${order}, p.sku ASC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset);
  const total = (
    db
      .prepare(`SELECT COUNT(*) AS c FROM products p WHERE ${where.join(' AND ')}`)
      .get(...params) as { c: number }
  ).c;
  return { rows, total, page, pageSize };
}

export function getProduct(merchantId: string, id: string) {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT p.*, c.name AS category_name,
              IFNULL(i.qty_base, 0) AS stock_qty_base,
              IFNULL(i.avg_cost_milli, 0) AS avg_cost_milli
       FROM products p
       LEFT JOIN categories c ON c.id = p.category_id
       LEFT JOIN inventory i ON i.product_id = p.id AND i.merchant_id = p.merchant_id
       WHERE p.id = ? AND p.merchant_id = ?`
    )
    .get(id, merchantId);
  if (!row) throw notFound('商品不存在或不属于当前商户');
  return row;
}

function normalizeInput(input: ProductInput) {
  const kind = input.kind === 'PIECE' ? 'PIECE' : 'WEIGHT';
  const allowed = (input.allowedUnits ?? []).filter(Boolean);
  const valid = kind === 'PIECE' ? PIECE_UNITS : WEIGHT_UNITS;
  const allowedUnits = allowed.length
    ? allowed.filter((u) => valid.includes(u))
    : [input.tradeUnit ?? (kind === 'PIECE' ? 'PCS' : 'JIN')];
  if (allowedUnits.length === 0) throw bizError('至少需要一个允许的交易单位');
  const tradeUnit = allowedUnits.includes(input.tradeUnit)
    ? input.tradeUnit
    : (allowedUnits[0] as UnitCode);
  if (kind === 'PIECE' && !PIECE_UNITS.includes(tradeUnit)) throw bizError('计件商品的计价单位只能是「件」');
  if (kind === 'WEIGHT' && !WEIGHT_UNITS.includes(tradeUnit))
    throw bizError('称重商品的计价单位只能是「斤」或「公斤」');
  const alertBase = toBaseQty(input.alertQty ?? 0, input.alertUnit ?? tradeUnit);
  return {
    kind: kind as ProductKind,
    baseUnit: baseUnitOf(kind as ProductKind),
    tradeUnit,
    allowedUnits,
    retailPriceCents: yuanToCents(input.retailPrice ?? 0),
    alertBase,
  };
}

export function createProduct(actor: AuthContext, input: ProductInput): ProductRow {
  assertPerm(actor, 'product.create');
  const db = getDb();
  const norm = normalizeInput(input);
  const dup = db
    .prepare('SELECT id FROM products WHERE merchant_id = ? AND sku = ?')
    .get(actor.merchantId, input.sku.trim());
  if (dup) throw conflict(`内部编号「${input.sku}」已存在`);
  const id = newId();
  const ts = nowIso();
  inTx(() => {
    db.prepare(
      `INSERT INTO products (id, merchant_id, name, sku, barcode, category_id, kind, base_unit, trade_unit,
        allowed_units, retail_price_cents, alert_qty_base, status, note, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'ACTIVE', ?,?,?)`
    ).run(
      id,
      actor.merchantId,
      input.name.trim(),
      input.sku.trim(),
      input.barcode?.trim() || null,
      input.categoryId || null,
      norm.kind,
      norm.baseUnit,
      norm.tradeUnit,
      JSON.stringify(norm.allowedUnits),
      norm.retailPriceCents,
      norm.alertBase,
      input.note?.trim() || null,
      ts,
      ts
    );
    audit(actor, 'product.create', 'product', id, `新增商品 ${input.name}`);
  });
  return getProductRow(actor.merchantId, id);
}

function getProductRow(merchantId: string, id: string): ProductRow {
  const row = getDb()
    .prepare('SELECT * FROM products WHERE id = ? AND merchant_id = ?')
    .get(id, merchantId) as ProductRow | undefined;
  if (!row) throw notFound('商品不存在');
  return row;
}

export function updateProduct(actor: AuthContext, id: string, patch: Partial<ProductInput>): ProductRow {
  assertPerm(actor, 'product.update');
  const db = getDb();
  const exist = getProductRow(actor.merchantId, id);
  const merged: ProductInput = {
    name: patch.name ?? exist.name,
    sku: patch.sku ?? exist.sku,
    barcode: patch.barcode === undefined ? exist.barcode : patch.barcode,
    categoryId: patch.categoryId === undefined ? exist.category_id : patch.categoryId,
    kind: patch.kind ?? exist.kind,
    tradeUnit: (patch.tradeUnit ?? exist.trade_unit) as UnitCode,
    allowedUnits:
      patch.allowedUnits ?? (JSON.parse(exist.allowed_units) as UnitCode[]) ?? [exist.trade_unit as UnitCode],
    retailPrice: patch.retailPrice ?? exist.retail_price_cents / 100,
    alertQty: patch.alertQty ?? 0,
    alertUnit: patch.alertUnit ?? (exist.trade_unit as UnitCode),
    note: patch.note === undefined ? exist.note : patch.note,
  };
  if (patch.alertQty === undefined) merged.alertQty = 0;
  const norm = normalizeInput(merged);
  const dup = db
    .prepare('SELECT id FROM products WHERE merchant_id = ? AND sku = ? AND id != ?')
    .get(actor.merchantId, merged.sku.trim(), id);
  if (dup) throw conflict(`内部编号「${merged.sku}」已被其他商品使用`);
  inTx(() => {
    db.prepare(
      `UPDATE products SET name = ?, sku = ?, barcode = ?, category_id = ?, kind = ?, base_unit = ?,
        trade_unit = ?, allowed_units = ?, retail_price_cents = ?, alert_qty_base = ?, note = ?, updated_at = ?
       WHERE id = ? AND merchant_id = ?`
    ).run(
      merged.name.trim(),
      merged.sku.trim(),
      merged.barcode?.trim() || null,
      merged.categoryId || null,
      norm.kind,
      norm.baseUnit,
      norm.tradeUnit,
      JSON.stringify(norm.allowedUnits),
      norm.retailPriceCents,
      patch.alertQty !== undefined ? norm.alertBase : exist.alert_qty_base,
      merged.note?.trim() || null,
      nowIso(),
      id,
      actor.merchantId
    );
    audit(actor, 'product.update', 'product', id, `编辑商品 ${merged.name}`);
  });
  return getProductRow(actor.merchantId, id);
}

/** 已有业务记录的商品只能停用，不能删除，历史关联保留 */
export function setProductStatus(actor: AuthContext, id: string, status: 'ACTIVE' | 'INACTIVE') {
  assertPerm(actor, 'product.deactivate');
  const db = getDb();
  const exist = getProductRow(actor.merchantId, id);
  if (status === 'INACTIVE') {
    const usage = db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM sale_items WHERE product_id = ?) +
                (SELECT COUNT(*) FROM purchase_items WHERE product_id = ?) +
                (SELECT COUNT(*) FROM loss_items WHERE product_id = ?) AS c`
      )
      .get(id, id, id) as { c: number };
    if (usage.c > 0 && exist.status === 'ACTIVE') {
      // 允许停用，但记录说明：历史单据关联保留
      audit(actor, 'product.deactivate', 'product', id, `停用商品 ${exist.name}（历史单据保留 ${usage.c} 条关联）`);
    }
  }
  db.prepare('UPDATE products SET status = ?, updated_at = ? WHERE id = ? AND merchant_id = ?').run(
    status,
    nowIso(),
    id,
    actor.merchantId
  );
  audit(actor, status === 'INACTIVE' ? 'product.deactivate' : 'product.activate', 'product', id, `${status === 'INACTIVE' ? '停用' : '启用'}商品 ${exist.name}`);
  return getProductRow(actor.merchantId, id);
}

export function exportProductsCsv(merchantId: string, q: ProductListQuery): string {
  const { rows } = listProducts(merchantId, { ...q, page: 1, pageSize: 5000 });
  const headers = [
    '内部编号',
    '商品名称',
    '条码',
    '分类',
    '类型',
    '计价单位',
    '零售价(元/计价单位)',
    '库存预警值(计价单位)',
    '当前库存(计价单位)',
    '状态',
  ];
  const data = (rows as Record<string, unknown>[]).map((r) => {
    const unit = String(r.trade_unit);
    return [
      r.sku,
      r.name,
      r.barcode ?? '',
      r.category_name ?? '',
      r.kind === 'WEIGHT' ? '称重' : '计件',
      unitLabelOf(unit),
      (Number(r.retail_price_cents) / 100).toFixed(2),
      String(formatQty(Number(r.alert_qty_base), unit)),
      String(formatQty(Number(r.stock_qty_base ?? 0), unit)),
      r.status === 'ACTIVE' ? '启用' : '停用',
    ];
  });
  return toCsv(headers, data);
}

export function exportProductsTemplate(): string {
  return toCsv(
    ['内部编号*', '商品名称*', '条码', '分类', '类型*', '计价单位*', '零售价(元)*', '库存预警值', '预警单位', '备注'],
    [
      ['F001', '红富士苹果', '', '水果', '称重', '斤', '5.00', '20', '斤', '示例行，导入前请删除'],
      ['F002', '进口香蕉', '6900000000001', '水果', '称重', '公斤', '9.80', '5', '公斤', ''],
      ['B001', '矿泉水550ml', '', '饮料', '计件', '件', '2.00', '24', '件', ''],
    ]
  );
}

export function unitLabelOf(unit: string): string {
  return UNIT_LABEL[normalizeUnit(unit)] ?? unit;
}

export function factorOfUnit(unit: string): number {
  return factorOf(unit);
}

export type { AuthContext };
