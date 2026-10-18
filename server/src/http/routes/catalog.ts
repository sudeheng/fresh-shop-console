import { Router } from 'express';
import type { Request, Response } from 'express';
import { getDb } from '../../db/index.js';
import { newId, nowIso } from '../../lib/id.js';
import { authRequired, can, idempotent } from '../middleware.js';
import { ctx } from '../../services/common.js';
import * as productsSvc from '../../services/products.js';
import * as suppliersSvc from '../../services/suppliers.js';
import * as importsSvc from '../../services/imports.js';
import { needArray, needStr, optNum, optStr, pageParams, reqObj } from '../validate.js';
import { badRequest } from '../../lib/errors.js';
import type { ProductKind, UnitCode } from '../../lib/units.js';

export const catalogRouter: Router = Router();

function csv(res: Response, filename: string, content: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  res.send(content);
}

/* ---------------- 分类 ---------------- */
catalogRouter.get('/categories', authRequired, can('product.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const rows = getDb()
    .prepare('SELECT * FROM categories WHERE merchant_id = ? ORDER BY sort_order ASC, name ASC')
    .all(a.merchantId);
  res.json({ rows });
});

catalogRouter.post('/categories', authRequired, can('product.create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  const name = needStr(body.name, '分类名称');
  const db = getDb();
  const exist = db.prepare('SELECT id FROM categories WHERE merchant_id = ? AND name = ?').get(a.merchantId, name);
  if (exist) {
    res.json(exist);
    return;
  }
  const id = newId();
  db.prepare('INSERT INTO categories (id, merchant_id, name, sort_order, created_at) VALUES (?,?,?,0,?)').run(
    id,
    a.merchantId,
    name,
    nowIso()
  );
  res.status(201).json({ id, name });
});

catalogRouter.delete('/categories/:id', authRequired, can('product.update'), (req: Request, res: Response) => {
  const a = ctx(req);
  const db = getDb();
  const used = db.prepare('SELECT COUNT(*) AS c FROM products WHERE category_id = ? AND merchant_id = ?').get(req.params.id, a.merchantId) as { c: number };
  if (used.c > 0) throw badRequest('该分类下还有商品，不能删除');
  db.prepare('DELETE FROM categories WHERE id = ? AND merchant_id = ?').run(req.params.id, a.merchantId);
  res.json({ ok: true });
});

/* ---------------- 商品 ---------------- */
catalogRouter.get('/products', authRequired, can('product.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    productsSvc.listProducts(a.merchantId, {
      ...pageParams(q),
      keyword: optStr(q.keyword) ?? undefined,
      categoryId: optStr(q.categoryId) ?? undefined,
      kind: (optStr(q.kind) as ProductKind) ?? undefined,
      status: (optStr(q.status) as 'ACTIVE' | 'INACTIVE') ?? undefined,
      sort: (optStr(q.sort) as 'name' | 'sku' | 'retail_price_cents' | 'created_at') ?? undefined,
      order: (optStr(q.order) as 'asc' | 'desc') ?? undefined,
    })
  );
});

catalogRouter.get('/products/template', authRequired, can('product.import'), (_req: Request, res: Response) => {
  csv(res, '商品导入模板.csv', productsSvc.exportProductsTemplate());
});

catalogRouter.get('/products/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `商品列表-${nowIso().slice(0, 10)}.csv`,
    productsSvc.exportProductsCsv(a.merchantId, {
      keyword: optStr(q.keyword) ?? undefined,
      categoryId: optStr(q.categoryId) ?? undefined,
      status: (optStr(q.status) as 'ACTIVE' | 'INACTIVE') ?? undefined,
    })
  );
});

catalogRouter.post('/products/import', authRequired, can('product.import'), idempotent('import:products'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(importsSvc.importProducts(a, { fileName: optStr(body.fileName) ?? undefined, content: needStr(body.content, '文件内容') }));
});

catalogRouter.get('/products/:id', authRequired, can('product.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(productsSvc.getProduct(a.merchantId, req.params.id));
});

