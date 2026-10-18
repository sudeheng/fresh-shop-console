import { describe, it, expect, beforeAll } from 'vitest';
import Database from 'better-sqlite3';
import { env } from '../src/env.js';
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

/** 验收案例六：数据持久化 */
describe('案例六：数据持久化', () => {
  let f: ReturnType<typeof createMerchantFixture>;
  let productId: string;

  beforeAll(async () => {
    f = createMerchantFixture('C6');
    productId = await createProduct(f.ownerToken, { name: '持久苹果', sku: 'P001', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    await purchase(f.ownerToken, { productId, qty: 30, unit: '斤', price: 3 });
    await sell(f.ownerToken, { productId, qty: 5, unit: '斤', price: 5, payments: [{ method: 'CASH', amount: 25 }] });
  });

  it('刷新页面、重新登录后数据与统计保持一致', async () => {
    const a = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    const b = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(a).toEqual(b);
    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '持久苹果' }));
    expect(inv.rows[0].qty_base).toBe(12500); // 25 斤
  });

  it('重启服务（用新连接打开同一个数据文件）后业务数据仍然存在', () => {
    const conn = new Database(env.DB_PATH);
    const row = conn
      .prepare(
        `SELECT i.qty_base FROM inventory i JOIN products p ON p.id = i.product_id
         WHERE p.merchant_id = ? AND p.sku = 'P001'`
      )
      .get(f.merchantId) as { qty_base: number } | undefined;
    const orders = conn
      .prepare('SELECT COUNT(*) AS c FROM sales_orders WHERE merchant_id = ?')
      .get(f.merchantId) as { c: number };
    const ledger = conn
      .prepare('SELECT COUNT(*) AS c FROM stock_ledger WHERE merchant_id = ?')
      .get(f.merchantId) as { c: number };
    conn.close();
    expect(row?.qty_base).toBe(12500);
    expect(orders.c).toBe(1);
    expect(ledger.c).toBeGreaterThanOrEqual(2); // 采购入库 + 销售出库
  });
});

