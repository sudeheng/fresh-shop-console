import pino from 'pino';
import { env } from '../env.js';

/** 日志中禁止出现密码、令牌、Cookie 等敏感信息 */
export const logger = pino({
  level: env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["set-cookie"]',
      'headers.authorization',
      'headers.cookie',
      'password',
      'password_hash',
      'newPassword',
      'oldPassword',
      'token',
      '*.password',
      '*.password_hash',
      '*.token',
    ],
    censor: '[REDACTED]',
  },
});

export function auditLogger() {
  return logger.child({ scope: 'audit' });
}
