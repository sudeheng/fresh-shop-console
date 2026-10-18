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

/** 验收案例三：部分退货退款 */
describe('案例三：部分退货与部分退款', () => {
  let f: ReturnType<typeof createMerchantFixture>;

  beforeAll(() => {
    f = createMerchantFixture('C3');
  });

  it('销售 4 斤后退回 1 斤可再售并退款 5 元，库存 7 斤、净额 15 元、成本 9 元、毛利 6 元', async () => {
    const productId = await createProduct(f.ownerToken, { name: '苹果', sku: 'R001', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    await purchase(f.ownerToken, { productId, qty: 10, unit: '斤', price: 3 });
    const sale = await sell(f.ownerToken, {
      productId,
      qty: 4,
      unit: '斤',
      price: 5,
      payments: [{ method: 'CASH', amount: 20 }],
    });
    const orderId = sale.order.id as string;
    const itemId = sale.items[0].id as string;

    const ret = ok(
      await post(f.ownerToken, `/api/sales/${orderId}/returns`, {
        saleItemId: itemId,
        type: 'RESALABLE',
        qty: 1,
        unit: '斤',
        amount: 5,
        reason: '客户不想要了',
      })
    );
    expect(ret.type).toBe('RESALABLE');

    const refund = ok(
      await post(f.ownerToken, `/api/sales/${orderId}/refunds`, {
        amount: 5,
        method: 'CASH',
        reason: '退货退款',
        saleReturnId: ret.id,
      })
    );
    expect(refund.amount_cents).toBe(500);

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '苹果' }));
    expect(inv.rows[0].qty_base).toBe(3500); // 7 斤
    expect(inv.rows[0].qty_base / 500).toBe(7);

    const dash = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(dash.sales.netSalesCents).toBe(1500); // 扣除退款后的销售净额 15 元
    expect(dash.sales.costCents).toBe(900); // 对应销售成本 9 元
    expect(dash.sales.grossProfitCents).toBe(600); // 销售毛利 6 元
    expect(dash.payment.netPaidCents).toBe(1500); // 登记净收款 15 元

    // 原销售、退货、退款记录完整关联
    const detail = ok(await get(f.ownerToken, `/api/sales/${orderId}`));
    expect(detail.returns).toHaveLength(1);
    expect(detail.refunds).toHaveLength(1);
    expect(detail.returns[0].amount_cents).toBe(500);
    expect(detail.refunds[0].sale_return_id).toBe(detail.returns[0].id);
  });

  it('累计退货数量与退款金额不能超过允许范围', async () => {
    const productId = await createProduct(f.ownerToken, { name: '梨', sku: 'R002', kind: 'WEIGHT', unit: 'JIN', price: 4 });
    await purchase(f.ownerToken, { productId, qty: 10, unit: '斤', price: 2 });
    const sale = await sell(f.ownerToken, {
      productId,
      qty: 4,
      unit: '斤',
      price: 4,
      payments: [{ method: 'CASH', amount: 16 }],
    });
    const orderId = sale.order.id as string;
    const itemId = sale.items[0].id as string;

    const tooMany = await post(f.ownerToken, `/api/sales/${orderId}/returns`, {
      saleItemId: itemId,
      type: 'RESALABLE',
      qty: 5,
      unit: '斤',
      amount: 16,
    });
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.error.message).toContain('退货数量超出可退范围');

    const okReturn = ok(
      await post(f.ownerToken, `/api/sales/${orderId}/returns`, {
        saleItemId: itemId,
        type: 'REFUND_ONLY',
        amount: 4,
        reason: '只退钱',
      })
    );
    expect(okReturn.type).toBe('REFUND_ONLY');
    expect(okReturn.qty_base).toBe(0);

    const tooMuchRefund = await post(f.ownerToken, `/api/sales/${orderId}/refunds`, {
      amount: 999,
      method: 'CASH',
    });
    expect(tooMuchRefund.status).toBe(422);
    expect(tooMuchRefund.body.error.message).toContain('退款金额超出可退范围');
  });
});

