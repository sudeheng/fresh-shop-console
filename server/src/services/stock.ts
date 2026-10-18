/**
 * 库存引擎：所有库存变化都必须经过这里，保证
 * 1) 单据生效与库存更新在同一个事务里，失败整体回滚；
 * 2) 出库前先校验可用库存，默认不允许负库存；
 * 3) 每一笔变化都写入 stock_ledger，可追溯到来源单据、操作人与时间；
 * 4) 成本采用「移动加权平均」，批次只用于到货追溯与剩余量展示。
 */
import { getDb } from '../db/index.js';
import { env } from '../env.js';
import { bizError } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { UNIT_LABEL, costCents, formatQty, normalizeUnit, unitCostMilli } from '../lib/units.js';

export interface InventoryRow {
  merchant_id: string;
  product_id: string;
  qty_base: number;
  avg_cost_milli: number;
  cost_missing: number;
  updated_at: string;
}

export function getInventoryRow(merchantId: string, productId: string, create = false): InventoryRow {
  const db = getDb();
  let row = db
    .prepare('SELECT * FROM inventory WHERE merchant_id = ? AND product_id = ?')
    .get(merchantId, productId) as InventoryRow | undefined;
  if (!row && create) {
    db.prepare(
      `INSERT INTO inventory (merchant_id, product_id, qty_base, avg_cost_milli, cost_missing, updated_at)
       VALUES (?, ?, 0, 0, 0, ?)`
    ).run(merchantId, productId, nowIso());
    row = db
      .prepare('SELECT * FROM inventory WHERE merchant_id = ? AND product_id = ?')
      .get(merchantId, productId) as InventoryRow;
  }
  if (!row) throw bizError('库存记录不存在');
  return row;
}

interface Allocation {
  batchId: string | null;
  qty: number;
}

/** 按先进先出（到货时间从早到晚）占用批次剩余量；不足部分归到「无批次」 */
export function fifoAllocations(merchantId: string, productId: string, qtyBase: number): Allocation[] {
  const db = getDb();
  const batches = db
    .prepare(
      `SELECT id, remaining_qty_base FROM batches
       WHERE merchant_id = ? AND product_id = ? AND remaining_qty_base > 0
       ORDER BY received_at ASC, rowid ASC`
    )
    .all(merchantId, productId) as { id: string; remaining_qty_base: number }[];
  const out: Allocation[] = [];
  let left = qtyBase;
  for (const b of batches) {
    if (left <= 0) break;
    const take = Math.min(b.remaining_qty_base, left);
    out.push({ batchId: b.id, qty: take });
    left -= take;
  }
  if (left > 0) out.push({ batchId: null, qty: left });
  return out;
}

export interface MoveInput {
  merchantId: string;
  productId: string;
  qtyBase: number;
  sourceType: 'PURCHASE' | 'SALE' | 'RETURN_IN' | 'LOSS' | 'COUNT' | 'OPENING' | 'VOID';
  sourceId: string | null;
  sourceNo: string | null;
  direction: 'IN' | 'OUT';
  reasonCode?: string | null;
  note?: string | null;
  operatorId: string;
  createdAt?: string;
  /** 入库时指定成本单价（毫分/最小单位）；不指定时用库存加权平均 */
  unitCostMilli?: number;
  /** 明确标记成本数据缺失（不默认按 0 处理） */
  costMissing?: boolean;
  /** 入库时归属的批次 */
  batchId?: string | null;
  /** 出库时指定批次占用（默认 FIFO） */
  allocations?: Allocation[];
}

export interface MoveResult {
  amountCents: number;
  balanceAfter: number;
  costMissing: boolean;
  unitCostMilli: number;
}

