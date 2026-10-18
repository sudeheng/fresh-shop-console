/**
 * 导入导出
 * - 导入前逐行校验格式、单位和必填字段，任何一行有错就整体不写入（不产生部分生效的数据）。
 * - 同一个文件内容（按内容哈希判断）不会重复导入成功两次，避免重复创建数据。
 * - 期初库存会产生可追溯到导入任务的 OPENING 库存流水与批次。
 */
import { createHash } from 'node:crypto';
import { getDb, inTx } from '../db/index.js';
import { bizError, conflict } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { parseCsv, toCsv } from '../lib/csv.js';
import { toBaseQty, unitCostMilli, yuanToCents } from '../lib/units.js';
import { assertPerm, audit, type AuthContext } from './common.js';
import { applyMove } from './stock.js';
import { getInventoryRow } from './stock.js';

export interface RowError {
  row: number;
  column?: string;
  value?: string;
  message: string;
}

export interface ImportResult {
  status: 'SUCCESS' | 'FAILED';
  totalRows: number;
  successRows: number;
  failedRows: number;
  errors: RowError[];
  jobId?: string;
  message?: string;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function headerIndex(headers: string[], names: string[]): number {
  for (const n of names) {
    const i = headers.findIndex((h) => h.replace(/[*\s]/g, '') === n.replace(/[*\s]/g, ''));
    if (i >= 0) return i;
  }
  return -1;
}

function recordJob(
  merchantId: string,
  actor: AuthContext,
  type: string,
  fileName: string | undefined,
  hash: string,
  status: string,
  total: number,
  success: number,
  failed: number,
  errors: RowError[]
): string {
  const id = newId();
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO import_jobs (id, merchant_id, type, file_name, content_hash, status,
        total_rows, success_rows, failed_rows, report, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      id,
      merchantId,
      type,
      fileName ?? null,
      hash,
      status,
      total,
      success,
      failed,
      JSON.stringify(errors.slice(0, 500)),
      actor.userId,
      nowIso()
    );
  return id;
}

export function importProducts(actor: AuthContext, input: { fileName?: string; content: string }): ImportResult {
  assertPerm(actor, 'product.import');
  const db = getDb();
  const hash = sha256(input.content);
  const dup = db
    .prepare("SELECT id, created_at FROM import_jobs WHERE merchant_id = ? AND type = 'PRODUCT' AND content_hash = ? AND status = 'SUCCESS'")
    .get(actor.merchantId, hash) as { id: string; created_at: string } | undefined;
  if (dup) {
    throw conflict(
      `该文件内容已于 ${String(dup.created_at).slice(0, 10)} 成功导入过，为避免重复创建商品，未重复导入。请修改文件内容后再试，或直接在商品列表里编辑。`
    );
  }
  const rows = parseCsv(input.content);
  if (rows.length === 0) throw bizError('文件内容为空');
  const headers = rows[0].map((h) => h.trim());
  const idx = {
    sku: headerIndex(headers, ['内部编号', '内部编号*', 'sku']),
    name: headerIndex(headers, ['商品名称', '商品名称*', 'name']),
    barcode: headerIndex(headers, ['条码', 'barcode']),
    category: headerIndex(headers, ['分类', 'category']),
    kind: headerIndex(headers, ['类型', '类型*', 'kind']),
    unit: headerIndex(headers, ['计价单位', '计价单位*', 'unit']),
    price: headerIndex(headers, ['零售价(元)', '零售价(元)*', '零售价']),
    alert: headerIndex(headers, ['库存预警值', 'alert']),
    alertUnit: headerIndex(headers, ['预警单位']),
    note: headerIndex(headers, ['备注', 'note']),
  };
  if (idx.sku < 0 || idx.name < 0 || idx.kind < 0 || idx.unit < 0 || idx.price < 0)
    throw bizError('缺少必需列，请下载模板并按模板填写（必需：内部编号、商品名称、类型、计价单位、零售价）');

  const errors: RowError[] = [];
  const prepared: {
    sku: string;
    name: string;
    barcode: string | null;
    categoryId: string | null;
    kind: 'WEIGHT' | 'PIECE';
    tradeUnit: string;
    priceCents: number;
    alertBase: number;
    note: string | null;
  }[] = [];
  const seenSku = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const lineNo = i + 1;
    const cell = (ix: number) => (ix >= 0 ? (r[ix] ?? '').trim() : '');
    const sku = cell(idx.sku);
    const name = cell(idx.name);
    if (!sku) errors.push({ row: lineNo, column: '内部编号', message: '内部编号不能为空' });
    if (!name) errors.push({ row: lineNo, column: '商品名称', message: '商品名称不能为空' });
    const kindRaw = cell(idx.kind);
    const kind = kindRaw === '计件' || kindRaw.toUpperCase() === 'PIECE' ? 'PIECE' : kindRaw === '称重' || kindRaw.toUpperCase() === 'WEIGHT' ? 'WEIGHT' : '';
    if (!kind) errors.push({ row: lineNo, column: '类型', value: kindRaw, message: '类型只能填「称重」或「计件」' });
    const unitRaw = cell(idx.unit);
    const unit = unitRaw === '斤' ? 'JIN' : unitRaw === '公斤' ? 'KG' : unitRaw === '件' ? 'PCS' : '';
    if (!unit) errors.push({ row: lineNo, column: '计价单位', value: unitRaw, message: '计价单位只能填「斤」「公斤」或「件」' });
    if (kind === 'PIECE' && unit && unit !== 'PCS')
      errors.push({ row: lineNo, column: '计价单位', value: unitRaw, message: '计件商品的计价单位只能是「件」' });
    if (kind === 'WEIGHT' && unit && unit === 'PCS')
      errors.push({ row: lineNo, column: '计价单位', value: unitRaw, message: '称重商品的计价单位只能是「斤」或「公斤」' });
    const priceRaw = cell(idx.price);
    const priceNum = Number(priceRaw);
    if (priceRaw === '' || !Number.isFinite(priceNum) || priceNum < 0)
      errors.push({ row: lineNo, column: '零售价', value: priceRaw, message: '零售价必须是大于等于 0 的数字' });
    const alertRaw = cell(idx.alert);
    const alertNum = alertRaw === '' ? 0 : Number(alertRaw);
    if (alertRaw !== '' && (!Number.isFinite(alertNum) || alertNum < 0))
      errors.push({ row: lineNo, column: '库存预警值', value: alertRaw, message: '库存预警值必须是大于等于 0 的数字' });
    const alertUnitRaw = cell(idx.alertUnit);
    const alertUnit = alertUnitRaw === '斤' ? 'JIN' : alertUnitRaw === '公斤' ? 'KG' : alertUnitRaw === '件' ? 'PCS' : unit;
    if (sku && seenSku.has(sku))
      errors.push({ row: lineNo, column: '内部编号', value: sku, message: '文件内重复的内部编号' });
    if (sku) seenSku.add(sku);
    if (sku && db.prepare('SELECT id FROM products WHERE merchant_id = ? AND sku = ?').get(actor.merchantId, sku))
      errors.push({ row: lineNo, column: '内部编号', value: sku, message: '该内部编号已存在，请改用商品列表编辑' });
    if (errors.some((e) => e.row === lineNo)) continue;

    let categoryId: string | null = null;
    const catName = cell(idx.category);
    if (catName) {
      const cat = db
        .prepare('SELECT id FROM categories WHERE merchant_id = ? AND name = ?')
        .get(actor.merchantId, catName) as { id: string } | undefined;
      if (cat) categoryId = cat.id;
      else {
        categoryId = newId();
        db.prepare('INSERT INTO categories (id, merchant_id, name, sort_order, created_at) VALUES (?,?,?,0,?)').run(
          categoryId,
          actor.merchantId,
          catName,
          nowIso()
        );
      }
    }
    prepared.push({
      sku,
      name,
      barcode: cell(idx.barcode) || null,
      categoryId,
      kind: kind as 'WEIGHT' | 'PIECE',
      tradeUnit: unit,
      priceCents: yuanToCents(priceNum),
      alertBase: toBaseQty(alertNum, alertUnit || unit),
      note: cell(idx.note) || null,
    });
  }

