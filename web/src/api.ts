import axios from 'axios';

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}

export const http = axios.create({
  baseURL: '/api',
  timeout: 20000,
  withCredentials: true,
});

http.interceptors.response.use(
  (res) => res,
  (err) => {
    const data = err?.response?.data as ApiErrorBody | undefined;
    const message = data?.error?.message ?? err?.message ?? '网络请求失败';
    return Promise.reject(Object.assign(new Error(message), { code: data?.error?.code, details: data?.error?.details, status: err?.response?.status }));
  }
);

export interface LoginResult {
  token: string;
  user: {
    id: string;
    username: string;
    displayName: string;
    role: 'OWNER' | 'MANAGER' | 'CLERK';
    merchantId: string;
    merchantName: string;
    merchantCode: string;
    isDemo: boolean;
    permissions: string[];
    readOnly?: boolean;
  };
}

export const authApi = {
  login: (payload: { merchantCode: string; username: string; password: string }) =>
    http.post<LoginResult>('/auth/login', payload).then((r) => r.data),
  logout: () => http.post('/auth/logout').then((r) => r.data),
  me: () => http.get<LoginResult['user']>('/auth/me').then((r) => r.data),
  changePassword: (payload: { oldPassword: string; newPassword: string }) =>
    http.post('/auth/password', payload).then((r) => r.data),
  roles: () =>
    http
      .get<{ permissions: { key: string; label: string }[]; roles: { key: string; label: string; permissions: string[] }[] }>(
        '/auth/roles'
      )
      .then((r) => r.data),
};

export interface PageResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type Query = Record<string, string | number | boolean | undefined | null>;

const qs = (q: Query = {}) => {
  const p = new URLSearchParams();
  Object.entries(q).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') p.append(k, String(v));
  });
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const catalogApi = {
  categories: () => http.get<{ rows: any[] }>('/categories').then((r) => r.data.rows),
  createCategory: (name: string) => http.post('/categories', { name }).then((r) => r.data),
  products: (q: Query = {}) => http.get<PageResult<any>>(`/products${qs(q)}`).then((r) => r.data),
  product: (id: string) => http.get<any>(`/products/${id}`).then((r) => r.data),
  createProduct: (payload: any) => http.post('/products', payload).then((r) => r.data),
  updateProduct: (id: string, payload: any) => http.patch(`/products/${id}`, payload).then((r) => r.data),
  setProductStatus: (id: string, status: string) => http.post(`/products/${id}/status`, { status }).then((r) => r.data),
  importProducts: (payload: { fileName?: string; content: string }) =>
    http.post('/products/import', payload).then((r) => r.data),
  suppliers: (keyword?: string) => http.get<{ rows: any[] }>(`/suppliers${qs({ keyword })}`).then((r) => r.data.rows),
  createSupplier: (payload: any) => http.post('/suppliers', payload).then((r) => r.data),
  updateSupplier: (id: string, payload: any) => http.patch(`/suppliers/${id}`, payload).then((r) => r.data),
  archiveSupplier: (id: string) => http.delete(`/suppliers/${id}`).then((r) => r.data),
  importOpeningStock: (payload: { fileName?: string; content: string }) =>
    http.post('/imports/opening-stock', payload).then((r) => r.data),
  importJobs: () => http.get<{ rows: any[] }>('/imports').then((r) => r.data.rows),
};

export const tradeApi = {
  purchases: (q: Query = {}) => http.get<PageResult<any>>(`/purchases${qs(q)}`).then((r) => r.data),
  purchase: (id: string) => http.get<any>(`/purchases/${id}`).then((r) => r.data),
  createPurchase: (payload: any) => http.post('/purchases', payload).then((r) => r.data),
  receivePurchase: (id: string, payload: any) => http.post(`/purchases/${id}/receive`, payload).then((r) => r.data),
  voidPurchase: (id: string, reason: string) => http.post(`/purchases/${id}/void`, { reason }).then((r) => r.data),
  sales: (q: Query = {}) => http.get<PageResult<any>>(`/sales${qs(q)}`).then((r) => r.data),
  sale: (id: string) => http.get<any>(`/sales/${id}`).then((r) => r.data),
  createSale: (payload: any, idemKey?: string) =>
    http.post('/sales', payload, idemKey ? { headers: { 'Idempotency-Key': idemKey } } : undefined).then((r) => r.data),
  voidSale: (id: string, reason: string) => http.post(`/sales/${id}/void`, { reason }).then((r) => r.data),
  createReturn: (id: string, payload: any, idemKey?: string) =>
    http.post(`/sales/${id}/returns`, payload, idemKey ? { headers: { 'Idempotency-Key': idemKey } } : undefined).then((r) => r.data),
  createRefund: (id: string, payload: any, idemKey?: string) =>
    http.post(`/sales/${id}/refunds`, payload, idemKey ? { headers: { 'Idempotency-Key': idemKey } } : undefined).then((r) => r.data),
};

