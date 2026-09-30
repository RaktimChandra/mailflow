import type { NextFunction, Request, Response } from 'express';
import { env } from '../../config/env.js';
import { unauthorized } from '../../lib/errors.js';
import { findUserById, type User } from '../users/user.repository.js';
import { readSessionUserId } from './session.js';

export type AuthUser = Pick<User, 'id' | 'email' | 'name' | 'avatarUrl'>;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

async function resolveUser(req: Request): Promise<AuthUser | null> {
  const userId = await readSessionUserId(req);
  if (!userId) return null;
  const user = await findUserById(userId);
  return user ? { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl } : null;
}

/** For JSON API routes: 401 when there is no valid session. */
export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const user = await resolveUser(req);
  if (!user) throw unauthorized();
  req.user = user;
  next();
}

/** For browser navigations (OAuth hops): bounce to the login page instead. */
export async function requireAuthOrRedirect(req: Request, res: Response, next: NextFunction): Promise<void> {
  const user = await resolveUser(req);
  if (!user) {
    res.redirect(`${env.PUBLIC_APP_URL}/login`);
    return;
  }
  req.user = user;
  next();
}

export function currentUser(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}
