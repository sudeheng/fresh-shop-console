import { badRequest } from '../lib/errors.js';

export function reqObj(v: unknown, name = '请求体'): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw badRequest(`${name}格式不正确`);
  return v as Record<string, unknown>;
}

export function needStr(v: unknown, field: string): string {
  if (typeof v !== 'string' || v.trim() === '') throw badRequest(`${field}不能为空`);
  return v.trim();
}

export function optStr(v: unknown, fallback: string | null = null): string | null {
  if (v === undefined || v === null || v === '') return fallback;
  if (typeof v !== 'string') throw badRequest('参数类型不正确（应为文本）');
  return v.trim() === '' ? fallback : v.trim();
}

export function needNum(v: unknown, field: string, opts: { min?: number; max?: number; integer?: boolean } = {}): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw badRequest(`${field}必须是数字`);
  if (opts.integer && !Number.isInteger(n)) throw badRequest(`${field}必须是整数`);
  if (opts.min !== undefined && n < opts.min) throw badRequest(`${field}不能小于 ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw badRequest(`${field}不能大于 ${opts.max}`);
  return n;
}

export function optNum(v: unknown, fallback: number, opts: { min?: number; max?: number } = {}): number {
  if (v === undefined || v === null || v === '') return fallback;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw badRequest('参数类型不正确（应为数字）');
  if (opts.min !== undefined && n < opts.min) throw badRequest(`数值不能小于 ${opts.min}`);
  if (opts.max !== undefined && n > opts.max) throw badRequest(`数值不能大于 ${opts.max}`);
  return n;
}

export function needArray(v: unknown, field: string): unknown[] {
  if (!Array.isArray(v)) throw badRequest(`${field}格式不正确（应为数组）`);
  return v;
}

export function optBool(v: unknown): boolean | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  return undefined;
}

export function pageParams(query: Record<string, unknown>): { page: number; pageSize: number } {
  return {
    page: Math.max(Math.floor(optNum(query.page, 1)), 1),
    pageSize: Math.min(Math.max(Math.floor(optNum(query.pageSize, 20)), 1), 200),
  };
}
