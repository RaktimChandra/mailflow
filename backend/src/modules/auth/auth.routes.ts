import { randomBytes, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import { z } from 'zod';
import { env, googleAuthEnabled } from '../../config/env.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { logger } from '../../lib/logger.js';
import {
  createUser,
  findUserByEmail,
  findUserByGoogleSub,
  linkGoogleIdentity,
  refreshGoogleProfile,
} from '../users/user.repository.js';
import { currentUser, requireAuth } from './require-auth.js';
import { consumeFlowCookie, endSession, setFlowCookie, startSession } from './session.js';

export const authRouter = Router();

const GOOGLE_FLOW_COOKIE = 'mf_google_flow';
const googleRedirectUri = `${env.PUBLIC_APP_URL}/api/auth/google/callback`;
const google = new OAuth2Client({
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
  redirectUri: googleRedirectUri,
});

const loginPage = (error?: string) => `${env.PUBLIC_APP_URL}/login${error ? `?error=${encodeURIComponent(error)}` : ''}`;

const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

// ---------------------------------------------------------------- Google OAuth (authorization code + PKCE)

authRouter.get('/google', async (_req, res) => {
  if (!googleAuthEnabled) {
    res.redirect(loginPage('google_not_configured'));
    return;
  }
  const state = randomBytes(24).toString('base64url');
  const { codeVerifier, codeChallenge } = await google.generateCodeVerifierAsync();
  await setFlowCookie(res, GOOGLE_FLOW_COOKIE, { state, codeVerifier });
  res.redirect(
    google.generateAuthUrl({
      access_type: 'online',
      scope: ['openid', 'email', 'profile'],
      state,
      code_challenge_method: CodeChallengeMethod.S256,
      code_challenge: codeChallenge!,
      prompt: 'select_account',
    }),
  );
});

authRouter.get('/google/callback', async (req, res) => {
  const flow = await consumeFlowCookie<{ state?: string; codeVerifier?: string }>(req, res, GOOGLE_FLOW_COOKIE);
  const { code, state, error } = req.query as Record<string, string | undefined>;

  if (error) {
    res.redirect(loginPage(error === 'access_denied' ? 'google_cancelled' : 'google_failed'));
    return;
  }
  if (!flow?.state || !flow.codeVerifier || !state || !code || !safeEqual(flow.state, state)) {
    res.redirect(loginPage('google_session_expired'));
    return;
  }

  try {
    const { tokens } = await google.getToken({ code, codeVerifier: flow.codeVerifier });
    if (!tokens.id_token) throw new Error('Google returned no id_token');
    const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: env.GOOGLE_CLIENT_ID });
    const p = ticket.getPayload();
    if (!p?.sub || !p.email || !p.email_verified) {
      res.redirect(loginPage('google_email_unverified'));
      return;
    }

    const profile = { googleSub: p.sub, name: p.name ?? p.email.split('@')[0]!, avatarUrl: p.picture ?? null };
    let user = await findUserByGoogleSub(p.sub);
    if (user) {
      await refreshGoogleProfile(user.id, profile);
    } else {
      const byEmail = await findUserByEmail(p.email);
      if (byEmail) {
        // Google has just proven ownership of this address; any password set
        // before that proof is untrusted and is cleared.
        await linkGoogleIdentity(byEmail.id, profile, byEmail.googleSub === null);
        user = byEmail;
      } else {
        user = await createUser({ email: p.email, ...profile });
      }
    }

    await startSession(res, user.id);
    logger.info({ userId: user.id }, 'signed in with Google');
    res.redirect(`${env.PUBLIC_APP_URL}/scheduled`);
  } catch (err) {
    logger.error({ err }, 'Google sign-in failed');
    res.redirect(loginPage('google_failed'));
  }
});

// ---------------------------------------------------------------- email + password

const credentialLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: { code: 'rate_limited', message: 'Too many attempts. Try again in a few minutes.' } },
});

const registerSchema = z.object({
  name: z.string().trim().min(1, 'Enter your name').max(200),
  email: z.email('Enter a valid email address').transform((v) => v.toLowerCase()),
  password: z.string().min(8, 'Use at least 8 characters').max(200),
});
const loginSchema = z.object({
  email: z.email('Enter a valid email address').transform((v) => v.toLowerCase()),
  password: z.string().min(1, 'Enter your password').max(200),
});

// Compared against when the email is unknown, so response time does not reveal which emails exist.
const DUMMY_HASH = bcrypt.hashSync('mailflow-timing-equaliser', 12);

authRouter.post('/register', credentialLimiter, async (req, res) => {
  const body = registerSchema.parse(req.body);
  if (await findUserByEmail(body.email)) throw conflict('An account with this email already exists. Sign in instead.');
  const user = await createUser({ email: body.email, name: body.name, passwordHash: await bcrypt.hash(body.password, 12) });
  await startSession(res, user.id);
  res.status(201).json({ user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl } });
});

authRouter.post('/login', credentialLimiter, async (req, res) => {
  const body = loginSchema.parse(req.body);
  const user = await findUserByEmail(body.email);
  const ok = await bcrypt.compare(body.password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !user.passwordHash || !ok) {
    if (user && !user.passwordHash) throw badRequest('This account uses Google sign-in. Continue with Google instead.');
    throw new HttpError(401, 'invalid_credentials', 'Email or password is incorrect.');
  }
  await startSession(res, user.id);
  res.json({ user: { id: user.id, email: user.email, name: user.name, avatarUrl: user.avatarUrl } });
});

// ---------------------------------------------------------------- session

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: currentUser(req), providers: { google: googleAuthEnabled } });
});

authRouter.get('/providers', (_req, res) => {
  res.json({ google: googleAuthEnabled });
});

authRouter.post('/logout', (_req, res) => {
  endSession(res);
  res.status(204).end();
});