export const stockApi = {
  inventory: (q: Query = {}) => http.get<PageResult<any> & { summary: { value_cents: number; kinds: number } }>(`/inventory${qs(q)}`).then((r) => r.data),
  low: (limit = 20) => http.get<{ rows: any[] }>(`/inventory/low${qs({ limit })}`).then((r) => r.data.rows),
  ledger: (q: Query = {}) => http.get<PageResult<any>>(`/inventory/ledger${qs(q)}`).then((r) => r.data),
  batches: (q: Query = {}) => http.get<PageResult<any>>(`/inventory/batches${qs(q)}`).then((r) => r.data),
  losses: (q: Query = {}) => http.get<PageResult<any>>(`/losses${qs(q)}`).then((r) => r.data),
  loss: (id: string) => http.get<any>(`/losses/${id}`).then((r) => r.data),
  createLoss: (payload: any, idemKey?: string) =>
    http.post('/losses', payload, idemKey ? { headers: { 'Idempotency-Key': idemKey } } : undefined).then((r) => r.data),
  voidLoss: (id: string, reason: string) => http.post(`/losses/${id}/void`, { reason }).then((r) => r.data),
  counts: (q: Query = {}) => http.get<PageResult<any>>(`/stock-counts${qs(q)}`).then((r) => r.data),
  count: (id: string) => http.get<any>(`/stock-counts/${id}`).then((r) => r.data),
  createCount: (payload: any, idemKey?: string) =>
    http.post('/stock-counts', payload, idemKey ? { headers: { 'Idempotency-Key': idemKey } } : undefined).then((r) => r.data),
  saveCountItems: (id: string, payload: any) => http.post(`/stock-counts/${id}/items`, payload).then((r) => r.data),
  confirmCount: (id: string, idemKey?: string) =>
    http.post(`/stock-counts/${id}/confirm`, {}, idemKey ? { headers: { 'Idempotency-Key': idemKey } } : undefined).then((r) => r.data),
  voidCount: (id: string, reason: string) => http.post(`/stock-counts/${id}/void`, { reason }).then((r) => r.data),
};

export const analyticsApi = {
  dashboard: (from?: string, to?: string) => http.get<any>(`/dashboard${qs({ from, to })}`).then((r) => r.data),
  salesDetail: (q: Query = {}) => http.get<PageResult<any> & { agg: any }>(`/reports/sales-detail${qs(q)}`).then((r) => r.data),
  lossDetail: (q: Query = {}) => http.get<PageResult<any> & { agg: any }>(`/reports/loss-detail${qs(q)}`).then((r) => r.data),
  productSummary: (q: Query = {}) => http.get<{ rows: any[] }>(`/reports/product-summary${qs(q)}`).then((r) => r.data.rows),
  audit: (q: Query = {}) => http.get<PageResult<any>>(`/audit${qs(q)}`).then((r) => r.data),
};

export const staffApi = {
  list: () => http.get<{ rows: any[] }>('/auth/staff').then((r) => r.data.rows),
  create: (payload: any) => http.post('/auth/staff', payload).then((r) => r.data),
  update: (id: string, payload: any) => http.patch(`/auth/staff/${id}`, payload).then((r) => r.data),
  resetPassword: (id: string, newPassword: string) => http.post(`/auth/staff/${id}/password`, { newPassword }).then((r) => r.data),
};

export const settingsApi = {
  get: () => http.get<any>('/auth/settings').then((r) => r.data),
  update: (payload: any) => http.patch('/auth/settings', payload).then((r) => r.data),
};

/** 导出下载地址（后端返回 CSV 文件） */
export const exportUrl = {
  products: (q: Query = {}) => `/api/products/export${qs(q)}`,
  purchases: (q: Query = {}) => `/api/purchases/export${qs(q)}`,
  sales: (q: Query = {}) => `/api/sales/export${qs(q)}`,
  inventory: (q: Query = {}) => `/api/inventory/export${qs(q)}`,
  losses: (q: Query = {}) => `/api/losses/export${qs(q)}`,
  ledger: (q: Query = {}) => `/api/inventory/ledger/export${qs(q)}`,
  salesDetail: (q: Query = {}) => `/api/reports/sales-detail/export${qs(q)}`,
  lossDetail: (q: Query = {}) => `/api/reports/loss-detail/export${qs(q)}`,
  productTemplate: () => '/api/products/template',
  openingTemplate: () => '/api/imports/opening-stock/template',
};

export function newIdemKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
