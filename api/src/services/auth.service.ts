import bcrypt from 'bcryptjs';
import { isPgError, PG, pool } from '../db/pool.js';
import type { AuthUser } from '../middleware/auth.js';
import { conflict, HttpError, unauthorized } from '../middleware/errors.js';

export interface PublicUser extends AuthUser {
  email: string;
}

const USER_COLUMNS = 'id, name, email, role';

export async function signup(name: string, email: string, password: string): Promise<PublicUser> {
  const hash = await bcrypt.hash(password, 10);
  try {
    const { rows } = await pool.query<PublicUser>(
      `insert into users (name, email, password_hash) values ($1, $2, $3) returning ${USER_COLUMNS}`,
      [name.trim(), email.trim().toLowerCase(), hash],
    );
    return rows[0];
  } catch (err) {
    if (isPgError(err, PG.uniqueViolation)) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
    throw err;
  }
}

export async function login(email: string, password: string): Promise<PublicUser> {
  const { rows } = await pool.query<PublicUser & { password_hash: string }>(
    `select ${USER_COLUMNS}, password_hash from users where email = $1`,
    [email.trim().toLowerCase()],
  );
  const user = rows[0];
  // same error for unknown email and wrong password, so emails can't be probed
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(401, 'BAD_CREDENTIALS', 'Wrong email or password');
  }
  const { password_hash: _hash, ...rest } = user;
  return rest;
}

export async function findUser(id: number): Promise<PublicUser> {
  const { rows } = await pool.query<PublicUser>(`select ${USER_COLUMNS} from users where id = $1`, [id]);
  if (!rows[0]) throw unauthorized();
  return rows[0];
}
