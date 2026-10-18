/**
 * 单位与精度口径（全系统统一，前端展示也走同一套换算规则）
 *
 * - 数量：系统内部一律以「最小单位」整数保存。
 *   称重商品最小单位 = 克（G）；计件商品最小单位 = 件（PCS）。
 *   换算：1 斤 = 500 克，1 公斤 = 1000 克，因此 1 公斤 = 2 斤。
 * - 金额：一律以「分」整数保存，不使用浮点做累加。
 * - 成本单价：以「毫分 / 最小单位」整数保存（1 分 = 1000 毫分）。
 *   因为称重商品折算到克后单价常常不足 1 分（如 3 元/斤 = 0.6 分/克），
 *   用毫分可以避免四舍五入把成本抹成 0。
 * - 舍入：金额一律 Math.round（对正数为四舍五入到分）。
 */

export const UNIT_TO_BASE: Record<string, number> = {
  G: 1,
  JIN: 500,
  KG: 1000,
  PCS: 1,
};

export const UNIT_LABEL: Record<string, string> = {
  G: '克',
  JIN: '斤',
  KG: '公斤',
  PCS: '件',
};

export type UnitCode = 'G' | 'JIN' | 'KG' | 'PCS';
export type ProductKind = 'WEIGHT' | 'PIECE';

export const WEIGHT_UNITS: UnitCode[] = ['JIN', 'KG'];
export const PIECE_UNITS: UnitCode[] = ['PCS'];

export function baseUnitOf(kind: ProductKind): UnitCode {
  return kind === 'WEIGHT' ? 'G' : 'PCS';
}

/** 兼容中文单位写法（斤 / 公斤 / 千克 / 件 / 个 / 克），统一转成内部单位码 */
export function normalizeUnit(unit: string): string {
  const key = String(unit ?? '').trim();
  const alias: Record<string, string> = {
    斤: 'JIN',
    公斤: 'KG',
    千克: 'KG',
    KG: 'KG',
    kg: 'KG',
    克: 'G',
    g: 'G',
    G: 'G',
    件: 'PCS',
    个: 'PCS',
    PCS: 'PCS',
    JIN: 'JIN',
  };
  return alias[key] ?? key.toUpperCase();
}

export function factorOf(unit: string): number {
  const f = UNIT_TO_BASE[normalizeUnit(unit)];
  if (!f) throw new Error(`未知单位：${unit}`);
  return f;
}

/** 用户录入数量 -> 最小单位整数 */
export function toBaseQty(value: number, unit: string): number {
  if (!Number.isFinite(value)) throw new Error('数量不是有效数字');
  const base = Math.round(value * factorOf(unit));
  return base;
}

/** 最小单位整数 -> 指定单位数值（用于展示） */
export function fromBaseQty(base: number, unit: string): number {
  return base / factorOf(unit);
}

/** 按「单价(分/计价单位) × 数量(最小单位)」计算金额（分） */
export function amountCents(unitPriceCents: number, priceUnit: string, qtyBase: number): number {
  return Math.round((unitPriceCents * qtyBase) / factorOf(priceUnit));
}

/** 金额(分) + 数量(最小单位) -> 成本单价(毫分/最小单位) */
export function unitCostMilli(amountCent: number, qtyBase: number): number {
  if (qtyBase <= 0) return 0;
  return Math.round((amountCent * 1000) / qtyBase);
}

/** 成本单价(毫分/最小单位) × 数量(最小单位) -> 金额(分) */
export function costCents(costMilli: number, qtyBase: number): number {
  return Math.round((costMilli * qtyBase) / 1000);
}

/** 分 -> 元（展示用，不做计算） */
export function centsToYuan(cents: number): number {
  return cents / 100;
}

/** 元 -> 分（解析用户输入，避免浮点误差：先按字符串处理） */
export function yuanToCents(yuan: number | string): number {
  const n = typeof yuan === 'number' ? yuan : Number(String(yuan).trim());
  if (!Number.isFinite(n)) throw new Error('金额不是有效数字');
  return Math.round(n * 100);
}

/** 展示用：最小单位数量按展示单位格式化（最多 3 位小数，去掉多余 0） */
export function formatQty(base: number, unit: string): string {
  const v = fromBaseQty(base, unit);
  const s = Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)));
  return s;
}

export function formatMoney(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return (cents / 100).toFixed(2);
}
