import { z } from './zod';

/**
 * Password rules (client feedback 4): at least 8 characters, one lowercase, one uppercase,
 * one number and one special character. Used for new users, admin resets, changes and reset links.
 */
export const PASSWORD_RULES = [
  { key: 'length', test: (p: string) => p.length >= 8 },
  { key: 'lower', test: (p: string) => /[a-z]/.test(p) },
  { key: 'upper', test: (p: string) => /[A-Z]/.test(p) },
  { key: 'number', test: (p: string) => /\d/.test(p) },
  { key: 'special', test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const;

export const isStrongPassword = (p: string) => PASSWORD_RULES.every((r) => r.test(p));

export const StrongPassword = z
  .string()
  .max(128)
  .refine(isStrongPassword, { message: 'Password needs 8+ characters with a lowercase letter, an uppercase letter, a number and a special character (!@#$%^&*)' });
