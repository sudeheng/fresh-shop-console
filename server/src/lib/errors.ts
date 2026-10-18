/** 统一业务错误：带稳定错误码，便于前端给出明确原因 */
export class AppError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, 'BAD_REQUEST', message, details);
export const unauthorized = (message = '请先登录') =>
  new AppError(401, 'UNAUTHORIZED', message);
export const forbidden = (message = '当前角色没有该操作权限') =>
  new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = '记录不存在或不属于当前商户') =>
  new AppError(404, 'NOT_FOUND', message);
export const conflict = (message: string, details?: unknown) =>
  new AppError(409, 'CONFLICT', message, details);
export const bizError = (message: string, code = 'BUSINESS_RULE', details?: unknown) =>
  new AppError(422, code, message, details);
