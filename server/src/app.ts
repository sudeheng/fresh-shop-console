import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { env, PROJECT_ROOT } from './env.js';
import { authRouter } from './http/routes/auth.js';
import { catalogRouter } from './http/routes/catalog.js';
import { tradeRouter } from './http/routes/trade.js';
import { stockRouter } from './http/routes/stock.js';
import { analyticsRouter } from './http/routes/analytics.js';
import { authRequired, errorHandler, notFoundHandler } from './http/middleware.js';
import { logger } from './lib/logger.js';
import { newId } from './lib/id.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    cors({
      origin: env.NODE_ENV === 'production' ? (process.env.CORS_ORIGIN ?? true) : true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: false, limit: '5mb' }));
  app.use(cookieParser());

  app.use((req, _res, next) => {
    (req as unknown as { requestId?: string }).requestId = newId();
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api', authRequired, catalogRouter);
  app.use('/api', authRequired, tradeRouter);
  app.use('/api', authRequired, stockRouter);
  app.use('/api', authRequired, analyticsRouter);

  // 生产环境直接托管前端构建产物（单进程部署，不引入额外服务）
  const webDist = path.join(PROJECT_ROOT, 'web', 'dist');
  if (fs.existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api).*/, (_req, res) => {
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use('/api', notFoundHandler);
  app.use(errorHandler);

  return app;
}

export function startServer(port = env.PORT) {
  const app = createApp();
  const server = app.listen(port, () => {
    logger.info(`后端服务已启动：http://localhost:${port}`);
  });
  return server;
}
