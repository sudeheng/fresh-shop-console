import { Router } from 'express';
import type { Request, Response } from 'express';
import { env } from '../../env.js';
import { getDb } from '../../db/index.js';
import { badRequest, forbidden, unauthorized } from '../../lib/errors.js';
import { authRequired, can, TOKEN_COOKIE } from '../middleware.js';
import { ctx } from '../../services/common.js';
import * as authSvc from '../../services/auth.js';
import * as staffSvc from '../../services/staff.js';
import * as settingsSvc from '../../services/settings.js';
import * as merchantsSvc from '../../services/merchants.js';
import { ALL_PERMISSIONS, PERMISSION_LABEL, ROLE_LABEL, ROLE_PERMISSIONS, permissionsOf, type Role } from '../../auth/permissions.js';
import { needStr, optStr, reqObj } from '../validate.js';

export const authRouter: Router = Router();

/** 简单的登录失败限流（内存计数，重启清零；生产环境建议配合网关限流） */
const failBucket = new Map<string, { count: number; resetAt: number }>();

authRouter.post('/login', (req: Request, res: Response) => {
  if (env.PUBLIC_DEMO) throw forbidden('演示模式为只读，无需登录，且不允许以任何账号写入');
  const body = reqObj(req.body);
  const ip = req.ip ?? 'unknown';
  try {
    const result = authSvc.login(needStr(body.merchantCode, '商户编号'), needStr(body.username, '账号'), needStr(body.password, '密码'));
    failBucket.delete(ip);
    res.cookie(TOKEN_COOKIE, result.token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.NODE_ENV === 'production',
      maxAge: 12 * 60 * 60 * 1000,
    });
    res.json(result);
  } catch (err) {
    const b = failBucket.get(ip) ?? { count: 0, resetAt: Date.now() + 5 * 60 * 1000 };
    b.count += 1;
    failBucket.set(ip, b);
    if (b.count >= 10) {
      res.status(429).json({ error: { code: 'TOO_MANY_ATTEMPTS', message: '登录失败次数过多，请 5 分钟后再试' } });
      return;
    }
    throw err instanceof Error ? err : badRequest('登录失败');
  }
});

authRouter.post('/logout', (_req: Request, res: Response) => {
  res.clearCookie(TOKEN_COOKIE);
  res.json({ ok: true });
});

authRouter.get('/me', authRequired, (req: Request, res: Response) => {
  const a = ctx(req);
  // 公开只读演示模式的访客：返回只读标识，不再查 users 表
  if (a.role === 'VIEWER') {
    const m = getDb()
      .prepare('SELECT name, code FROM merchants WHERE id = ?')
      .get(a.merchantId) as { name: string; code: string } | undefined;
    res.json({
      id: a.userId,
      username: '访客',
      displayName: '只读访客',
      role: 'VIEWER',
      merchantId: a.merchantId,
      merchantName: m?.name ?? '演示商户',
      merchantCode: m?.code ?? 'DEMO01',
      isDemo: true,
      permissions: permissionsOf('VIEWER'),
      readOnly: true,
    });
    return;
  }
  res.json(authSvc.me(a.merchantId, a.userId, a.role, a.username));
});

authRouter.post('/password', authRequired, (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    staffSvc.changeSelfPassword(a, needStr(body.oldPassword, '原密码'), needStr(body.newPassword, '新密码'))
  );
});

authRouter.get('/roles', authRequired, (_req: Request, res: Response) => {
  res.json({
    permissions: ALL_PERMISSIONS.map((p) => ({ key: p, label: PERMISSION_LABEL[p] ?? p })),
    roles: (Object.keys(ROLE_PERMISSIONS) as Role[]).map((r) => ({
      key: r,
      label: ROLE_LABEL[r],
      permissions: ROLE_PERMISSIONS[r],
    })),
  });
});

/** 员工管理 */
authRouter.get('/staff', authRequired, can('staff.view'), (req: Request, res: Response) => {
  const a = ctx(req);
  res.json({ rows: staffSvc.listStaff(a.merchantId) });
});

authRouter.post('/staff', authRequired, can('staff.manage'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.status(201).json(
    staffSvc.createStaff(a, {
      username: needStr(body.username, '账号'),
      displayName: needStr(body.displayName, '姓名'),
      role: needStr(body.role, '角色') as Role,
      password: needStr(body.password, '初始密码'),
    })
  );
});

authRouter.patch('/staff/:id', authRequired, can('staff.manage'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    staffSvc.updateStaff(a, req.params.id, {
      displayName: optStr(body.displayName) ?? undefined,
      role: (optStr(body.role) as Role) ?? undefined,
      status: (optStr(body.status) as 'ACTIVE' | 'INACTIVE') ?? undefined,
    })
  );
});

authRouter.post('/staff/:id/password', authRequired, can('staff.manage'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(staffSvc.resetStaffPassword(a, req.params.id, needStr(body.newPassword, '新密码')));
});

/** 商户设置 */
authRouter.get('/settings', authRequired, (req: Request, res: Response) => {
  const a = ctx(req);
  res.json(settingsSvc.getMerchant(a.merchantId));
});

authRouter.patch('/settings', authRequired, can('settings.manage'), (req: Request, res: Response) => {
  const a = ctx(req);
  const body = reqObj(req.body);
  res.json(
    settingsSvc.updateMerchant(a, {
      name: optStr(body.name) ?? undefined,
      contact: optStr(body.contact),
      phone: optStr(body.phone),
      settings: (body.settings as settingsSvc.MerchantSettings) ?? undefined,
    })
  );
});

/** 平台管理员：创建商户（第一版不做公开注册） */
authRouter.post('/admin/merchants', (req: Request, res: Response) => {
  const token = req.header('X-Admin-Token') ?? '';
  if (!env.PLATFORM_ADMIN_TOKEN || token !== env.PLATFORM_ADMIN_TOKEN) throw unauthorized('管理员令牌无效');
  const body = reqObj(req.body);
  res.status(201).json(
    merchantsSvc.createMerchant({
      name: needStr(body.name, '商户名称'),
      code: optStr(body.code) ?? undefined,
      contact: optStr(body.contact),
      phone: optStr(body.phone),
      ownerUsername: needStr(body.ownerUsername, '老板账号'),
      ownerPassword: needStr(body.ownerPassword, '老板初始密码'),
      ownerDisplayName: optStr(body.ownerDisplayName) ?? undefined,
      isDemo: body.isDemo === true,
    })
  );
});

authRouter.get('/admin/merchants', (req: Request, res: Response) => {
  const token = req.header('X-Admin-Token') ?? '';
  if (!env.PLATFORM_ADMIN_TOKEN || token !== env.PLATFORM_ADMIN_TOKEN) throw forbidden('管理员令牌无效');
  res.json({ rows: merchantsSvc.listMerchants() });
});

/** 商户内用户列表（供单据操作人筛选等轻量场景） */
authRouter.get('/users/simple', authRequired, (req: Request, res: Response) => {
  const a = ctx(req);
  const rows = getDb()
    .prepare("SELECT id, display_name, username, role FROM users WHERE merchant_id = ? AND status = 'ACTIVE'")
    .all(a.merchantId);
  res.json({ rows });
});
