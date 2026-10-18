import 'express-serve-static-core';
import type { Role } from '../auth/permissions.js';

export interface AuthContext {
  userId: string;
  merchantId: string;
  role: Role;
  username: string;
  name: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}
