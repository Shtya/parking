import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from '../lib/zod';
import { prisma } from '../lib/prisma';
import { env, isProd } from '../lib/env';
import { createRouter, route } from '../lib/route';
import { unauthorized, badRequest } from '../lib/errors';
import { StrongPassword } from '../lib/password';
import { logger } from '../lib/logger';
import { emailChannel } from './notifications/channels';
import { audit } from '../lib/audit';
import { rateLimit } from '../lib/rate-limit';
import type { ApiResponse } from '../lib/http';
import { ACCESS_COOKIE, REFRESH_COOKIE, signAccessToken, type AuthUser } from '../middleware/auth';
import { effectivePermissions } from '../lib/permissions';

export const authRouter = createRouter();
const BASE = '/api/auth';

const hash = (t: string) => crypto.createHash('sha256').update(t).digest('hex');

function sessionCookieBase() {
  return { httpOnly: true, sameSite: 'lax' as const, secure: isProd(), path: '/' };
}

/** Same attributes as when the cookies were set, so the browser actually drops them (including Secure on Vercel). */
function clearSession(res: ApiResponse) {
  const base = sessionCookieBase();
  res.clearCookie(ACCESS_COOKIE, base);
  res.clearCookie(REFRESH_COOKIE, base);
}

async function issueTokens(res: ApiResponse, user: AuthUser) {
  const accessToken = signAccessToken(user);
  const refreshToken = crypto.randomBytes(48).toString('hex');
  const expiresAt = new Date(Date.now() + env.JWT_REFRESH_TTL_DAYS * 86_400_000);
  await prisma.refreshToken.create({ data: { userId: user.id, tokenHash: hash(refreshToken), expiresAt } });
  const base = sessionCookieBase();
  res.cookie(ACCESS_COOKIE, accessToken, { ...base, maxAge: 15 * 60 * 1000 });
  res.cookie(REFRESH_COOKIE, refreshToken, { ...base, expires: expiresAt });
  return { accessToken, refreshToken, expiresAt };
}

const publicUser = (u: { id: string; email: string; name: string; role: AuthUser['role']; locale: string; phone: string | null; receiveReminders: boolean; mustChangePassword: boolean }) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, locale: u.locale, phone: u.phone, receiveReminders: u.receiveReminders, mustChangePassword: u.mustChangePassword,
});

route(
  authRouter, BASE,
  {
    method: 'post', path: '/login', tag: 'Auth', summary: 'Login with email & password', auth: false, status: 200,
    body: z.object({ email: z.string().email().toLowerCase(), password: z.string().min(1) }).openapi('LoginRequest'),
  },
  async ({ body, req, res }) => {
    rateLimit(`login:${req.ip}`, 20, 15 * 60 * 1000);
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (!user || !user.isActive || !(await bcrypt.compare(body.password, user.passwordHash))) throw unauthorized('Invalid email or password');
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const tokens = await issueTokens(res, user);
    await audit(user.id, 'LOGIN', 'User', user.id);
    return { user: publicUser(user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  },
);

route(
  authRouter, BASE,
  {
    method: 'post', path: '/refresh', tag: 'Auth', summary: 'Rotate refresh token and get a new access token', auth: false, status: 200,
    body: z.object({ refreshToken: z.string().optional() }),
  },
  async ({ body, req, res }) => {
    const token = body.refreshToken ?? req.cookies[REFRESH_COOKIE];
    if (!token) {
      clearSession(res);
      throw unauthorized('Missing refresh token');
    }
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash: hash(token) }, include: { user: true } });
    if (!stored || stored.revokedAt || stored.expiresAt < new Date() || !stored.user.isActive) {
      clearSession(res);
      throw unauthorized('Invalid refresh token');
    }
    await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
    const tokens = await issueTokens(res, stored.user);
    return { user: publicUser(stored.user), accessToken: tokens.accessToken, refreshToken: tokens.refreshToken };
  },
);

route(
  authRouter, BASE,
  { method: 'post', path: '/logout', tag: 'Auth', summary: 'Logout (revokes refresh token, clears cookies)', auth: false, status: 200 },
  async ({ req, res }) => {
    const token = req.cookies[REFRESH_COOKIE];
    if (token) await prisma.refreshToken.updateMany({ where: { tokenHash: hash(token) }, data: { revokedAt: new Date() } });
    clearSession(res);
    return { ok: true };
  },
);

route(authRouter, BASE, { method: 'get', path: '/me', tag: 'Auth', summary: 'Current user profile' }, async ({ user }) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  return publicUser(u);
});

route(authRouter, BASE, { method: 'get', path: '/me/permissions', tag: 'Auth', summary: 'My effective permissions (what I can do, and what needs approval)' }, async ({ user }) => effectivePermissions(user.id));