catalogRouter.post('/products', authRequired, can('product.create'), idempotent('product:create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.status(201).json(
    productsSvc.createProduct(a, {
      name: needStr(body.name, '商品名称'),
      sku: needStr(body.sku, '内部编号'),
      barcode: optStr(body.barcode),
      categoryId: optStr(body.categoryId),
      kind: needStr(body.kind, '商品类型') as ProductKind,
      tradeUnit: needStr(body.tradeUnit, '计价单位') as UnitCode,
      allowedUnits: (needArray(body.allowedUnits ?? [], '允许的交易单位') as UnitCode[]),
      retailPrice: optNum(body.retailPrice, 0, { min: 0 }),
      alertQty: optNum(body.alertQty, 0, { min: 0 }),
      alertUnit: (optStr(body.alertUnit) as UnitCode) ?? undefined,
      note: optStr(body.note),
    })
  );
});

catalogRouter.patch('/products/:id', authRequired, can('product.update'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    productsSvc.updateProduct(a, req.params.id, {
      name: optStr(body.name) ?? undefined,
      sku: optStr(body.sku) ?? undefined,
      barcode: optStr(body.barcode) ?? undefined,
      categoryId: optStr(body.categoryId) ?? undefined,
      kind: (optStr(body.kind) as ProductKind) ?? undefined,
      tradeUnit: (optStr(body.tradeUnit) as UnitCode) ?? undefined,
      allowedUnits: body.allowedUnits ? ((needArray(body.allowedUnits, '允许的交易单位') as UnitCode[])) : undefined,
      retailPrice: body.retailPrice === undefined ? undefined : optNum(body.retailPrice, 0, { min: 0 }),
      alertQty: body.alertQty === undefined ? undefined : optNum(body.alertQty, 0, { min: 0 }),
      alertUnit: (optStr(body.alertUnit) as UnitCode) ?? undefined,
      note: optStr(body.note) ?? undefined,
    })
  );
});

catalogRouter.post('/products/:id/status', authRequired, can('product.deactivate'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  const status = needStr(body.status, '状态');
  if (status !== 'ACTIVE' && status !== 'INACTIVE') throw badRequest('状态只能是 ACTIVE 或 INACTIVE');
  res.json(productsSvc.setProductStatus(a, req.params.id, status));
});

/* ---------------- 供应商 ---------------- */
catalogRouter.get('/suppliers', authRequired, can('supplier.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json({ rows: suppliersSvc.listSuppliers(a.merchantId, optStr(req.query.keyword as string) ?? undefined) });
});

catalogRouter.post('/suppliers', authRequired, can('supplier.create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.status(201).json(
    suppliersSvc.createSupplier(a, {
      name: needStr(body.name, '供应商名称'),
      contact: optStr(body.contact),
      phone: optStr(body.phone),
      note: optStr(body.note),
    })
  );
});

catalogRouter.patch('/suppliers/:id', authRequired, can('supplier.update'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    suppliersSvc.updateSupplier(a, req.params.id, {
      name: optStr(body.name) ?? undefined,
      contact: optStr(body.contact) ?? undefined,
      phone: optStr(body.phone) ?? undefined,
      note: optStr(body.note) ?? undefined,
    })
  );
});

catalogRouter.delete('/suppliers/:id', authRequired, can('supplier.update'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(suppliersSvc.archiveSupplier(a, req.params.id));
});

/* ---------------- 期初库存导入 ---------------- */
catalogRouter.get('/imports/opening-stock/template', authRequired, can('product.import'), (_req: Request, res: Response) => {
  csv(res, '期初库存导入模板.csv', importsSvc.openingStockTemplate());
});

catalogRouter.post('/imports/opening-stock', authRequired, can('product.import'), idempotent('import:opening'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    importsSvc.importOpeningStock(a, { fileName: optStr(body.fileName) ?? undefined, content: needStr(body.content, '文件内容') })
  );
});

catalogRouter.get('/imports', authRequired, can('product.import'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json({ rows: importsSvc.listImports(a.merchantId) });
});
