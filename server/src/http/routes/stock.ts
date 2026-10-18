import { Router } from 'express';
import type { Request, Response } from 'express';
import { authRequired, can, idempotent } from '../middleware.js';
import { ctx } from '../../services/common.js';
import * as inventorySvc from '../../services/inventory.js';
import * as lossSvc from '../../services/loss.js';
import * as countsSvc from '../../services/counts.js';
import { needArray, needStr, optNum, optStr, pageParams, reqObj } from '../validate.js';

export const stockRouter: Router = Router();

function csv(res: Response, filename: string, content: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  res.send(content);
}

/* ---------------- 当前库存 ---------------- */
stockRouter.get('/inventory', authRequired, can('stock.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    inventorySvc.listInventory(a.merchantId, {
      ...pageParams(q),
      keyword: optStr(q.keyword) ?? undefined,
      categoryId: optStr(q.categoryId) ?? undefined,
      lowOnly: q.lowOnly === 'true' || q.lowOnly === '1',
      sort: (optStr(q.sort) as 'qty' | 'value' | 'name') ?? undefined,
      order: (optStr(q.order) as 'asc' | 'desc') ?? undefined,
    })
  );
});

stockRouter.get('/inventory/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `当前库存-${new Date().toISOString().slice(0, 10)}.csv`,
    inventorySvc.exportInventoryCsv(a.merchantId, {
      keyword: optStr(q.keyword) ?? undefined,
      categoryId: optStr(q.categoryId) ?? undefined,
      lowOnly: q.lowOnly === 'true',
    })
  );
});

stockRouter.get('/inventory/low', authRequired, can('stock.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json({ rows: inventorySvc.lowStockList(a.merchantId, optNum(req.query.limit, 20)) });
});

stockRouter.get('/inventory/ledger', authRequired, can('stock.ledger.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    inventorySvc.listLedger(a.merchantId, {
      ...pageParams(q),
      productId: optStr(q.productId) ?? undefined,
      sourceType: optStr(q.sourceType) ?? undefined,
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
    })
  );
});

stockRouter.get('/inventory/ledger/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `库存流水-${new Date().toISOString().slice(0, 10)}.csv`,
    inventorySvc.exportLedgerCsv(a.merchantId, {
      productId: optStr(q.productId) ?? undefined,
      sourceType: optStr(q.sourceType) ?? undefined,
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
    })
  );
});

stockRouter.get('/inventory/batches', authRequired, can('batch.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    inventorySvc.listBatches(a.merchantId, {
      ...pageParams(q),
      productId: optStr(q.productId) ?? undefined,
      onlyRemaining: q.onlyRemaining === 'true' || q.onlyRemaining === '1',
    })
  );
});

/* ---------------- 报损 ---------------- */
stockRouter.get('/losses', authRequired, can('loss.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    lossSvc.listLosses(a.merchantId, {
      ...pageParams(q),
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      source: optStr(q.source) ?? undefined,
      keyword: optStr(q.keyword) ?? undefined,
    })
  );
});

stockRouter.get('/losses/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `报损记录-${new Date().toISOString().slice(0, 10)}.csv`,
    lossSvc.exportLossesCsv(a.merchantId, { from: optStr(q.from) ?? undefined, to: optStr(q.to) ?? undefined })
  );
});

stockRouter.get('/losses/:id', authRequired, can('loss.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(lossSvc.getLoss(a.merchantId, req.params.id));
});

stockRouter.post('/losses', authRequired, can('loss.create'), idempotent('loss:create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.status(201).json(
    lossSvc.createLoss(a, {
      lossDate: needStr(body.lossDate, '报损日期'),
      note: optStr(body.note),
      items: (needArray(body.items, '报损明细') as Record<string, unknown>[]).map((it) => ({
        productId: needStr(it.productId, '商品'),
        qty: optNum(it.qty, 0),
        unit: optStr(it.unit) ?? undefined,
        reasonCode: needStr(it.reasonCode, '报损原因'),
        reasonNote: optStr(it.reasonNote),
      })),
    })
  );
});

stockRouter.post('/losses/:id/void', authRequired, can('loss.void'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(lossSvc.voidLoss(a, req.params.id, needStr(body.reason, '撤销原因')));
});

/* ---------------- 盘点 ---------------- */
stockRouter.get('/stock-counts', authRequired, can('count.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(countsSvc.listCounts(a.merchantId, { ...pageParams(q), status: optStr(q.status) ?? undefined }));
});

stockRouter.get('/stock-counts/:id', authRequired, can('count.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(countsSvc.getCount(a.merchantId, req.params.id));
});

stockRouter.post('/stock-counts', authRequired, can('count.create'), idempotent('count:create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  const scope = needStr(body.scope, '盘点范围');
  if (!['ALL', 'CATEGORY', 'SELECTED'].includes(scope)) throw new Error('盘点范围不合法');
  res.status(201).json(
    countsSvc.createCount(a, {
      scope: scope as 'ALL' | 'CATEGORY' | 'SELECTED',
      categoryId: optStr(body.categoryId),
      productIds: (body.productIds as string[]) ?? undefined,
      note: optStr(body.note),
    })
  );
});

stockRouter.post('/stock-counts/:id/items', authRequired, can('count.create'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    countsSvc.saveCountItems(
      a,
      req.params.id,
      (needArray(body.items, '盘点明细') as Record<string, unknown>[]).map((it) => ({
        productId: needStr(it.productId, '商品'),
        countedQty: it.countedQty === null || it.countedQty === undefined || it.countedQty === '' ? null : optNum(it.countedQty, 0, { min: 0 }),
        unit: optStr(it.unit) ?? undefined,
        note: optStr(it.note),
      }))
    )
  );
});

stockRouter.post('/stock-counts/:id/confirm', authRequired, can('count.confirm'), idempotent('count:confirm'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(countsSvc.confirmCount(a, req.params.id));
});

stockRouter.post('/stock-counts/:id/void', authRequired, can('count.confirm'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(countsSvc.voidCount(a, req.params.id, needStr(body.reason, '作废原因')));
});
