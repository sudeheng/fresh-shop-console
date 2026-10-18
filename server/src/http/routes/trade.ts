import { Router } from 'express';
import type { Request, Response } from 'express';
import { authRequired, can, idempotent } from '../middleware.js';
import { ctx } from '../../services/common.js';
import * as purchasesSvc from '../../services/purchases.js';
import * as salesSvc from '../../services/sales.js';
import * as returnsSvc from '../../services/returns.js';
import { needArray, needStr, optNum, optStr, pageParams, reqObj } from '../validate.js';
import { badRequest } from '../../lib/errors.js';

export const tradeRouter: Router = Router();

function csv(res: Response, filename: string, content: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  res.send(content);
}

function parseItems(raw: unknown): Record<string, unknown>[] {
  return needArray(raw, '明细') as Record<string, unknown>[];
}

/* ---------------- 采购 ---------------- */
tradeRouter.get('/purchases', authRequired, can('purchase.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    purchasesSvc.listPurchases(a.merchantId, {
      ...pageParams(q),
      keyword: optStr(q.keyword) ?? undefined,
      supplierId: optStr(q.supplierId) ?? undefined,
      status: optStr(q.status) ?? undefined,
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
    })
  );
});

tradeRouter.get('/purchases/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `采购记录-${new Date().toISOString().slice(0, 10)}.csv`,
    purchasesSvc.exportPurchasesCsv(a.merchantId, {
      keyword: optStr(q.keyword) ?? undefined,
      status: optStr(q.status) ?? undefined,
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
    })
  );
});

tradeRouter.get('/purchases/:id', authRequired, can('purchase.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(purchasesSvc.getPurchase(a.merchantId, req.params.id));
});

tradeRouter.post('/purchases', authRequired, can('purchase.create'), idempotent('purchase:create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.status(201).json(
    purchasesSvc.createPurchase(a, {
      supplierId: optStr(body.supplierId),
      orderDate: needStr(body.orderDate, '采购日期'),
      note: optStr(body.note),
      items: parseItems(body.items ?? []).map((it) => ({
        productId: needStr(it.productId, '商品'),
        qtyOrdered: optNum(it.qtyOrdered, optNum(it.qty, 0)),
        qtyReceived: optNum(it.qtyReceived, optNum(it.qty, 0)),
        unit: optStr(it.unit) ?? undefined,
        price: optNum(it.price, 0, { min: 0 }),
        priceUnit: optStr(it.priceUnit) ?? undefined,
        basketCount: it.basketCount === undefined || it.basketCount === null || it.basketCount === '' ? null : optNum(it.basketCount, 0, { min: 0 }),
        note: optStr(it.note),
      })),
    })
  );
});

tradeRouter.post('/purchases/:id/receive', authRequired, can('purchase.receive'), idempotent('purchase:receive'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    purchasesSvc.receivePurchase(a, req.params.id, {
      receivedAt: needStr(body.receivedAt, '入库日期'),
      note: optStr(body.note),
      items: parseItems(body.items).map((it) => ({
        productId: needStr(it.productId, '商品'),
        qtyReceived: optNum(it.qtyReceived, optNum(it.qty, 0)),
        unit: optStr(it.unit) ?? undefined,
        price: optNum(it.price, 0, { min: 0 }),
        priceUnit: optStr(it.priceUnit) ?? undefined,
        basketCount: it.basketCount === undefined || it.basketCount === null || it.basketCount === '' ? null : optNum(it.basketCount, 0, { min: 0 }),
        note: optStr(it.note),
      })),
    })
  );
});

tradeRouter.post('/purchases/:id/void', authRequired, can('purchase.void'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(purchasesSvc.voidPurchase(a, req.params.id, needStr(body.reason, '撤销原因')));
});

/* ---------------- 销售 ---------------- */
tradeRouter.get('/sales', authRequired, can('sale.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    salesSvc.listSales(a.merchantId, {
      ...pageParams(q),
      keyword: optStr(q.keyword) ?? undefined,
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      status: optStr(q.status) ?? undefined,
    })
  );
});

tradeRouter.get('/sales/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `销售记录-${new Date().toISOString().slice(0, 10)}.csv`,
    salesSvc.exportSalesCsv(a.merchantId, {
      keyword: optStr(q.keyword) ?? undefined,
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
    })
  );
});

tradeRouter.get('/sales/:id', authRequired, can('sale.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(salesSvc.getSale(a.merchantId, req.params.id));
});

tradeRouter.post('/sales', authRequired, can('sale.create'), idempotent('sale:create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  const items = parseItems(body.items);
  if (items.length === 0) throw badRequest('销售单至少需要一行商品');
  res.status(201).json(
    salesSvc.createSale(a, {
      soldAt: optStr(body.soldAt) ?? undefined,
      discount: optNum(body.discount, 0, { min: 0 }),
      note: optStr(body.note),
      items: items.map((it) => ({
        productId: needStr(it.productId, '商品'),
        qty: optNum(it.qty, 0),
        unit: optStr(it.unit) ?? undefined,
        price: optNum(it.price, 0, { min: 0 }),
        priceUnit: optStr(it.priceUnit) ?? undefined,
        discount: optNum(it.discount, 0, { min: 0 }),
      })),
      payments: ((body.payments as unknown[]) ?? []).map((p) => {
        const o = p as Record<string, unknown>;
        return {
          method: needStr(o.method, '收款方式'),
          amount: optNum(o.amount, 0, { min: 0 }),
          note: optStr(o.note),
        };
      }),
    })
  );
});

tradeRouter.post('/sales/:id/void', authRequired, can('sale.void'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(salesSvc.voidSale(a, req.params.id, needStr(body.reason, '撤销原因')));
});

tradeRouter.post('/sales/:id/returns', authRequired, can('sale.return'), idempotent('sale:return'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  const type = needStr(body.type, '退货类型');
  if (!['RESALABLE', 'SCRAP', 'REFUND_ONLY'].includes(type)) throw badRequest('退货类型不合法');
  res.status(201).json(
    returnsSvc.createReturn(a, req.params.id, {
      saleItemId: needStr(body.saleItemId, '销售明细'),
      type: type as returnsSvc.ReturnType,
      qty: body.qty === undefined ? undefined : optNum(body.qty, 0),
      unit: optStr(body.unit) ?? undefined,
      amount: optNum(body.amount, 0, { min: 0 }),
      reason: optStr(body.reason),
      reasonCode: optStr(body.reasonCode) ?? undefined,
    })
  );
});

tradeRouter.post('/sales/:id/refunds', authRequired, can('refund.create'), idempotent('sale:refund'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.status(201).json(
    returnsSvc.createRefund(a, req.params.id, {
      amount: optNum(body.amount, 0, { min: 0 }),
      method: needStr(body.method, '退款方式'),
      reason: optStr(body.reason),
      saleReturnId: optStr(body.saleReturnId),
    })
  );
});
