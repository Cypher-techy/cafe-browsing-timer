/**
 * Authentication service: tenant registration, login, password recovery,
 * staff invitations. All credential handling is server-side (scrypt).
 */
import { hashPassword, verifyPassword, randomToken, sha256Hex } from '@cyberdeck/security';
import { withContext, UnauthorizedError, ConflictError, BadRequestError, NotFoundError } from '@lib/db';
import { audit } from '@lib/audit';
import { getMemberships, invalidateValidityCache, type MembershipRow } from '@lib/auth';

export interface RegisterInput {
  business_name: string;
  owner_name: string;
  email: string;
  phone?: string;
  password: string;
  location?: string;
  slug?: string;
}

export async function registerTenant(input: RegisterInput, ip?: string) {
  const { hash, salt } = hashPassword(input.password);
  const result = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query(
      `select tenant_id, user_id, slug from app.register_tenant($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        input.business_name, input.owner_name, input.email.toLowerCase(),
        input.phone ?? null, hash, salt, input.location ?? null, input.slug ?? null,
      ],
    );
    return res.rows[0] as { tenant_id: string; user_id: string; slug: string };
  }).catch((err: Error & { message: string }) => {
    if (err.message === 'email_already_registered') throw new ConflictError('email_already_registered');
    if (err.message === 'registration_closed') throw new ConflictError('registration_closed');
    throw err;
  });

  await audit({
    tenantId: result.tenant_id,
    action: 'tenant.register',
    entityType: 'tenant',
    entityId: result.tenant_id,
    actorUserId: result.user_id,
    actorLabel: input.owner_name,
    metadata: { email: input.email, ip },
  });

  return result;
}

export interface LoginResult {
  user_id: string;
  full_name: string;
  memberships: MembershipRow[];
  platform_role: string | null;
}

export async function login(email: string, password: string, ip?: string): Promise<LoginResult> {
  const cred = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query('select * from app.authenticate_user($1)', [email.toLowerCase()]);
    return res.rows[0] as
      | { user_id: string; password_hash: string; password_salt: string; status: string; locked_until: Date | null; failed_attempts: number }
      | undefined;
  });

  if (!cred) {
    // Constant-ish work even for unknown users to reduce user-enumeration timing signal
    hashPassword(password.length >= 8 ? password : `${password}xxxxxxxx`);
    throw new UnauthorizedError('invalid_credentials');
  }

  if (cred.status === 'locked' && cred.locked_until && new Date(cred.locked_until) > new Date()) {
    throw new UnauthorizedError('account_locked');
  }

  const ok = verifyPassword(password, cred.password_hash, cred.password_salt);
  if (!ok) {
    await withContext({ role: 'service' }, (c) => c.query('select app.record_failed_login($1)', [cred.user_id]));
    await audit({
      action: 'auth.login_failed', outcome: 'failure', actorUserId: cred.user_id,
      actorType: 'user', metadata: { email, ip },
    });
    throw new UnauthorizedError('invalid_credentials');
  }

  await withContext({ role: 'service' }, (c) =>
    c.query('select app.record_successful_login($1)', [cred.user_id]),
  );
  invalidateValidityCache(cred.user_id);

  const memberships = await getMemberships(cred.user_id);
  const platformRole = await withContext({ role: 'service' }, (c) =>
    c.query('select app.get_platform_role($1) as r', [cred.user_id]),
  ).then((r) => (r.rows[0]?.r as string) ?? null);

  const profile = await withContext({ role: 'service', userId: cred.user_id }, (c) =>
    c.query('select full_name from profiles where id = $1', [cred.user_id]),
  );
  const fullName = (profile.rows[0]?.full_name as string) ?? '';

  await audit({
    action: 'auth.login', actorUserId: cred.user_id, actorLabel: fullName,
    metadata: { email, ip, memberships: memberships.length },
  });

  return { user_id: cred.user_id, full_name: fullName, memberships, platform_role: platformRole };
}

export async function requestPasswordReset(email: string): Promise<{ token?: string }> {
  // Returns the token ONLY in non-production so the flow can be demonstrated
  // without SMTP. Production deployments must configure an email provider
  // (see docs/deployment.md) - the token is then delivered by email only.
  const token = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query('select app.create_password_reset($1) as t', [email.toLowerCase()]);
    return res.rows[0]?.t as string | null;
  });
  await audit({
    action: 'auth.password_reset_requested', actorType: 'system',
    metadata: { email, delivered: !token || process.env.NODE_ENV === 'production' ? 'email' : 'dev-response' },
  });
  if (!token) return {};
  if (process.env.NODE_ENV === 'production') return {};
  return { token };
}

export async function resetPassword(token: string, newPassword: string): Promise<void> {
  const { hash, salt } = hashPassword(newPassword);
  const userId = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query('select app.consume_password_reset($1, $2, $3) as u', [token, hash, salt]);
    return res.rows[0]?.u as string | undefined;
  }).catch((err: Error) => {
    if (err.message === 'invalid_or_expired_token') throw new BadRequestError('invalid_or_expired_token');
    throw err;
  });
  if (!userId) throw new BadRequestError('invalid_or_expired_token');
  invalidateValidityCache(userId);
  await audit({ action: 'auth.password_reset', actorUserId: userId, actorType: 'user' });
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const cred = await withContext({ role: 'service' }, (c) =>
    c.query('select * from app.user_credentials_by_id($1)', [userId]),
  ).then((r) => r.rows[0] as { password_hash: string; password_salt: string } | undefined);
  if (!cred || !verifyPassword(currentPassword, cred.password_hash, cred.password_salt)) {
    throw new UnauthorizedError('invalid_credentials');
  }
  const { hash, salt } = hashPassword(newPassword);
  await withContext({ role: 'service' }, (c) =>
    c.query('select app.set_user_password($1, $2, $3)', [userId, hash, salt]),
  );
  invalidateValidityCache(userId);
  await audit({ action: 'auth.password_changed', actorUserId: userId });
}

// --- Staff invitations -------------------------------------------------------

export interface InviteResult {
  token: string;
  invitation_id: string;
  expires_at: string;
}

export async function inviteAttendant(
  tenantId: string,
  owner: { id: string; fullName: string },
  input: { email: string; full_name: string; permissions?: Record<string, boolean> },
): Promise<InviteResult> {
  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

  // auth_users privileges are revoked from app_api entirely; look the email
  // up through the SECURITY DEFINER login helper, then check membership.
  const probe = await withContext({ role: 'service' }, (c) =>
    c.query(`select user_id from app.authenticate_user($1)`, [input.email.toLowerCase()]),
  );
  const existingUserId = probe.rows[0]?.user_id as string | undefined;
  if (existingUserId) {
    const member = await withContext({ role: 'service' }, (c) =>
      c.query(
        `select 1 from tenant_memberships
          where tenant_id = $1 and user_id = $2 and status = 'active'`,
        [tenantId, existingUserId],
      ),
    );
    if (member.rowCount) throw new ConflictError('already_a_member');
  }

  const row = await withContext({ userId: owner.id, tenantId, role: 'owner' }, async (c) => {
    const res = await c.query(
      `insert into staff_invitations (tenant_id, email, role, permissions, token_hash, invited_by, expires_at)
       values ($1, $2, 'attendant', $3::jsonb, $4, $5, $6)
       returning id, expires_at`,
      [
        tenantId, input.email.toLowerCase(),
        JSON.stringify(input.permissions ?? {}),
        sha256Hex(token), owner.id, expiresAt,
      ],
    );
    return res.rows[0] as { id: string; expires_at: string };
  }).catch((err: Error & { code?: string }) => {
    if (err.message.includes('uq_invitations_live_email') || err.code === '23505') {
      throw new ConflictError('invitation_already_exists');
    }
    throw err;
  });

  await withContext({ role: 'service' }, (c) =>
    c.query(
      `select app.notify($1, 'staff_invited', 'Attendant invited',
                         'An attendant invitation was created for ' || $2, 'info',
                         'invitation', $3::text, '{}'::jsonb, '{owner}')`,
      [tenantId, input.email, row.id],
    ),
  );
  await audit({
    tenantId, action: 'staff.invite', entityType: 'invitation', entityId: row.id,
    actorUserId: owner.id, actorLabel: owner.fullName,
    metadata: { email: input.email },
  });

  // Token returned once to the owner for manual delivery to the attendant
  // (email delivery requires SMTP - see docs).
  return { token, invitation_id: row.id, expires_at: row.expires_at };
}

export async function acceptInvitation(input: {
  token: string;
  full_name: string;
  password: string;
  phone?: string;
}): Promise<{ tenant_id: string; user_id: string }> {
  const { hash, salt } = hashPassword(input.password);
  const row = await withContext({ role: 'service' }, async (c) => {
    const res = await c.query(
      `select tenant_id, user_id from app.accept_staff_invitation($1, $2, $3, $4, $5)`,
      [input.token, input.full_name, hash, salt, input.phone ?? null],
    );
    return res.rows[0] as { tenant_id: string; user_id: string } | undefined;
  }).catch((err: Error) => {
    if (err.message === 'invalid_or_expired_invitation') throw new BadRequestError('invalid_or_expired_invitation');
    throw err;
  });
  if (!row) throw new BadRequestError('invalid_or_expired_invitation');
  await audit({
    tenantId: row.tenant_id, action: 'staff.invitation_accepted', actorUserId: row.user_id,
    actorLabel: input.full_name,
  });
  return row;
}

/** Used by tests: does this email exist? (never exposed via public API) */
export async function findUserByEmail(email: string): Promise<string | null> {
  const rows = await withContext({ role: 'service' }, (c) =>
    c.query('select user_id from app.authenticate_user($1)', [email.toLowerCase()]),
  );
  return (rows.rows[0]?.user_id as string) ?? null;
}

export { NotFoundError };
