import { z } from 'zod';

/** Membership role within an organization. */
export const RoleSchema = z.enum(['owner', 'member']);
export type Role = z.infer<typeof RoleSchema>;

/** Shared email rule: trimmed, lower-cased so uniqueness is case-insensitive. */
const EmailSchema = z.string().trim().toLowerCase().email().max(254);

export const SignupRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(12).max(128),
  orgName: z.string().trim().min(2).max(80),
});
export type SignupRequest = z.infer<typeof SignupRequestSchema>;

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  // Login only requires non-empty and caps the length (DoS guard). The min 12 is enforced at
  // signup only, so a wrong short password gets the generic 401 instead of a revealing 400.
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const MeResponseSchema = z.object({
  user: z.object({ id: z.string().uuid(), email: z.string().email() }),
  org: z.object({ id: z.string().uuid(), name: z.string() }),
  role: RoleSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** GET /v1/org: the organization and its members (emails come from org_member_directory). */
export const OrgResponseSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  members: z.array(z.object({ userId: z.string().uuid(), email: z.string().email(), role: RoleSchema })),
});
export type OrgResponse = z.infer<typeof OrgResponseSchema>;
