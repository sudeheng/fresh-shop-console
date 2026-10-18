/** 与后端保持一致的单位与精度口径：数量以最小单位（克/件）存储，金额以分存储 */
export const UNIT_FACTOR: Record<string, number> = { G: 1, JIN: 500, KG: 1000, PCS: 1 };
export const UNIT_LABEL: Record<string, string> = { G: '克', JIN: '斤', KG: '公斤', PCS: '件' };

export function unitLabel(unit?: string | null): string {
  return UNIT_LABEL[String(unit ?? '').toUpperCase()] ?? String(unit ?? '');
}

export function unitFactor(unit: string): number {
  return UNIT_FACTOR[String(unit ?? '').toUpperCase()] ?? 1;
}

export function fromBase(base: number | null | undefined, unit: string): number {
  if (base === null || base === undefined) return 0;
  return base / unitFactor(unit);
}

export function toBase(value: number, unit: string): number {
  return Math.round(value * unitFactor(unit));
}

/** 展示用数量（去掉多余小数） */
export function qty(base: number | null | undefined, unit: string): string {
  const v = fromBase(base, unit);
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(3)));
}

export function qtyWithUnit(base: number | null | undefined, unit: string): string {
  return `${qty(base, unit)} ${unitLabel(unit)}`;
}

/** 分 -> 元（仅用于展示） */
export function yuan(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return '—';
  return (cents / 100).toFixed(2);
}

export function money(cents: number | null | undefined): string {
  return `¥${yuan(cents)}`;
}

/** 成本单价：毫分/最小单位 -> 元/计价单位 */
export function costUnit(milli: number | null | undefined, unit: string): string {
  if (milli === null || milli === undefined) return '—';
  const perBaseYuan = milli / 1000 / 100;
  return (perBaseYuan * unitFactor(unit)).toFixed(2);
}

/** ISO 时间 -> 本地时间展示（后端存的是 UTC ISO 字符串） */
export function dateText(iso?: string | null): string {
  if (!iso) return '—';
  const s = String(iso);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function dayText(iso?: string | null): string {
  if (!iso) return '—';
  return dateText(iso).slice(0, 10);
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function daysAgoText(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
