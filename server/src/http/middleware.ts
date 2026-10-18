import type { NextFunction, Request, Response } from 'express';
import { getDb } from '../db/index.js';
import { AppError, forbidden, unauthorized } from '../lib/errors.js';
import { newId, nowIso } from '../lib/id.js';
import { verifyToken } from '../auth/service.js';
import { permissionsOf, PERMISSION_LABEL } from '../auth/permissions.js';
import { logger } from '../lib/logger.js';
import { env } from '../env.js';

const TOKEN_COOKIE = 'fs_token';

/** 公开只读演示模式下，演示商户只读访客绑定的商户信息（带缓存） */
let demoMerchantCache: { id: string; code: string } | null | undefined;
function getDemoMerchant(): { id: string; code: string } | null {
  if (demoMerchantCache !== undefined) return demoMerchantCache;
  const row = getDb()
    .prepare('SELECT id, code FROM merchants WHERE is_demo = 1 LIMIT 1')
    .get() as { id: string; code: string } | undefined;
  demoMerchantCache = row ?? null;
  return demoMerchantCache;
}

export function authRequired(req: Request, _res: Response, next: NextFunction): void {
  // 公开只读演示模式：免登录，仅允许只读请求；任何写入直接拒绝
  if (env.PUBLIC_DEMO) {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      return next(new AppError(403, 'READONLY', '演示模式为只读，禁止写入操作'));
    }
    const demo = getDemoMerchant();
    if (!demo) {
      return next(new AppError(503, 'DEMO_NOT_READY', '演示数据尚未初始化，请先执行演示数据种子（ENABLE_DEMO_SEED=true）'));
    }
    req.auth = { userId: 'public-demo', merchantId: demo.id, role: 'VIEWER', username: '访客', name: '访客' };
    return next();
  }

  const raw =
    (req.cookies?.[TOKEN_COOKIE] as string | undefined) ??
    (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined);
  if (!raw) return next(unauthorized());
  const payload = verifyToken(raw);
  if (!payload) return next(unauthorized('登录已过期，请重新登录'));
  req.auth = {
    userId: payload.sub,
    merchantId: payload.merchantId,
    role: payload.role,
    username: payload.username,
    name: payload.name,
  };
  next();
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const raw =
    (req.cookies?.[TOKEN_COOKIE] as string | undefined) ??
    (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : undefined);
  if (raw) {
    const payload = verifyToken(raw);
    if (payload) {
      req.auth = {
        userId: payload.sub,
        merchantId: payload.merchantId,
        role: payload.role,
        username: payload.username,
        name: payload.name,
      };
    }
  }
  next();
}

/** 路由级权限校验（业务服务内部还有一层 assertPerm，双重保证） */
export function can(permission: string) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.auth) return next(unauthorized());
    if (!permissionsOf(req.auth.role).includes(permission)) {
      return next(forbidden(`当前角色没有「${PERMISSION_LABEL[permission] ?? permission}」权限`));
    }
    next();
  };
}

/**
 * 幂等：相同 Idempotency-Key 的重复提交/重试只生效一次，直接返回首次结果。
 * 业务处理是同步的，配合 SQLite 写事务可避免重复生成单据、重复扣库存。
 */
export function idempotent(scope: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.header('Idempotency-Key');
    if (!key || !req.auth) return next();
    const merchantId = req.auth.merchantId;
    const db = getDb();
    const row = db
      .prepare(
        'SELECT response_json FROM idempotency_keys WHERE merchant_id = ? AND scope = ? AND key_value = ?'
      )
      .get(merchantId, scope, key) as { response_json: string } | undefined;
    if (row) {
      res.setHeader('Idempotent-Replay', 'true');
      res.status(200).json(JSON.parse(row.response_json));
      return;
    }
    const originalJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        try {
          db.prepare(
            'INSERT OR IGNORE INTO idempotency_keys (id, merchant_id, scope, key_value, response_json, created_at) VALUES (?,?,?,?,?,?)'
          ).run(newId(), merchantId, scope, key, JSON.stringify(body), nowIso());
        } catch {
          /* 幂等记录失败不影响业务结果 */
        }
      }
      return originalJson(body);
    }) as typeof res.json;
    next();
  };
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction): void {
  next(new AppError(404, 'NOT_FOUND', '接口不存在'));
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    if (err.status >= 500) logger.error({ err: err.message, path: req.path }, 'server error');
    else logger.warn({ code: err.code, path: req.path, msg: err.message }, 'business error');
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details ?? null } });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  logger.error({ err: message, stack: err instanceof Error ? err.stack : undefined, path: req.path }, 'unhandled error');
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: env.NODE_ENV === 'production' ? '服务内部错误，请稍后重试' : message,
    },
  });
}

export { TOKEN_COOKIE };
