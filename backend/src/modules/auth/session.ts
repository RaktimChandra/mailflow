import type { Request, Response } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { env, secureCookies } from '../../config/env.js';

const secret = new TextEncoder().encode(env.SESSION_SECRET);
const ISSUER = 'mailflow';
export const SESSION_COOKIE = 'mf_session';
const SESSION_TTL_S = 7 * 24 * 3600;

const baseCookie = { httpOnly: true, secure: secureCookies, sameSite: 'lax' as const, path: '/' };

export async function signToken(payload: Record<string, unknown>, audience: string, ttlSeconds: number): Promise<string> {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(secret);
}

export async function verifyToken<T extends Record<string, unknown>>(token: string, audience: string): Promise<T | null> {
  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER, audience, algorithms: ['HS256'] });
    return payload as T;
  } catch {
    return null;
  }
}

export async function startSession(res: Response, userId: number): Promise<void> {
  const token = await signToken({ sub: String(userId) }, 'session', SESSION_TTL_S);
  res.cookie(SESSION_COOKIE, token, { ...baseCookie, maxAge: SESSION_TTL_S * 1000 });
}

export function endSession(res: Response): void {
  res.clearCookie(SESSION_COOKIE, baseCookie);
}

export async function readSessionUserId(req: Request): Promise<number | null> {
  const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
  if (!token) return null;
  const payload = await verifyToken<{ sub?: string }>(token, 'session');
  const id = Number(payload?.sub);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Short-lived, signed, httpOnly cookie for OAuth round trips (state, PKCE verifier, nonce). */
export async function setFlowCookie(res: Response, name: string, payload: Record<string, unknown>): Promise<void> {
  const token = await signToken(payload, name, 600);
  res.cookie(name, token, { ...baseCookie, maxAge: 600_000 });
}

export async function consumeFlowCookie<T extends Record<string, unknown>>(req: Request, res: Response, name: string): Promise<T | null> {
  const token = req.cookies?.[name] as string | undefined;
  res.clearCookie(name, baseCookie);
  return token ? verifyToken<T>(token, name) : null;
}
