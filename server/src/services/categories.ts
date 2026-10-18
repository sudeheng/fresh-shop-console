import { getDb } from '../db/index.js';
import { newId, nowIso } from '../lib/id.js';

export function ensureCategory(merchantId: string, name: string): string {
  const db = getDb();
  const exist = db
    .prepare('SELECT id FROM categories WHERE merchant_id = ? AND name = ?')
    .get(merchantId, name) as { id: string } | undefined;
  if (exist) return exist.id;
  const id = newId();
  db.prepare('INSERT INTO categories (id, merchant_id, name, sort_order, created_at) VALUES (?,?,?,0,?)').run(
    id,
    merchantId,
    name,
    nowIso()
  );
  return id;
}
