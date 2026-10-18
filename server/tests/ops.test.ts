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

describe('日常经营：草稿、报损、盘点、导入导出、撤销', () => {
  let f: ReturnType<typeof createMerchantFixture>;

  beforeAll(() => {
    f = createMerchantFixture('OPS');
  });

  it('采购草稿不影响库存与统计', async () => {
    const productId = await createProduct(f.ownerToken, { name: '草稿果', sku: 'O001', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    const res = ok(
      await post(f.ownerToken, '/api/purchases', {
        orderDate: today(),
        items: [{ productId, qtyOrdered: 100, qtyReceived: 100, unit: '斤', price: 3 }],
      })
    );
    expect(res.order.status).toBe('DRAFT');
    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '草稿果' }));
    expect(inv.total).toBe(0);

    const received = ok(
      await post(f.ownerToken, `/api/purchases/${res.order.id}/receive`, {
        receivedAt: today(),
        items: [{ productId, qtyReceived: 100, unit: '斤', price: 3 }],
      })
    );
    expect(received.order.status).toBe('RECEIVED');
    const inv2 = ok(await get(f.ownerToken, '/api/inventory', { keyword: '草稿果' }));
    expect(inv2.rows[0].qty_base).toBe(50000);
  });

  it('支持一次提交多个商品的批量报损', async () => {
    const p1 = await createProduct(f.ownerToken, { name: '批量苹果', sku: 'O101', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    const p2 = await createProduct(f.ownerToken, { name: '批量梨', sku: 'O102', kind: 'WEIGHT', unit: 'JIN', price: 4 });
    await purchase(f.ownerToken, { productId: p1, qty: 20, unit: '斤', price: 3 });
    await purchase(f.ownerToken, { productId: p2, qty: 20, unit: '斤', price: 2 });

    const res = ok(
      await post(f.ownerToken, '/api/losses', {
        lossDate: today(),
        items: [
          { productId: p1, qty: 2, unit: '斤', reasonCode: 'ROT' },
          { productId: p2, qty: 3, unit: '斤', reasonCode: 'DEHYDRATION', reasonNote: '风干' },
        ],
      })
    );
    expect(res.items).toHaveLength(2);
    expect(res.order.total_amount_cents).toBe(600 + 600); // 2×3 + 3×2

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '批量' }));
    const apple = inv.rows.find((r: any) => r.sku === 'O101');
    const pear = inv.rows.find((r: any) => r.sku === 'O102');
    expect(apple.qty_base).toBe(9000);
    expect(pear.qty_base).toBe(8500);
  });

  it('盘点：创建任务按账面快照，确认后生成调整流水且库存变为实盘数量', async () => {
    const productId = await createProduct(f.ownerToken, { name: '盘点果', sku: 'O201', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    await purchase(f.ownerToken, { productId, qty: 30, unit: '斤', price: 3 });

    const task = ok(await post(f.ownerToken, '/api/stock-counts', { scope: 'SELECTED', productIds: [productId] }));
    expect(task.task.status).toBe('DRAFT');
    expect(task.items[0].system_qty_base).toBe(15000);

    // 实盘 28 斤（盘亏 2 斤）
    ok(
      await post(f.ownerToken, `/api/stock-counts/${task.task.id}/items`, {
        items: [{ productId, countedQty: 28, unit: '斤' }],
      })
    );
    const confirmed = ok(await post(f.ownerToken, `/api/stock-counts/${task.task.id}/confirm`, {}));
    expect(confirmed.task.status).toBe('CONFIRMED');
    expect(confirmed.items[0].diff_qty_base).toBe(-1000);

    const inv = ok(await get(f.ownerToken, '/api/inventory', { keyword: '盘点果' }));
    expect(inv.rows[0].qty_base).toBe(14000);

    const ledger = ok(await get(f.ownerToken, '/api/inventory/ledger', { productId, sourceType: 'COUNT' }));
    expect(ledger.total).toBe(1);
    expect(ledger.rows[0].reason_code).toBe('COUNT_SHORTAGE');

    // 盘亏进入损耗明细
    const lossDetail = ok(await get(f.ownerToken, '/api/reports/loss-detail', { productId }));
    expect(lossDetail.rows.some((r: any) => r.source === 'COUNT_SHORTAGE')).toBe(true);
  });

  it('商品导入：校验错误行并整体不写入', async () => {
    const good = '内部编号*,商品名称*,条码,分类,类型*,计价单位*,零售价(元)*,库存预警值,预警单位,备注\n'
      + 'I001,导入苹果,,水果,称重,斤,5.00,20,斤,\n'
      + 'I002,导入香蕉,,水果,称重,公斤,9.80,5,公斤,\n'
      + ',缺少编号,,水果,称重,斤,5.00,,,必填校验\n';
    const res = await post(f.ownerToken, '/api/products/import', { fileName: 't.csv', content: good });
    expect(res.body.status).toBe('FAILED');
    expect(res.body.errors).toHaveLength(1);
    expect(res.body.errors[0].row).toBe(4);
    const list = ok(await get(f.ownerToken, '/api/products', { keyword: '导入' }));
    expect(list.total).toBe(0);
  });

  it('商品导入：正确文件一次写入，重复导入被拦截', async () => {
    const content = '内部编号*,商品名称*,条码,分类,类型*,计价单位*,零售价(元)*,库存预警值,预警单位,备注\n'
      + 'I001,导入苹果,,水果,称重,斤,5.00,20,斤,\n'
      + 'I002,导入香蕉,,水果,称重,公斤,9.80,5,公斤,\n';
    const first = ok(await post(f.ownerToken, '/api/products/import', { fileName: 't.csv', content }));
    expect(first.status).toBe('SUCCESS');
    expect(first.successRows).toBe(2);

    const list = ok(await get(f.ownerToken, '/api/products', { keyword: '导入' }));
    expect(list.total).toBe(2);

    const second = await post(f.ownerToken, '/api/products/import', { fileName: 't.csv', content });
    expect(second.status).toBe(409);
    expect(second.body.error.message).toContain('成功导入过');
    const list2 = ok(await get(f.ownerToken, '/api/products', { keyword: '导入' }));
    expect(list2.total).toBe(2);
  });

  it('期初库存导入产生可追溯的初始化记录', async () => {
    const content = '内部编号*,商品名称,数量*,单位*,成本单价(元),备注\nI001,导入苹果,50,斤,3.00,期初\n';
    const res = ok(await post(f.ownerToken, '/api/imports/opening-stock', { fileName: 'o.csv', content }));
    expect(res.status).toBe('SUCCESS');
    const productId = ok(await get(f.ownerToken, '/api/products', { keyword: '导入苹果' })).rows[0].id;
    const ledger = ok(await get(f.ownerToken, '/api/inventory/ledger', { productId, sourceType: 'OPENING' }));
    expect(ledger.total).toBe(1);
    expect(ledger.rows[0].qty_delta_base).toBe(25000);
    expect(ledger.rows[0].source_no).toBe('期初库存');
  });

  it('导出接口可返回 CSV 内容', async () => {
    const res = await get(f.ownerToken, '/api/products/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(String(res.text)).toContain('内部编号');
  });

  it('撤销销售单会冲正库存并保留记录', async () => {
    const productId = await createProduct(f.ownerToken, { name: '撤销果', sku: 'O301', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    await purchase(f.ownerToken, { productId, qty: 10, unit: '斤', price: 3 });
    const sale = await sell(f.ownerToken, { productId, qty: 4, unit: '斤', price: 5, payments: [{ method: 'CASH', amount: 20 }] });
    const before = ok(await get(f.ownerToken, '/api/inventory', { keyword: '撤销果' })).rows[0].qty_base;
    expect(before).toBe(3000);

    ok(await post(f.ownerToken, `/api/sales/${sale.order.id}/void`, { reason: '录错了' }));
    const after = ok(await get(f.ownerToken, '/api/inventory', { keyword: '撤销果' })).rows[0].qty_base;
    expect(after).toBe(5000);

    const detail = ok(await get(f.ownerToken, `/api/sales/${sale.order.id}`));
    expect(detail.order.status).toBe('VOID');
    expect(detail.order.void_reason).toBe('录错了');
  });

  it('不可再售退货：库存不增加，形成可追溯的退货及报损记录', async () => {
    const productId = await createProduct(f.ownerToken, { name: '退货报废果', sku: 'O401', kind: 'WEIGHT', unit: 'JIN', price: 5 });
    await purchase(f.ownerToken, { productId, qty: 10, unit: '斤', price: 3 });
    const sale = await sell(f.ownerToken, { productId, qty: 4, unit: '斤', price: 5, payments: [{ method: 'CASH', amount: 20 }] });
    const before = ok(await get(f.ownerToken, '/api/inventory', { keyword: '退货报废果' })).rows[0].qty_base;

    const ret = ok(
      await post(f.ownerToken, `/api/sales/${sale.order.id}/returns`, {
        saleItemId: sale.items[0].id,
        type: 'SCRAP',
        qty: 1,
        unit: '斤',
        amount: 5,
        reason: '烂了',
        reasonCode: 'ROT',
      })
    );
    expect(ret.type).toBe('SCRAP');
    const after = ok(await get(f.ownerToken, '/api/inventory', { keyword: '退货报废果' })).rows[0].qty_base;
    expect(after).toBe(before); // 库存不变

    const lossDetail = ok(await get(f.ownerToken, '/api/reports/loss-detail', { productId }));
    expect(lossDetail.rows.some((r: any) => r.source === 'RETURN_SCRAP')).toBe(true);

    const dash = ok(await get(f.ownerToken, '/api/dashboard', { from: today(), to: today() }));
    expect(dash.loss.amountCents).toBeGreaterThan(0);
  });

  it('审计日志记录关键操作', async () => {
    const res = ok(await get(f.ownerToken, '/api/audit', { limit: 50 }));
    expect(res.total).toBeGreaterThan(0);
    expect(res.rows[0]).toHaveProperty('action');
  });
});
