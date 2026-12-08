import { SignJWT, jwtVerify } from 'jose';

/**
 * Three token kinds, kept apart by audience so one can never be used as the other:
 *   session  12 h, carried in an httpOnly cookie (web) or a Bearer header (Windows app)
 *   invite   7 days, lets one specific person set their first password
 *   reset    1 hour, lets one specific person replace a forgotten password
 *
 * A session carries `pv`, a fingerprint of the password hash: changing or resetting the
 * password changes the hash, which ends every older session. It also carries `sv`, the
 * user's session version, which "sign out everywhere" raises. A reset token carries `pv`
 * too, so it stops working once it has been used (the hash it was made for is gone).
 */

const SESSION_AUDIENCE = 'school-erp:session';
const INVITE_AUDIENCE = 'school-erp:invite';
const RESET_AUDIENCE = 'school-erp:reset';
export const SESSION_TTL_SECONDS = 12 * 60 * 60;
const INVITE_TTL = '7d';
export const RESET_TTL_MINUTES = 60;

const key = (secret: string) => new TextEncoder().encode(secret);

export function passwordVersion(passwordHash: string): string {
  return passwordHash.slice(-12);
}

export interface SessionClaims {
  userId: string;
  pv: string;
  sv: number;
}

/** Sign a session for this user as they are now (password and session version). */
export function sessionFor(user: { id: string; passwordHash: string; sessionVersion: number | null }, secret: string): Promise<string> {
  return signSession(user.id, passwordVersion(user.passwordHash), user.sessionVersion ?? 0, secret);
}

export async function signSession(userId: string, pv: string, sv: number, secret: string): Promise<string> {
  return new SignJWT({ pv, sv })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience(SESSION_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(key(secret));
}

export async function verifySession(token: string, secret: string): Promise<SessionClaims | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { audience: SESSION_AUDIENCE, algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || typeof payload.pv !== 'string') return null;
    // Sessions signed before `sv` existed count as version 0.
    const sv = payload.sv === undefined ? 0 : payload.sv;
    if (typeof sv !== 'number') return null;
    return { userId: payload.sub, pv: payload.pv, sv };
  } catch {
    return null;
  }
}

export async function signInvite(userId: string, secret: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setAudience(INVITE_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(INVITE_TTL)
    .sign(key(secret));
}

export async function verifyInvite(token: string, secret: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { audience: INVITE_AUDIENCE, algorithms: ['HS256'] });
    return typeof payload.sub === 'string' ? payload.sub : null;
  } catch {
    return null;
  }
}

export async function signReset(user: { id: string; passwordHash: string }, secret: string): Promise<string> {
  return new SignJWT({ pv: passwordVersion(user.passwordHash) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setAudience(RESET_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${RESET_TTL_MINUTES}m`)
    .sign(key(secret));
}

/** The user a reset link is for, and the password it may replace; null if it's bad or expired. */
export async function verifyReset(token: string, secret: string): Promise<{ userId: string; pv: string } | null> {
  try {
    const { payload } = await jwtVerify(token, key(secret), { audience: RESET_AUDIENCE, algorithms: ['HS256'] });
    if (typeof payload.sub !== 'string' || typeof payload.pv !== 'string') return null;
    return { userId: payload.sub, pv: payload.pv };
  } catch {
    return null;
  }
}