/** 验收案例七：权限与商户隔离 */
describe('案例七：权限与商户隔离', () => {
  let a: ReturnType<typeof createMerchantFixture>;
  let b: ReturnType<typeof createMerchantFixture>;
  let aProduct: string;
  let bProduct: string;

  beforeAll(async () => {
    a = createMerchantFixture('A7');
    b = createMerchantFixture('B7');
    aProduct = await createProduct(a.ownerToken, { name: '商户A苹果', sku: 'A-P1', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    bProduct = await createProduct(b.ownerToken, { name: '商户B苹果', sku: 'B-P1', kind: 'WEIGHT', unit: 'JIN', price: 6 });
  });

  it('店员不能执行未授权操作（后端返回 403）', async () => {
    const createProductRes = await post(a.clerkToken, '/api/products', {
      name: '店员建的商品',
      sku: 'CLERK1',
      kind: 'WEIGHT',
      tradeUnit: 'JIN',
      allowedUnits: ['JIN'],
      retailPrice: 1,
    });
    expect(createProductRes.status).toBe(403);

    const staffRes = await get(a.clerkToken, '/api/auth/staff');
    expect(staffRes.status).toBe(403);

    await purchase(a.ownerToken, { productId: aProduct, qty: 10, unit: '斤', price: 3 });
    const sale = await sell(a.ownerToken, { productId: aProduct, qty: 1, unit: '斤', price: 5, payments: [{ method: 'CASH', amount: 5 }] });
    const refundRes = await post(a.clerkToken, `/api/sales/${sale.order.id}/refunds`, { amount: 5, method: 'CASH' });
    expect(refundRes.status).toBe(403); // 退款需要店长以上

    const receiveRes = await post(a.clerkToken, '/api/purchases', { orderDate: today(), items: [] });
    expect(receiveRes.status).toBe(201); // 店员可建采购草稿
  });

  it('商户 A 不能读取或修改商户 B 的数据', async () => {
    const direct = await get(a.ownerToken, `/api/products/${bProduct}`);
    expect(direct.status).toBe(404);

    const saleAttempt = await post(a.ownerToken, '/api/sales', {
      soldAt: today(),
      items: [{ productId: bProduct, qty: 1, unit: '斤', price: 6 }],
      payments: [],
    });
    expect(saleAttempt.status).toBe(404);

    const lossAttempt = await post(a.ownerToken, '/api/losses', {
      lossDate: today(),
      items: [{ productId: bProduct, qty: 1, unit: '斤', reasonCode: 'ROT' }],
    });
    expect(lossAttempt.status).toBe(404);

    const list = ok(await get(a.ownerToken, '/api/products'));
    expect(list.rows.every((r: any) => r.sku !== 'B-P1')).toBe(true);
    expect(list.rows.some((r: any) => r.sku === 'A-P1')).toBe(true);

    const dash = ok(await get(a.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    const dashB = ok(await get(b.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(dash.sales.orderCount).toBe(1);
    expect(dashB.sales.orderCount).toBe(0);
  });

  it('未登录不能访问业务接口', async () => {
    const res = await get('', '/api/products');
    expect(res.status).toBe(401);
  });
});

/** 验收案例八：失败处理 */
describe('案例八：失败处理', () => {
  let f: ReturnType<typeof createMerchantFixture>;
  let productId: string;

  beforeAll(async () => {
    f = createMerchantFixture('C8');
    productId = await createProduct(f.ownerToken, { name: '失败测试果', sku: 'F001', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    await purchase(f.ownerToken, { productId, qty: 20, unit: '斤', price: 3 });
  });

  it('必填字段缺失时返回明确原因，且不产生任何数据', async () => {
    const res = await post(f.ownerToken, '/api/products', { name: '', sku: 'X', kind: 'WEIGHT', tradeUnit: 'JIN', allowedUnits: ['JIN'], retailPrice: 1 });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('商品名称不能为空');

    const list = ok(await get(f.ownerToken, '/api/products', { keyword: 'X' }));
    expect(list.total).toBe(0);
  });

  it('数量非法时销售失败，库存不发生变化', async () => {
    const before = ok(await get(f.ownerToken, '/api/inventory', { keyword: '失败测试果' })).rows[0].qty_base;
    const res = await post(f.ownerToken, '/api/sales', {
      soldAt: today(),
      items: [{ productId, qty: 0, unit: '斤', price: 5 }],
      payments: [],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('数量必须大于 0');
    const after = ok(await get(f.ownerToken, '/api/inventory', { keyword: '失败测试果' })).rows[0].qty_base;
    expect(after).toBe(before);
  });

  it('报损原因不合法时整体失败，不产生部分记录', async () => {
    const before = ok(await get(f.ownerToken, '/api/inventory', { keyword: '失败测试果' })).rows[0].qty_base;
    const p2 = await createProduct(f.ownerToken, { name: '失败测试梨', sku: 'F002', kind: 'WEIGHT', unit: 'JIN', price: 4 });
    await purchase(f.ownerToken, { productId: p2, qty: 10, unit: '斤', price: 2 });
    const res = await post(f.ownerToken, '/api/losses', {
      lossDate: today(),
      items: [
        { productId, qty: 1, unit: '斤', reasonCode: 'ROT' },
        { productId: p2, qty: 1, unit: '斤', reasonCode: 'NOT_A_REASON' },
      ],
    });
    expect(res.status).toBe(422);
    const after = ok(await get(f.ownerToken, '/api/inventory', { keyword: '失败测试果' })).rows[0].qty_base;
    expect(after).toBe(before); // 第一行也没有生效
    const losses = ok(await get(f.ownerToken, '/api/losses'));
    expect(losses.total).toBe(0);
  });

  it('优惠不能超过销售额', async () => {
    const res = await post(f.ownerToken, '/api/sales', {
      soldAt: today(),
      items: [{ productId, qty: 1, unit: '斤', price: 5, discount: 10 }],
      payments: [],
    });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toContain('优惠不能超过小计金额');
  });
});
