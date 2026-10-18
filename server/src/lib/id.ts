import { randomUUID } from 'node:crypto';

export const newId = (): string => randomUUID();

/** 短 ID，用于单据号后缀，避免完整 UUID 过长 */
export function shortId(len = 6): string {
  const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function ymd(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}${m}${day}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}
