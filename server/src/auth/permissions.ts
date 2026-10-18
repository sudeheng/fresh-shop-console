/**
 * 权限表（第一版）
 *
 * 说明：
 * - 权限校验一律在后端执行；前端隐藏按钮只是体验优化，不作为安全边界。
 * - 所有业务数据都带 merchant_id，接口层强制按当前登录商户过滤，
 *   商户 A 无法通过改 ID 读到商户 B 的数据。
 * - 老板 = 本商户全部权限；店长 = 日常经营 + 授权范围内的纠错；店员 = 执行类操作。
 */

export type Role = 'OWNER' | 'MANAGER' | 'CLERK' | 'VIEWER';

export const ROLE_LABEL: Record<Role, string> = {
  OWNER: '老板',
  MANAGER: '店长',
  CLERK: '店员',
  VIEWER: '访客',
};

export const PERMISSION_LABEL: Record<string, string> = {
  'dashboard.view': '查看经营首页',
  'dashboard.profit': '查看毛利与成本金额',
  'product.view': '查看商品',
  'product.create': '新增商品',
  'product.update': '编辑商品',
  'product.deactivate': '停用/启用商品',
  'product.import': '导入商品与期初库存',
  'product.export': '导出商品与业务记录',
  'supplier.view': '查看供应商',
  'supplier.create': '新增供应商',
  'supplier.update': '编辑供应商',
  'purchase.view': '查看采购记录',
  'purchase.create': '创建采购单',
  'purchase.receive': '确认采购收货入库',
  'purchase.void': '撤销采购单',
  'sale.view': '查看销售单',
  'sale.create': '登记销售',
  'sale.return': '登记退货',
  'sale.void': '撤销销售单',
  'refund.create': '登记退款',
  'loss.view': '查看报损记录',
  'loss.create': '登记报损',
  'loss.void': '撤销报损单',
  'stock.view': '查看当前库存',
  'stock.ledger.view': '查看库存流水',
  'batch.view': '查看到货批次',
  'count.view': '查看盘点任务',
  'count.create': '创建盘点任务',
  'count.confirm': '确认盘点并生成调整',
  'staff.view': '查看员工',
  'staff.manage': '管理员工账号与角色',
  'audit.view': '查看操作记录',
  'settings.manage': '修改商户设置',
};

export const ALL_PERMISSIONS = Object.keys(PERMISSION_LABEL);

const CLERK_PERMISSIONS: string[] = [
  'dashboard.view',
  'product.view',
  'supplier.view',
  'purchase.view',
  'purchase.create',
  'sale.view',
  'sale.create',
  'sale.return',
  'loss.view',
  'loss.create',
  'stock.view',
  'stock.ledger.view',
  'batch.view',
  'count.view',
  'count.create',
];

const MANAGER_EXTRA: string[] = [
  'dashboard.profit',
  'product.create',
  'product.update',
  'product.deactivate',
  'product.import',
  'product.export',
  'supplier.create',
  'supplier.update',
  'purchase.receive',
  'purchase.void',
  'sale.void',
  'refund.create',
  'loss.void',
  'count.confirm',
  'staff.view',
  'audit.view',
];

const OWNER_EXTRA: string[] = ['staff.manage', 'settings.manage'];

/** 公开只读访客：仅能查看经营数据（含毛利/成本与报表导出），不能做任何写入 */
const VIEWER_PERMISSIONS: string[] = [
  'dashboard.view',
  'dashboard.profit',
  'product.view',
  'product.export',
  'supplier.view',
  'purchase.view',
  'sale.view',
  'loss.view',
  'stock.view',
  'stock.ledger.view',
  'batch.view',
  'count.view',
  'audit.view',
];

export const ROLE_PERMISSIONS: Record<Role, string[]> = {
  OWNER: [...ALL_PERMISSIONS],
  MANAGER: [...CLERK_PERMISSIONS, ...MANAGER_EXTRA],
  CLERK: [...CLERK_PERMISSIONS],
  VIEWER: [...VIEWER_PERMISSIONS],
};

export function permissionsOf(role: Role): string[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function roleCan(role: Role, permission: string): boolean {
  return permissionsOf(role).includes(permission);
}