route(
  authRouter, BASE,
  {
    method: 'patch', path: '/me', tag: 'Auth', summary: 'Update own profile / password',
    body: z.object({
      name: z.string().min(2).optional(),
      phone: z.string().max(30).nullable().optional(),
      locale: z.enum(['ar', 'en']).optional(),
      receiveReminders: z.boolean().optional(),
      currentPassword: z.string().optional(),
      newPassword: StrongPassword.optional(),
    }),
  },
  async ({ user, body, res }) => {
    const { currentPassword, newPassword, ...rest } = body;
    const data: Record<string, unknown> = { ...rest };
    if (newPassword) {
      const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      if (!currentPassword || !(await bcrypt.compare(currentPassword, u.passwordHash))) throw badRequest('Current password is incorrect');
      if (await bcrypt.compare(newPassword, u.passwordHash)) throw badRequest('Choose a new password different from the current one', undefined, 'SAME_PASSWORD');
      data.passwordHash = await bcrypt.hash(newPassword, 10);
      data.mustChangePassword = false;
    }
    const u = await prisma.user.update({ where: { id: user.id }, data });
    if (newPassword) {
      // fresh session without the "must change password" mark; other sessions are signed out
      await prisma.refreshToken.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
      await issueTokens(res, u);
      await audit(u.id, 'PASSWORD_CHANGE', 'User', u.id);
    }
    return publicUser(u);
  },
);

// ── forgot password: e-mailed single-use link ──

const RESET_TTL_MIN = 30;

/** Base address for links in e-mails: configured app URL, otherwise the address the request came to. */
const appOrigin = (url: URL) => (env.APP_URL || url.origin).replace(/\/$/, '');

route(
  authRouter, BASE,
  {
    method: 'post', path: '/forgot', tag: 'Auth', auth: false, status: 200,
    summary: 'Send a password-reset link by e-mail',
    description: 'Always answers ok (whether or not the address exists) so accounts cannot be probed. The link is valid for 30 minutes and works once.',
    body: z.object({ email: z.string().email().toLowerCase() }),
  },
  async ({ body, req }) => {
    rateLimit(`forgot:${req.ip}`, 5, 15 * 60 * 1000);
    const user = await prisma.user.findUnique({ where: { email: body.email } });
    if (user?.isActive) {
      const token = crypto.randomBytes(32).toString('hex');
      await prisma.passwordResetToken.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
      await prisma.passwordResetToken.create({ data: { userId: user.id, tokenHash: hash(token), expiresAt: new Date(Date.now() + RESET_TTL_MIN * 60_000) } });
      const link = `${appOrigin(req.url)}/reset-password?token=${token}`;
      const ar = user.locale !== 'en';
      const subject = ar ? 'إعادة تعيين كلمة المرور — المنصة الرئيسية' : 'Reset your password — Main Platform';
      const text = ar
        ? `مرحباً ${user.name}،\n\nطلبت إعادة تعيين كلمة المرور. افتح الرابط التالي خلال ${RESET_TTL_MIN} دقيقة:\n${link}\n\nإذا لم تطلب ذلك فتجاهل هذه الرسالة.`
        : `Hello ${user.name},\n\nYou asked to reset your password. Open this link within ${RESET_TTL_MIN} minutes:\n${link}\n\nIf you did not ask for this, ignore this e-mail.`;
      const sent = await emailChannel.send({ to: user.email, subject, text });
      if (sent.status !== 'SENT') logger.warn({ userId: user.id, status: sent.status }, 'password reset e-mail not sent');
      await audit(user.id, 'PASSWORD_RESET_REQUEST', 'User', user.id, { email: sent.status });
    }
    return { ok: true };
  },
);

route(
  authRouter, BASE,
  {
    method: 'post', path: '/reset', tag: 'Auth', auth: false, status: 200, summary: 'Set a new password with the e-mailed link',
    body: z.object({ token: z.string().min(20).max(200), password: StrongPassword }),
  },
  async ({ body, req }) => {
    rateLimit(`reset:${req.ip}`, 20, 15 * 60 * 1000);
    const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: hash(body.token) }, include: { user: true } });
    if (!row || row.usedAt || row.expiresAt < new Date() || !row.user.isActive) throw badRequest('This link is invalid or has expired — ask for a new one', undefined, 'RESET_LINK_INVALID');
    await prisma.$transaction([
      prisma.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await bcrypt.hash(body.password, 10), mustChangePassword: false } }),
      prisma.refreshToken.updateMany({ where: { userId: row.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await audit(row.userId, 'PASSWORD_RESET', 'User', row.userId);
    return { ok: true };
  },
);