  const total = rows.length - 1;
  if (errors.length > 0) {
    recordJob(actor.merchantId, actor, 'PRODUCT', input.fileName, hash, 'FAILED', total, 0, errors.length, errors);
    return { status: 'FAILED', totalRows: total, successRows: 0, failedRows: errors.length, errors };
  }

  inTx(() => {
    for (const p of prepared) {
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO products (id, merchant_id, name, sku, barcode, category_id, kind, base_unit, trade_unit,
          allowed_units, retail_price_cents, alert_qty_base, status, note, created_at, updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'ACTIVE', ?,?,?)`
      ).run(
        id,
        actor.merchantId,
        p.name,
        p.sku,
        p.barcode,
        p.categoryId,
        p.kind,
        p.kind === 'WEIGHT' ? 'G' : 'PCS',
        p.tradeUnit,
        JSON.stringify(p.kind === 'WEIGHT' ? ['JIN', 'KG'] : ['PCS']),
        p.priceCents,
        p.alertBase,
        p.note,
        ts,
        ts
      );
    }
  });
  const jobId = recordJob(actor.merchantId, actor, 'PRODUCT', input.fileName, hash, 'SUCCESS', total, prepared.length, 0, []);
  audit(actor, 'import.products', 'import_job', jobId, `导入商品 ${prepared.length} 条`);
  return { status: 'SUCCESS', totalRows: total, successRows: prepared.length, failedRows: 0, errors: [], jobId };
}

export function importOpeningStock(actor: AuthContext, input: { fileName?: string; content: string }): ImportResult {
  assertPerm(actor, 'product.import');
  const db = getDb();
  const hash = sha256(input.content);
  const dup = db
    .prepare("SELECT id, created_at FROM import_jobs WHERE merchant_id = ? AND type = 'OPENING_STOCK' AND content_hash = ? AND status = 'SUCCESS'")
    .get(actor.merchantId, hash) as { id: string; created_at: string } | undefined;
  if (dup) {
    throw conflict(
      `该文件内容已于 ${String(dup.created_at).slice(0, 10)} 成功导入过，期初库存不会重复累加。请修改文件内容后再试，或改用盘点调整库存。`
    );
  }
  const rows = parseCsv(input.content);
  if (rows.length === 0) throw bizError('文件内容为空');
  const headers = rows[0].map((h) => h.trim());
  const idx = {
    sku: headerIndex(headers, ['内部编号', '内部编号*', 'sku']),
    qty: headerIndex(headers, ['数量', '数量*', 'qty']),
    unit: headerIndex(headers, ['单位', '单位*', 'unit']),
    cost: headerIndex(headers, ['成本单价(元)', '成本单价', 'cost']),
    note: headerIndex(headers, ['备注', 'note']),
  };
  if (idx.sku < 0 || idx.qty < 0 || idx.unit < 0)
    throw bizError('缺少必需列，请下载模板并按模板填写（必需：内部编号、数量、单位）');

  const errors: RowError[] = [];
  const prepared: {
    productId: string;
    qtyBase: number;
    unit: string;
    costMilli: number;
    costMissing: boolean;
    note: string | null;
    name: string;
  }[] = [];
  const seen = new Set<string>();

  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const lineNo = i + 1;
    const cell = (ix: number) => (ix >= 0 ? (r[ix] ?? '').trim() : '');
    const sku = cell(idx.sku);
    const qtyRaw = cell(idx.qty);
    const unitRaw = cell(idx.unit);
    const costRaw = cell(idx.cost);
    if (!sku) errors.push({ row: lineNo, column: '内部编号', message: '内部编号不能为空' });
    const unit = unitRaw === '斤' ? 'JIN' : unitRaw === '公斤' ? 'KG' : unitRaw === '件' ? 'PCS' : '';
    if (!unit) errors.push({ row: lineNo, column: '单位', value: unitRaw, message: '单位只能填「斤」「公斤」或「件」' });
    const qtyNum = Number(qtyRaw);
    if (qtyRaw === '' || !Number.isFinite(qtyNum) || qtyNum <= 0)
      errors.push({ row: lineNo, column: '数量', value: qtyRaw, message: '数量必须是大于 0 的数字' });
    let costMilli = 0;
    let costMissing = false;
    if (costRaw === '') {
      costMissing = true;
    } else {
      const costNum = Number(costRaw);
      if (!Number.isFinite(costNum) || costNum < 0)
        errors.push({ row: lineNo, column: '成本单价', value: costRaw, message: '成本单价必须是大于等于 0 的数字（可留空，留空将标记为成本不完整）' });
      else if (unit) costMilli = unitCostMilli(yuanToCents(costNum), Math.round(1 * (unit === 'JIN' ? 500 : unit === 'KG' ? 1000 : 1)));
    }
    let product: { id: string; name: string; kind: string; trade_unit: string } | undefined;
    if (sku) {
      product = db
        .prepare('SELECT id, name, kind, trade_unit FROM products WHERE merchant_id = ? AND sku = ?')
        .get(actor.merchantId, sku) as { id: string; name: string; kind: string; trade_unit: string } | undefined;
      if (!product) errors.push({ row: lineNo, column: '内部编号', value: sku, message: '找不到该内部编号对应的商品，请先导入商品' });
      else if (unit === 'PCS' && product.kind !== 'PIECE')
        errors.push({ row: lineNo, column: '单位', value: unitRaw, message: `商品「${product.name}」是称重商品，单位不能用「件」` });
      else if (unit !== 'PCS' && product.kind !== 'WEIGHT')
        errors.push({ row: lineNo, column: '单位', value: unitRaw, message: `商品「${product.name}」是计件商品，单位只能用「件」` });
      else {
        const inv = getInventoryRow(actor.merchantId, product.id, true);
        if (inv.qty_base > 0)
          errors.push({ row: lineNo, column: '内部编号', value: sku, message: `商品「${product.name}」已有库存，期初库存只用于初始化，请改用盘点调整` });
      }
      if (seen.has(sku)) errors.push({ row: lineNo, column: '内部编号', value: sku, message: '文件内重复的内部编号' });
      seen.add(sku);
    }
    if (errors.some((e) => e.row === lineNo) || !product) continue;
    prepared.push({
      productId: product.id,
      qtyBase: toBaseQty(qtyNum, unit),
      unit,
      costMilli,
      costMissing,
      note: cell(idx.note) || null,
      name: product.name,
    });
  }

  const total = rows.length - 1;
  if (errors.length > 0) {
    recordJob(actor.merchantId, actor, 'OPENING_STOCK', input.fileName, hash, 'FAILED', total, 0, errors.length, errors);
    return { status: 'FAILED', totalRows: total, successRows: 0, failedRows: errors.length, errors };
  }

  const jobId = newId();
  inTx(() => {
    const ts = nowIso();
    for (const p of prepared) {
      const batchId = newId();
      db.prepare(
        `INSERT INTO batches (id, merchant_id, batch_no, product_id, purchase_order_id, supplier_id, supplier_name,
          received_at, initial_qty_base, remaining_qty_base, unit_cost_milli, cost_missing, note)
         VALUES (?,?,?,?,NULL,NULL,NULL,?,?,?,?,?,?)`
      ).run(
        batchId,
        actor.merchantId,
        `OPEN-${ts.slice(0, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        p.productId,
        ts,
        p.qtyBase,
        p.qtyBase,
        p.costMilli,
        p.costMissing ? 1 : 0,
        p.note ?? '期初库存初始化'
      );
      applyMove({
        merchantId: actor.merchantId,
        productId: p.productId,
        qtyBase: p.qtyBase,
        sourceType: 'OPENING',
        sourceId: jobId,
        sourceNo: '期初库存',
        direction: 'IN',
        operatorId: actor.userId,
        createdAt: ts,
        unitCostMilli: p.costMilli,
        costMissing: p.costMissing,
        batchId,
        note: p.note ?? '期初库存初始化',
      });
    }
  });
  recordJob(actor.merchantId, actor, 'OPENING_STOCK', input.fileName, hash, 'SUCCESS', total, prepared.length, 0, []);
  audit(actor, 'import.opening_stock', 'import_job', jobId, `导入期初库存 ${prepared.length} 条`);
  return { status: 'SUCCESS', totalRows: total, successRows: prepared.length, failedRows: 0, errors: [], jobId };
}

export function openingStockTemplate(): string {
  return toCsv(['内部编号*', '商品名称', '数量*', '单位*', '成本单价(元)', '备注'], [
    ['F001', '红富士苹果', '100', '斤', '3.00', '成本单价可留空，留空将标记为成本不完整'],
    ['F002', '进口香蕉', '20', '公斤', '5.50', ''],
    ['B001', '矿泉水550ml', '48', '件', '1.20', ''],
  ]);
}

export function listImports(merchantId: string, limit = 20) {
  return getDb()
    .prepare('SELECT * FROM import_jobs WHERE merchant_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(merchantId, limit);
}
