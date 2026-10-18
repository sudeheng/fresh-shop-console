/**
 * 演示数据（与正式数据隔离：单独商户 + is_demo=1 标记，页面顶部会显示「演示数据」提示）
 * 用法：
 *   ENABLE_DEMO_SEED=true npm run seed -w server
 *   npm run seed -w server -- --reset   # 清空并重建演示商户
 */
import { getDb, runMigrations } from './index.js';
import { env } from '../env.js';
import { logger } from '../lib/logger.js';
import * as merchantsSvc from '../services/merchants.js';
import * as categoriesSvc from '../services/categories.js';
import * as productsSvc from '../services/products.js';
import * as suppliersSvc from '../services/suppliers.js';
import * as purchasesSvc from '../services/purchases.js';
import * as salesSvc from '../services/sales.js';
import * as lossSvc from '../services/loss.js';
import * as countsSvc from '../services/counts.js';
import type { AuthContext } from '../http/types.js';
import type { Role } from '../auth/permissions.js';
import { newId, nowIso } from '../lib/id.js';
import { hashPassword } from '../auth/service.js';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const DEMO_CODE = 'DEMO01';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD ?? 'Demo@1234';

// 固定种子的伪随机，保证每次生成的演示数据一致
let seed = 20261018;
function rnd(): number {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
function pick<T>(arr: T[]): T {
  return arr[Math.floor(rnd() * arr.length)];
}
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const CATEGORIES = ['苹果梨', '柑橘橙柚', '香蕉', '浆果', '进口水果', '饮料'];
const PRODUCTS: {
  sku: string;
  name: string;
  category: string;
  kind: 'WEIGHT' | 'PIECE';
  unit: 'JIN' | 'KG' | 'PCS';
  price: number;
  cost: number;
  alert: number;
}[] = [
  { sku: 'F001', name: '红富士苹果', category: '苹果梨', kind: 'WEIGHT', unit: 'JIN', price: 5.8, cost: 3.2, alert: 30 },
  { sku: 'F002', name: '阿克苏苹果', category: '苹果梨', kind: 'WEIGHT', unit: 'JIN', price: 7.5, cost: 4.4, alert: 20 },
  { sku: 'F003', name: '皇冠梨', category: '苹果梨', kind: 'WEIGHT', unit: 'JIN', price: 4.5, cost: 2.6, alert: 20 },
  { sku: 'F004', name: '砂糖橘', category: '柑橘橙柚', kind: 'WEIGHT', unit: 'JIN', price: 6.8, cost: 3.9, alert: 25 },
  { sku: 'F005', name: '赣南脐橙', category: '柑橘橙柚', kind: 'WEIGHT', unit: 'KG', price: 9.8, cost: 5.6, alert: 10 },
  { sku: 'F006', name: '进口香蕉', category: '香蕉', kind: 'WEIGHT', unit: 'KG', price: 8.8, cost: 5.1, alert: 15 },
  { sku: 'F007', name: '草莓（盒）', category: '浆果', kind: 'PIECE', unit: 'PCS', price: 25.0, cost: 16.0, alert: 6 },
  { sku: 'F008', name: '蓝莓（盒）', category: '浆果', kind: 'PIECE', unit: 'PCS', price: 18.0, cost: 11.5, alert: 6 },
  { sku: 'F009', name: '泰国椰青', category: '进口水果', kind: 'PIECE', unit: 'PCS', price: 12.0, cost: 7.2, alert: 8 },
  { sku: 'F010', name: '智利车厘子', category: '进口水果', kind: 'WEIGHT', unit: 'JIN', price: 39.8, cost: 26.5, alert: 5 },
  { sku: 'F011', name: '阳光玫瑰葡萄', category: '进口水果', kind: 'WEIGHT', unit: 'JIN', price: 19.8, cost: 12.4, alert: 10 },
  { sku: 'B001', name: '矿泉水 550ml', category: '饮料', kind: 'PIECE', unit: 'PCS', price: 2.0, cost: 1.2, alert: 24 },
];

export async function seedDemo(opts: { reset?: boolean; force?: boolean } = {}): Promise<void> {
  runMigrations(getDb());
  const reset = opts.reset ?? process.argv.includes('--reset');
  const force = opts.force ?? process.argv.includes('--force');
  if (!env.ENABLE_DEMO_SEED && !reset && !force) {
    console.log('未启用演示数据。请设置 ENABLE_DEMO_SEED=true 或使用 --force / --reset 参数。');
    return;
  }
  const db = getDb();
  const exist = db.prepare('SELECT id FROM merchants WHERE code = ?').get(DEMO_CODE) as { id: string } | undefined;
  if (exist) {
    if (!reset) {
      console.log(`演示商户 ${DEMO_CODE} 已存在，跳过。如需重建请加 --reset。`);
      return;
    }
    db.prepare('DELETE FROM merchants WHERE id = ?').run(exist.id);
    console.log('已删除旧的演示商户数据');
  }

  const created = merchantsSvc.createMerchant({
    name: '示例鲜果店（演示数据）',
    code: DEMO_CODE,
    contact: '张老板',
    phone: '13800000000',
    ownerUsername: 'boss',
    ownerPassword: DEMO_PASSWORD,
    ownerDisplayName: '张老板',
    isDemo: true,
  });

  const merchantId = created.merchantId;
  const ownerId = created.owner.id;
  const actor: AuthContext = { userId: ownerId, merchantId, role: 'OWNER', username: 'boss', name: '张老板' };

  // 店长与店员
  const staff: { username: string; name: string; role: Role }[] = [
    { username: 'manager', name: '李店长', role: 'MANAGER' },
    { username: 'clerk', name: '王小妹', role: 'CLERK' },
  ];
  for (const s of staff) {
    db.prepare(
      `INSERT INTO users (id, merchant_id, username, password_hash, display_name, role, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?, 'ACTIVE', ?,?)`
    ).run(newId(), merchantId, s.username, hashPassword(DEMO_PASSWORD), s.name, s.role, nowIso(), nowIso());
  }

  // 分类
  const categoryIds = new Map<string, string>();
  for (const c of CATEGORIES) {
    categoryIds.set(c, categoriesSvc.ensureCategory(merchantId, c));
  }

  // 商品
  const productIds = new Map<string, string>();
  for (const p of PRODUCTS) {
    const row = productsSvc.createProduct(actor, {
      name: p.name,
      sku: p.sku,
      barcode: null,
      categoryId: categoryIds.get(p.category) ?? null,
      kind: p.kind,
      tradeUnit: p.unit,
      allowedUnits: p.kind === 'WEIGHT' ? ['JIN', 'KG'] : ['PCS'],
      retailPrice: p.price,
      alertQty: p.alert,
      alertUnit: p.unit,
      note: null,
    });
    productIds.set(p.sku, row.id);
  }

  // 供应商
  const supplierA = suppliersSvc.createSupplier(actor, { name: '城南果品批发', contact: '陈经理', phone: '13900000001' }) as { id: string };
  const supplierB = suppliersSvc.createSupplier(actor, { name: '鲜达供应链', contact: '刘经理', phone: '13900000002' }) as { id: string };

  // 采购：近 20 天分 3 批收货
  for (const round of [18, 11, 4]) {
    const items = PRODUCTS.map((p) => ({
      productId: productIds.get(p.sku)!,
      qtyReceived: p.kind === 'WEIGHT' ? Math.round((40 + rnd() * 80) * 10) / 10 : Math.round(12 + rnd() * 24),
      unit: p.unit,
      price: Math.round(p.cost * (0.95 + rnd() * 0.12) * 100) / 100,
      priceUnit: p.unit,
      basketCount: p.kind === 'WEIGHT' ? Math.round(2 + rnd() * 4) : null,
      note: null,
    }));
    const order = purchasesSvc.createPurchase(actor, {
      supplierId: rnd() > 0.5 ? supplierA.id : supplierB.id,
      orderDate: daysAgo(round),
      note: '演示采购',
      items,
    });
    purchasesSvc.receivePurchase(actor, (order.order as { id: string }).id, {
      receivedAt: daysAgo(round),
      items,
    });
  }

  // 销售：近 14 天每天若干单
  for (let d = 13; d >= 0; d -= 1) {
    const orderCount = 2 + Math.floor(rnd() * 4);
    for (let o = 0; o < orderCount; o += 1) {
      const lineCount = 1 + Math.floor(rnd() * 4);
      const lines: { productId: string; qty: number; unit: string; price: number; discount: number }[] = [];
      for (let l = 0; l < lineCount; l += 1) {
        const p = pick(PRODUCTS);
        const qty = p.kind === 'WEIGHT' ? Math.round((0.8 + rnd() * 3) * 10) / 10 : Math.round(1 + rnd() * 3);
        lines.push({
          productId: productIds.get(p.sku)!,
          qty,
          unit: p.unit,
          price: p.price,
          discount: rnd() > 0.85 ? 1 : 0,
        });
      }
      try {
        const subtotal = lines.reduce((s, l) => s + l.price * l.qty - l.discount, 0);
        salesSvc.createSale(actor, {
          soldAt: daysAgo(d),
          discount: 0,
          items: lines,
          payments: [
            { method: pick(['WECHAT', 'ALIPAY', 'CASH']), amount: Math.round(subtotal * 100) / 100 },
          ],
          note: null,
        });
      } catch (err) {
        logger.warn({ err: String(err) }, '演示销售跳过（库存不足）');
      }
    }
  }

  // 报损：近 10 天 3 单
  for (const [d, reason] of [[9, 'ROT'], [5, 'DEHYDRATION'], [1, 'TASTE']] as [number, string][]) {
    const p1 = pick(PRODUCTS.filter((x) => x.kind === 'WEIGHT'));
    const p2 = pick(PRODUCTS.filter((x) => x.kind === 'WEIGHT'));
    try {
      lossSvc.createLoss(actor, {
        lossDate: daysAgo(d),
        note: '演示报损',
        items: [
          { productId: productIds.get(p1.sku)!, qty: Math.round((1 + rnd() * 3) * 10) / 10, unit: p1.unit, reasonCode: reason, reasonNote: null },
          { productId: productIds.get(p2.sku)!, qty: Math.round((1 + rnd() * 2) * 10) / 10, unit: p2.unit, reasonCode: 'OTHER', reasonNote: '撞伤' },
        ],
      });
    } catch (err) {
      logger.warn({ err: String(err) }, '演示报损跳过');
    }
  }

  // 一个草稿盘点任务（待处理事项演示）
  countsSvc.createCount(actor, { scope: 'SELECTED', productIds: [productIds.get('F001')!, productIds.get('F006')!], note: '演示盘点（草稿）' });

  console.log('演示数据生成完成');
  console.log(`商户编号：${DEMO_CODE}`);
  console.log(`账号：boss（老板）/ manager（店长）/ clerk（店员）`);
  console.log(`密码：${DEMO_PASSWORD}`);
}

async function main() {
  try {
    await seedDemo();
  } catch (err) {
    logger.error({ err: String(err), stack: err instanceof Error ? err.stack : undefined }, '演示数据生成失败');
    process.exit(1);
  }
}

// 仅当作为入口脚本直接运行时才自动执行；被其他模块 import 时不自动跑
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}
