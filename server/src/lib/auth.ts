import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { writeAuditLog } from './audit.ts';

export type UserRole = 'COMMANDER' | 'OPERATOR' | 'AUDITOR';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  badgeId: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

const JWT_SECRET = process.env.JWT_SECRET || 'reliefgrid-stage3-dev-hmac-secret-key';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

function base64UrlDecode(input: string): string {
  return Buffer.from(input, 'base64url').toString('utf8');
}

export function signToken(user: AuthUser, ttlSeconds = 60 * 60 * 12): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      badgeId: user.badgeId,
      exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    })
  );
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function verifyToken(token: string): AuthUser | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(`${header}.${payload}`).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as {
      sub: string;
      email: string;
      name: string;
      role: UserRole;
      badgeId: string;
      exp: number;
    };
    if (!parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return {
      id: parsed.sub,
      email: parsed.email,
      name: parsed.name,
      role: parsed.role,
      badgeId: parsed.badgeId,
    };
  } catch {
    return null;
  }
}

export function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const queryToken = typeof req.query.token === 'string' ? req.query.token : null;
  if (queryToken) return queryToken;
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === 'rg_token') return decodeURIComponent(v.join('='));
    }
  }
  return null;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      writeAuditLog({
        actorId: req.user.id,
        actorRole: req.user.role,
        actorType: 'USER',
        action: `UNAUTHORIZED_${req.method}_${req.path}`,
        resourceType: 'RBAC_GUARD',
        resourceId: req.originalUrl,
        verdict: 'DENIED',
        details: { requiredRoles: allowedRoles },
      });
      res.status(403).json({
        error: `Access denied for role ${req.user.role}. Required: ${allowedRoles.join(' or ')}`,
      });
      return;
    }
    next();
  };
}
