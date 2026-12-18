import { z } from 'zod';
import { passwordPolicy } from './password.js';

const email = z.string().trim().toLowerCase().email().max(254);

export const registerSchema = z.object({
  email,
  password: passwordPolicy,
  name: z.string().trim().min(1).max(100),
  organizationName: z.string().trim().min(1).max(100),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordPolicy,
});

export const sessionIdParams = z.object({ id: z.string().min(1).max(64) });
