import { Router } from 'express';
import type { Request, Response } from 'express';
import { authRequired, can } from '../middleware.js';
import { ctx, listAudit } from '../../services/common.js';
import * as dashboardSvc from '../../services/dashboard.js';
import * as reportsSvc from '../../services/reports.js';
import { optStr, pageParams } from '../validate.js';

export const analyticsRouter: Router = Router();

function csv(res: Response, filename: string, content: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="export.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`
  );
  res.send(content);
}

analyticsRouter.get('/audit', authRequired, can('audit.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(listAudit(a.merchantId, { limit: Number(q.limit ?? 50), offset: Number(q.offset ?? 0) }));
});

analyticsRouter.get('/dashboard', authRequired, can('dashboard.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(dashboardSvc.getDashboard(a.merchantId, optStr(q.from) ?? undefined, optStr(q.to) ?? undefined));
});

analyticsRouter.get('/reports/sales-detail', authRequired, can('dashboard.profit'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    reportsSvc.salesDetail(a.merchantId, {
      ...pageParams(q),
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      productId: optStr(q.productId) ?? undefined,
      keyword: optStr(q.keyword) ?? undefined,
    })
  );
});

analyticsRouter.get('/reports/sales-detail/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `销售明细-${new Date().toISOString().slice(0, 10)}.csv`,
    reportsSvc.exportSalesDetailCsv(a.merchantId, {
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      productId: optStr(q.productId) ?? undefined,
      keyword: optStr(q.keyword) ?? undefined,
    })
  );
});

analyticsRouter.get('/reports/loss-detail', authRequired, can('dashboard.profit'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    reportsSvc.lossDetail(a.merchantId, {
      ...pageParams(q),
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      productId: optStr(q.productId) ?? undefined,
      keyword: optStr(q.keyword) ?? undefined,
    })
  );
});

analyticsRouter.get('/reports/loss-detail/export', authRequired, can('product.export'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  csv(
    res,
    `损耗明细-${new Date().toISOString().slice(0, 10)}.csv`,
    reportsSvc.exportLossDetailCsv(a.merchantId, {
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      productId: optStr(q.productId) ?? undefined,
      keyword: optStr(q.keyword) ?? undefined,
    })
  );
});

analyticsRouter.get('/reports/product-summary', authRequired, can('dashboard.profit'), (req: Request, res: Response) => {
  const a = ctx(req);
  const q = req.query as Record<string, unknown>;
  res.json(
    reportsSvc.productSummary(a.merchantId, {
      from: optStr(q.from) ?? undefined,
      to: optStr(q.to) ?? undefined,
      productId: optStr(q.productId) ?? undefined,
    })
  );
});
