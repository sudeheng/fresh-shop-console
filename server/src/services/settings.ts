/** 商户设置与信息 */
import { getDb } from '../db/index.js';
import { nowIso } from '../lib/id.js';
import { assertPerm, audit, type AuthContext } from './common.js';

export interface MerchantSettings {
  allowNegativeStock?: boolean;
  defaultPriceUnit?: string;
}

export function getMerchant(merchantId: string) {
  const row = getDb().prepare('SELECT * FROM merchants WHERE id = ?').get(merchantId) as
    | { id: string; name: string; code: string; contact: string | null; phone: string | null; settings: string; is_demo: number }
    | undefined;
  if (!row) return null;
  return { ...row, settings: JSON.parse(row.settings || '{}') as MerchantSettings };
}

export function updateMerchant(
  actor: AuthContext,
  patch: { name?: string; contact?: string | null; phone?: string | null; settings?: MerchantSettings }
) {
  assertPerm(actor, 'settings.manage');
  const db = getDb();
  const row = db.prepare('SELECT * FROM merchants WHERE id = ?').get(actor.merchantId) as {
    id: string;
    name: string;
    contact: string | null;
    phone: string | null;
    settings: string;
  };
  const merged = { ...(JSON.parse(row.settings || '{}') as MerchantSettings), ...(patch.settings ?? {}) };
  db.prepare('UPDATE merchants SET name = ?, contact = ?, phone = ?, settings = ?, updated_at = ? WHERE id = ?').run(
    patch.name?.trim() ?? row.name,
    patch.contact === undefined ? row.contact : patch.contact,
    patch.phone === undefined ? row.phone : patch.phone,
    JSON.stringify(merged),
    nowIso(),
    actor.merchantId
  );
  audit(actor, 'settings.update', 'merchant', actor.merchantId, '修改商户设置');
  return getMerchant(actor.merchantId);
}

export function merchantAllowsNegativeStock(merchantId: string): boolean {
  const m = getMerchant(merchantId);
  return m?.settings?.allowNegativeStock === true;
}
