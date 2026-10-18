import { describe, it, expect, beforeAll } from 'vitest';
import {
  createMerchantFixture,
  createProduct,
  purchase,
  sell,
  get,
  post,
  ok,
  today,
  initTestDb,
} from './helpers.js';

initTestDb();

/** 验收案例一：库存与毛利 */
describe('案例一：库存与毛利', () => {
  let f: ReturnType<typeof createMerchantFixture>;
  let productId: string;

  beforeAll(() => {
    f = createMerchantFixture('C1');
  });

  it('按 采购100斤@3元、销售20斤@5元、报损2斤 的口径，库存与各项金额完全吻合', async () => {
    productId = await createProduct(f.ownerToken, { name: '苹果', sku: 'A001', kind: 'WEIGHT', unit: 'JIN', price: 5 });

    // 初始库存为 0
    const inv0 = ok(await get(f.ownerToken, '/api/inventory', { keyword: '苹果' }));
    expect(inv0.rows).toHaveLength(0);

    await purchase(f.ownerToken, { productId, qty: 100, unit: '斤', price: 3 });
    const sale = await sell(f.ownerToken, {
      productId,
      qty: 20,
      unit: '斤',
      price: 5,
      payments: [{ method: 'CASH', amount: 100 }],
    });
    expect(sale.order.receivable_cents).toBe(10000);

    const loss = await post(f.ownerToken, '/api/losses', {
      lossDate: today(),
      items: [{ productId, qty: 2, unit: '斤', reasonCode: 'ROT' }],
    });
    ok(loss);

    // 剩余库存 78 斤 = 39000 克
    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '苹果' }));
    expect(inv.rows[0].qty_base).toBe(39000);
    expect(inv.rows[0].qty_base / 500).toBe(78);

    const dash = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(dash.sales.salesAmountCents).toBe(10000); // 销售额 100 元
    expect(dash.sales.costCents).toBe(6000); // 已售成本 60 元
    expect(dash.sales.grossProfitCents).toBe(4000); // 毛利 40 元
    expect(dash.loss.amountCents).toBe(600); // 报损成本 6 元
    expect(dash.sales.profitAfterLossCents).toBe(3400); // 毛利 - 损耗 = 34 元
    expect(dash.stock.valueCents).toBe(23400); // 剩余库存账面成本 234 元

    // 单据、流水、报表一致
    const ledger = ok(await get(f.ownerToken, '/api/inventory/ledger', { productId }));
    const out = ledger.rows.filter((r: any) => r.direction === 'OUT');
    const inQty = ledger.rows.filter((r: any) => r.direction === 'IN').reduce((s: number, r: any) => s + r.qty_delta_base, 0);
    const outQty = out.reduce((s: number, r: any) => s + Math.abs(r.qty_delta_base), 0);
    expect(inQty - outQty).toBe(39000);

    const detail = ok(await get(f.ownerToken, '/api/reports/sales-detail', { from: today(), to: today() }));
    expect(detail.agg.amount).toBe(10000);
    expect(detail.agg.cost).toBe(6000);
  });

  it('毛利减损耗标注为经营口径，不标成净利润', async () => {
    // 接口字段本身只提供 profitAfterLossCents，且不提供任何净利润字段
    const dash = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(Object.keys(dash.sales)).not.toContain('netProfitCents');
    expect(dash.sales.profitAfterLossCents).toBe(dash.sales.grossProfitCents - dash.loss.amountCents);
  });
});

/** 验收案例二：单位换算 */
describe('案例二：单位换算（公斤 / 斤）', () => {
  let f: ReturnType<typeof createMerchantFixture>;

  beforeAll(() => {
    f = createMerchantFixture('C2');
  });

  it('采购 10 公斤、销售 4 斤后剩余 8 公斤（16 斤）', async () => {
    const productId = await createProduct(f.ownerToken, {
      name: '橙子',
      sku: 'C001',
      kind: 'WEIGHT',
      unit: 'KG',
      price: 9.8,
    });
    await purchase(f.ownerToken, { productId, qty: 10, unit: '公斤', price: 5 });
    await sell(f.ownerToken, { productId, qty: 4, unit: '斤', price: 5 });

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '橙子' }));
    expect(inv.rows[0].qty_base).toBe(8000); // 8 公斤
    expect(inv.rows[0].qty_base / 500).toBe(16); // 16 斤

    // 金额按统一口径：4 斤 × 5 元/斤 = 20 元
    const dash = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(dash.sales.salesAmountCents).toBe(2000);
  });

  it('按筐采购记录筐数，系统不使用固定筐重换算', async () => {
    const productId = await createProduct(f.ownerToken, {
      name: '按筐苹果',
      sku: 'C002',
      kind: 'WEIGHT',
      unit: 'JIN',
      price: 6,
    });
    const orderId = await purchase(f.ownerToken, {
      productId,
      qty: 96.5,
      unit: '斤',
      price: 3,
      basketCount: 5,
    });
    const detail = ok(await get(f.ownerToken, `/api/purchases/${orderId}`));
    expect(detail.items[0].basket_count).toBe(5);
    expect(detail.items[0].qty_received_base).toBe(48250); // 实际净重为准，不做 5×固定筐重
    expect(detail.items[0].amount_cents).toBe(28950); // 96.5 斤 × 3 元
  });
});
