import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env, resolveJwtSecret } from '../env.js';
import { Role } from './permissions.js';

export interface TokenPayload {
  sub: string;
  merchantId: string;
  role: Role;
  username: string;
  name: string;
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  return bcrypt.compareSync(plain, hash);
}

export function signToken(payload: TokenPayload): string {
  return jwt.sign(payload, resolveJwtSecret(), { expiresIn: env.JWT_EXPIRES_IN } as jwt.SignOptions);
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const decoded = jwt.verify(token, resolveJwtSecret()) as unknown as TokenPayload;
    if (!decoded?.sub || !decoded?.merchantId || !decoded?.role) return null;
    return decoded;
  } catch {
    return null;
  }
}

/** 密码强度：第一版要求 8 位以上，且不能是纯数字 */
export function validatePassword(password: string): string | null {
  if (!password || password.length < 8) return '密码至少 8 位';
  if (/^\d+$/.test(password)) return '密码不能全是数字';
  return null;
}

/**
 * 演示/默认账号的初始密码在首次创建时由管理员设定。
 * 这里只提供强度校验，不内置任何明文口令常量。
 */