/** 验收案例四：重复提交 */
describe('案例四：重复提交', () => {
  let f: ReturnType<typeof createMerchantFixture>;

  beforeAll(() => {
    f = createMerchantFixture('C4');
  });

  it('同一销售单连续提交两次，只生成一张有效单据、库存与收款只处理一次', async () => {
    const productId = await createProduct(f.ownerToken, { name: '香蕉', sku: 'D001', kind: 'WEIGHT', unit: 'JIN', price: 6 });
    await purchase(f.ownerToken, { productId, qty: 50, unit: '斤', price: 3 });

    const body = {
      soldAt: today(),
      items: [{ productId, qty: 10, unit: '斤', price: 6 }],
      payments: [{ method: 'WECHAT', amount: 60 }],
    };
    const first = ok(await post(f.ownerToken, '/api/sales', body, { 'Idempotency-Key': 'dup-key-001' }));
    const second = ok(await post(f.ownerToken, '/api/sales', body, { 'Idempotency-Key': 'dup-key-001' }));
    expect(second.order.id).toBe(first.order.id);

    const list = ok(await get(f.ownerToken, '/api/sales'));
    expect(list.total).toBe(1);

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '香蕉' }));
    expect(inv.rows[0].qty_base).toBe(20000); // 50 - 10 = 40 斤

    const dash = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(dash.payment.paidCents).toBe(6000);
    expect(dash.sales.salesAmountCents).toBe(6000);
  });

  it('刷新页面后重新提交（新幂等键）会正常生成第二张单据，不会误拦截', async () => {
    const productId = await createProduct(f.ownerToken, { name: '西瓜', sku: 'D002', kind: 'WEIGHT', unit: 'JIN', price: 2 });
    await purchase(f.ownerToken, { productId, qty: 100, unit: '斤', price: 1 });
    const body = {
      soldAt: today(),
      items: [{ productId, qty: 10, unit: '斤', price: 2 }],
      payments: [{ method: 'CASH', amount: 20 }],
    };
    ok(await post(f.ownerToken, '/api/sales', body, { 'Idempotency-Key': 'new-key-001' }));
    ok(await post(f.ownerToken, '/api/sales', body, { 'Idempotency-Key': 'new-key-002' }));
    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '西瓜' }));
    expect(inv.rows[0].qty_base).toBe(40000); // 100 - 20 = 80 斤
  });
});

/** 验收案例五：库存不足与并发 */
describe('案例五：库存不足与并发', () => {
  let f: ReturnType<typeof createMerchantFixture>;

  beforeAll(() => {
    f = createMerchantFixture('C5');
  });

  it('库存不足时阻止销售生效并给出明确原因', async () => {
    const productId = await createProduct(f.ownerToken, { name: '葡萄', sku: 'E001', kind: 'WEIGHT', unit: 'JIN', price: 12 });
    await purchase(f.ownerToken, { productId, qty: 5, unit: '斤', price: 7 });

    const res = await post(f.ownerToken, '/api/sales', {
      soldAt: today(),
      items: [{ productId, qty: 10, unit: '斤', price: 12 }],
      payments: [],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INSUFFICIENT_STOCK');
    expect(res.body.error.message).toContain('库存不足');

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '葡萄' }));
    expect(inv.rows[0].qty_base).toBe(2500); // 库存未被扣减
  });

  it('库存不足时阻止报损生效', async () => {
    const productId = await createProduct(f.ownerToken, { name: '芒果', sku: 'E002', kind: 'WEIGHT', unit: 'JIN', price: 8 });
    await purchase(f.ownerToken, { productId, qty: 2, unit: '斤', price: 5 });
    const res = await post(f.ownerToken, '/api/losses', {
      lossDate: today(),
      items: [{ productId, qty: 10, unit: '斤', reasonCode: 'ROT' }],
    });
    expect(res.status).toBe(422);
    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '芒果' }));
    expect(inv.rows[0].qty_base).toBe(1000);
  });

  it('两名员工同时销售同一批库存，只有一个成功，不会超卖', async () => {
    const productId = await createProduct(f.ownerToken, { name: '车厘子', sku: 'E003', kind: 'WEIGHT', unit: 'JIN', price: 60 });
    await purchase(f.ownerToken, { productId, qty: 2, unit: '斤', price: 40 });
    const body = {
      soldAt: today(),
      items: [{ productId, qty: 2, unit: '斤', price: 60 }],
      payments: [{ method: 'CASH', amount: 120 }],
    };
    const results = await Promise.all([
      post(f.ownerToken, '/api/sales', body, { 'Idempotency-Key': 'conc-a' }),
      post(f.clerkToken, '/api/sales', body, { 'Idempotency-Key': 'conc-b' }),
    ]);
    const success = results.filter((r) => r.status === 201);
    const failed = results.filter((r) => r.status !== 201);
    expect(success).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].body.error.code).toBe('INSUFFICIENT_STOCK');

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '车厘子' }));
    expect(inv.rows[0].qty_base).toBe(0); // 不会变成负数
    const list = ok(await get(f.ownerToken, '/api/sales'));
    expect(list.total).toBe(1);
  });
});
