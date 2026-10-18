import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { useDb, runMigrations } from '../src/db/index.js';
import { createApp } from '../src/app.js';
import * as merchantsSvc from '../src/services/merchants.js';
import * as authSvc from '../src/services/auth.js';
import { getDb } from '../src/db/index.js';
import { newId, nowIso } from '../src/lib/id.js';
import { hashPassword } from '../src/auth/service.js';
import type { Role } from '../src/auth/permissions.js';

let initialized = false;

export function initTestDb(): void {
  if (initialized) return;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fs-test-'));
  useDb(path.join(dir, 'test.db'));
  runMigrations();
  initialized = true;
}

export const app = createApp();

function auth(token?: string) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function get(token: string, url: string, query?: Record<string, string | number | boolean>) {
  const req = request(app).get(url).set(auth(token));
  if (query) req.query(query);
  return req;
}

export function post(
  token: string,
  url: string,
  body: unknown = {},
  headers: Record<string, string> = {}
) {
  let req = request(app).post(url).set(auth(token));
  for (const [k, v] of Object.entries(headers)) req = req.set(k, v);
  return req.send(body as Record<string, unknown>);
}

export function patch(token: string, url: string, body: unknown = {}) {
  return request(app).patch(url).set(auth(token)).send(body as Record<string, unknown>);
}

export interface MerchantFixture {
  merchantId: string;
  code: string;
  ownerToken: string;
  managerToken: string;
  clerkToken: string;
}

export function createMerchantFixture(prefix: string): MerchantFixture {
  initTestDb();
  const code = `${prefix}${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const password = 'Test@12345';
  const created = merchantsSvc.createMerchant({
    name: `测试商户-${prefix}`,
    code,
    ownerUsername: 'boss',
    ownerPassword: password,
    ownerDisplayName: '老板',
  });
  const db = getDb();
  const addUser = (username: string, role: Role, name: string) => {
    const id = newId();
    db.prepare(
      `INSERT INTO users (id, merchant_id, username, password_hash, display_name, role, status, created_at, updated_at)
       VALUES (?,?,?,?,?,?, 'ACTIVE', ?,?)`
    ).run(id, created.merchantId, username, hashPassword(password), name, role, nowIso(), nowIso());
  };
  addUser('manager', 'MANAGER', '店长');
  addUser('clerk', 'CLERK', '店员');
  return {
    merchantId: created.merchantId,
    code,
    ownerToken: authSvc.login(code, 'boss', password).token,
    managerToken: authSvc.login(code, 'manager', password).token,
    clerkToken: authSvc.login(code, 'clerk', password).token,
  };
}

export function ok(res: { status: number; body: unknown }): any {
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`请求失败 ${res.status}：${JSON.stringify(res.body)}`);
  }
  return res.body as any;
}

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function isoDate(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 通过接口创建一个商品，返回商品 id */
export async function createProduct(
  token: string,
  input: {
    name: string;
    sku: string;
    kind: 'WEIGHT' | 'PIECE';
    unit: 'JIN' | 'KG' | 'PCS';
    price: number;
    alert?: number;
  }
): Promise<string> {
  const res = await post(token, '/api/products', {
    name: input.name,
    sku: input.sku,
    kind: input.kind,
    tradeUnit: input.unit,
    allowedUnits: input.kind === 'WEIGHT' ? ['JIN', 'KG'] : ['PCS'],
    retailPrice: input.price,
    alertQty: input.alert ?? 0,
    alertUnit: input.unit,
  });
  return ok(res).id as string;
}

/** 通过接口完成一次采购收货 */
export async function purchase(
  token: string,
  input: { productId: string; qty: number; unit: string; price: number; basketCount?: number; date?: string }
): Promise<string> {
  const date = input.date ?? today();
  const items = [
    {
      productId: input.productId,
      qtyOrdered: input.qty,
      qtyReceived: input.qty,
      unit: input.unit,
      price: input.price,
      priceUnit: input.unit,
      basketCount: input.basketCount ?? null,
    },
  ];
  const res = await post(token, '/api/purchases', { orderDate: date, items });
  const orderId = ok(res).order.id as string;
  const recv = await post(token, `/api/purchases/${orderId}/receive`, { receivedAt: date, items });
  ok(recv);
  return orderId;
}

export async function sell(
  token: string,
  input: {
    productId: string;
    qty: number;
    unit: string;
    price: number;
    payments?: { method: string; amount: number }[];
    date?: string;
    discount?: number;
  }
) {
  const res = await post(token, '/api/sales', {
    soldAt: input.date ?? today(),
    discount: input.discount ?? 0,
    items: [{ productId: input.productId, qty: input.qty, unit: input.unit, price: input.price }],
    payments: input.payments ?? [],
  });
  return ok(res);
}

export function db() {
  return getDb();
}