function writeLedger(input: {
  merchantId: string;
  productId: string;
  batchId: string | null;
  sourceType: string;
  sourceId: string | null;
  sourceNo: string | null;
  direction: 'IN' | 'OUT';
  qtyDelta: number;
  balanceAfter: number;
  unitCostMilli: number;
  amountCents: number;
  costMissing: boolean;
  reasonCode: string | null;
  note: string | null;
  operatorId: string;
  createdAt: string;
}): void {
  getDb()
    .prepare(
      `INSERT INTO stock_ledger
       (id, merchant_id, product_id, batch_id, source_type, source_id, source_no, direction,
        qty_delta_base, balance_after_base, unit_cost_milli, amount_cents, cost_missing,
        reason_code, note, operator_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      newId(),
      input.merchantId,
      input.productId,
      input.batchId,
      input.sourceType,
      input.sourceId,
      input.sourceNo,
      input.direction,
      input.qtyDelta,
      input.balanceAfter,
      input.unitCostMilli,
      input.amountCents,
      input.costMissing ? 1 : 0,
      input.reasonCode,
      input.note,
      input.operatorId,
      input.createdAt
    );
}

/** 把总金额按数量分摊到各行，余数补到最后一笔，避免四舍五入造成账目漂移 */
function splitAmount(total: number, allocs: Allocation[]): number[] {
  if (allocs.length <= 1) return [total];
  const sumQty = allocs.reduce((s, a) => s + a.qty, 0);
  const parts: number[] = [];
  let acc = 0;
  for (let i = 0; i < allocs.length; i += 1) {
    if (i === allocs.length - 1) {
      parts.push(total - acc);
    } else {
      const v = sumQty > 0 ? Math.round((total * allocs[i].qty) / sumQty) : 0;
      parts.push(v);
      acc += v;
    }
  }
  return parts;
}

export function applyMove(input: MoveInput): MoveResult {
  const db = getDb();
  const product = db
    .prepare('SELECT name, trade_unit, kind FROM products WHERE id = ? AND merchant_id = ?')
    .get(input.productId, input.merchantId) as
    | { name: string; trade_unit: string; kind: string }
    | undefined;
  if (!product) throw bizError('商品不存在或不属于当前商户');
  if (input.qtyBase <= 0) throw bizError('数量必须大于 0');

  const inv = getInventoryRow(input.merchantId, input.productId, true);
  const createdAt = input.createdAt ?? nowIso();
  const unit = product.trade_unit;

  if (input.direction === 'IN') {
    const costMissing = input.costMissing === true || (input.unitCostMilli === undefined && false);
    const costMilli = input.unitCostMilli ?? inv.avg_cost_milli;
    const missing = costMissing || (input.unitCostMilli === undefined ? false : costMilli <= 0 && input.costMissing === true);
    const amount = missing ? 0 : costCents(costMilli, input.qtyBase);
    const newQty = inv.qty_base + input.qtyBase;
    let newAvg = inv.avg_cost_milli;
    let newMissing = inv.cost_missing === 1;
    if (!missing) {
      newAvg =
        newQty > 0
          ? Math.round((inv.qty_base * inv.avg_cost_milli + input.qtyBase * costMilli) / newQty)
          : costMilli;
      newMissing = false;
    } else if (inv.qty_base === 0) {
      newAvg = 0;
      newMissing = true;
    }
    db.prepare(
      'UPDATE inventory SET qty_base = ?, avg_cost_milli = ?, cost_missing = ?, updated_at = ? WHERE merchant_id = ? AND product_id = ?'
    ).run(newQty, newAvg, newMissing ? 1 : 0, createdAt, input.merchantId, input.productId);
    writeLedger({
      merchantId: input.merchantId,
      productId: input.productId,
      batchId: input.batchId ?? null,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceNo: input.sourceNo,
      direction: 'IN',
      qtyDelta: input.qtyBase,
      balanceAfter: newQty,
      unitCostMilli: missing ? 0 : costMilli,
      amountCents: amount,
      costMissing: missing,
      reasonCode: input.reasonCode ?? null,
      note: input.note ?? null,
      operatorId: input.operatorId,
      createdAt,
    });
    return { amountCents: amount, balanceAfter: newQty, costMissing: missing, unitCostMilli: costMilli };
  }

  // ---- 出库 ----
  if (inv.qty_base < input.qtyBase && !env.ALLOW_NEGATIVE_STOCK) {
    throw bizError(
      `库存不足：${product.name} 当前可用 ${formatQty(inv.qty_base, unit)} ${unitLabel(unit)}，本次需要 ${formatQty(
        input.qtyBase,
        unit
      )} ${unitLabel(unit)}`,
      'INSUFFICIENT_STOCK',
      {
        productId: input.productId,
        available: inv.qty_base,
        required: input.qtyBase,
      }
    );
  }
  const costMilli = input.unitCostMilli ?? inv.avg_cost_milli;
  const missing = input.costMissing === true || (costMilli <= 0 && (inv.cost_missing === 1 || inv.qty_base <= 0));
  const totalAmount = missing ? 0 : costCents(costMilli, input.qtyBase);
  const allocs = input.allocations ?? fifoAllocations(input.merchantId, input.productId, input.qtyBase);
  const amounts = splitAmount(totalAmount, allocs);
  const newQty = inv.qty_base - input.qtyBase;
  db.prepare(
    'UPDATE inventory SET qty_base = ?, updated_at = ? WHERE merchant_id = ? AND product_id = ?'
  ).run(newQty, createdAt, input.merchantId, input.productId);

  let balance = inv.qty_base;
  allocs.forEach((a, i) => {
    balance -= a.qty;
    writeLedger({
      merchantId: input.merchantId,
      productId: input.productId,
      batchId: a.batchId,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      sourceNo: input.sourceNo,
      direction: 'OUT',
      qtyDelta: -a.qty,
      balanceAfter: balance,
      unitCostMilli: missing ? 0 : costMilli,
      amountCents: missing ? 0 : amounts[i],
      costMissing: missing,
      reasonCode: input.reasonCode ?? null,
      note: input.note ?? null,
      operatorId: input.operatorId,
      createdAt,
    });
    if (a.batchId) {
      db.prepare(
        'UPDATE batches SET remaining_qty_base = MAX(0, remaining_qty_base - ?) WHERE id = ? AND merchant_id = ?'
      ).run(a.qty, a.batchId, input.merchantId);
    }
  });

  return { amountCents: totalAmount, balanceAfter: newQty, costMissing: missing, unitCostMilli: costMilli };
}

export function unitLabel(unit: string): string {
  return UNIT_LABEL[normalizeUnit(unit)] ?? unit;
}

/** 由数量 + 金额反推成本单价，供采购/期初入库使用 */
export function costMilliFromAmount(amountCents: number, qtyBase: number): number {
  return unitCostMilli(amountCents, qtyBase);
}
