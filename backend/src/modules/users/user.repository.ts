import { execute, query, type Row } from '../../infra/db.js';

export interface User {
  id: number;
  email: string;
  name: string;
  avatarUrl: string | null;
  googleSub: string | null;
  passwordHash: string | null;
}

interface UserRow extends Row {
  id: number;
  email: string;
  name: string;
  avatar_url: string | null;
  google_sub: string | null;
  password_hash: string | null;
}

const toUser = (r: UserRow): User => ({
  id: Number(r.id),
  email: r.email,
  name: r.name,
  avatarUrl: r.avatar_url,
  googleSub: r.google_sub,
  passwordHash: r.password_hash,
});

const COLUMNS = 'id, email, name, avatar_url, google_sub, password_hash';

export async function findUserById(id: number): Promise<User | null> {
  const [row] = await query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE id = ?`, [id]);
  return row ? toUser(row) : null;
}

export async function findUserByEmail(email: string): Promise<User | null> {
  const [row] = await query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE email = ?`, [email.toLowerCase()]);
  return row ? toUser(row) : null;
}

export async function findUserByGoogleSub(sub: string): Promise<User | null> {
  const [row] = await query<UserRow>(`SELECT ${COLUMNS} FROM users WHERE google_sub = ?`, [sub]);
  return row ? toUser(row) : null;
}

export async function createUser(input: {
  email: string;
  name: string;
  avatarUrl?: string | null;
  googleSub?: string | null;
  passwordHash?: string | null;
}): Promise<User> {
  const result = await execute(
    'INSERT INTO users (email, name, avatar_url, google_sub, password_hash) VALUES (?, ?, ?, ?, ?)',
    [input.email.toLowerCase(), input.name, input.avatarUrl ?? null, input.googleSub ?? null, input.passwordHash ?? null],
  );
  const user = await findUserById(result.insertId);
  if (!user) throw new Error('User vanished after insert');
  return user;
}

/**
 * Links a verified Google identity to an existing account. The password is
 * cleared when the account was never proven to own the address: otherwise an
 * attacker could pre-register a victim's email and keep a backdoor password
 * after the real owner signs in with Google (account pre-hijacking).
 */
export async function linkGoogleIdentity(
  userId: number,
  profile: { googleSub: string; name: string; avatarUrl: string | null },
  clearPassword: boolean,
): Promise<void> {
  await execute(
    `UPDATE users SET google_sub = ?, name = ?, avatar_url = ?${clearPassword ? ', password_hash = NULL' : ''} WHERE id = ?`,
    [profile.googleSub, profile.name, profile.avatarUrl, userId],
  );
}

export async function refreshGoogleProfile(userId: number, profile: { name: string; avatarUrl: string | null }): Promise<void> {
  await execute('UPDATE users SET name = ?, avatar_url = ? WHERE id = ?', [profile.name, profile.avatarUrl, userId]);
}
