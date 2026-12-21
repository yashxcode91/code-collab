import bcrypt from 'bcryptjs';
import {
  Prisma,
  User as DbUser,
  prisma,
} from '@codecollab/database';
import { LoginInput, RegisterInput, User } from '@codecollab/shared';
import { AppError } from '../../utils/AppError';
import { redis } from '../../lib/redis';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../utils/jwt';

const BCRYPT_SALT_ROUNDS = 12;

// Real cost-12 bcrypt hash used to keep failed-login response timing uniform
// when the user does not exist or is an OAuth-only account with passwordHash = null.
const DUMMY_PASSWORD_HASH =
  '$2b$12$qjD4DggasUMzpfCdibGx6OTbnzQm7SnqD2kXjdx0iErxi6E468po.';

/**
 * Converts a raw Prisma User row into the safe public @codecollab/shared User shape.
 * Explicitly strips passwordHash and normalizes enum/date formats.
 */
export const toPublicUser = (dbUser: DbUser): User => ({
  id: dbUser.id,
  email: dbUser.email,
  username: dbUser.username,
  ...(dbUser.avatarUrl ? { avatarUrl: dbUser.avatarUrl } : {}),
  role: dbUser.role === 'ADMIN' ? 'admin' : 'user',
  createdAt: dbUser.createdAt.toISOString(),
  updatedAt: dbUser.updatedAt.toISOString(),
});

/** Registers a local password user (`bcrypt` cost 12) and signs an initial session JWT & refresh token. */
export const registerUser = async (
  input: RegisterInput
): Promise<{ user: User; token: string; refreshToken: string }> => {
  // 1. Friendly uniqueness pre-checks before hashing password
  const existingEmail = await prisma.user.findUnique({
    where: { email: input.email },
  });
  if (existingEmail) {
    throw new AppError(
      409,
      'EMAIL_EXISTS',
      'An account with this email already exists'
    );
  }

  const existingUsername = await prisma.user.findUnique({
    where: { username: input.username },
  });
  if (existingUsername) {
    throw new AppError(
      409,
      'USERNAME_EXISTS',
      'This username is already taken'
    );
  }

  // 2. Hash password using bcrypt cost 12 (~250ms brute-force resistance per guess)
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_SALT_ROUNDS);

  // 3. Insert User row; Prisma `role` intentionally defaults to USER so body injection cannot elevate privileges
  try {
    const dbUser = await prisma.user.create({
      data: {
        email: input.email,
        username: input.username,
        passwordHash,
      },
    });

    const token = signAccessToken({ sub: dbUser.id, role: dbUser.role });
    const { refreshToken } = signRefreshToken(dbUser.id);
    return { user: toPublicUser(dbUser), token, refreshToken };
  } catch (err) {
    // Handle concurrent race condition where two identical signups arrive together
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === 'P2002'
    ) {
      const targets = Array.isArray(err.meta?.target)
        ? err.meta.target.map(String)
        : [];
      if (targets.includes('email')) {
        throw new AppError(
          409,
          'EMAIL_EXISTS',
          'An account with this email already exists'
        );
      }
      if (targets.includes('username')) {
        throw new AppError(
          409,
          'USERNAME_EXISTS',
          'This username is already taken'
        );
      }
      throw new AppError(
        409,
        'USER_ALREADY_EXISTS',
        'An account with these credentials already exists'
      );
    }
    throw err;
  }
};

/**
 * Authenticates via email or username.
 * Runs a constant-cost dummy bcrypt check on missing/OAuth-only accounts so attackers
 * cannot enumerate valid emails/usernames by measuring response latency.
 */
export const loginUser = async (
  input: LoginInput
): Promise<{ user: User; token: string; refreshToken: string }> => {
  // Choose unique index (`email` vs `username`) dynamically based on `@` presence
  const dbUser = input.identifier.includes('@')
    ? await prisma.user.findUnique({ where: { email: input.identifier } })
    : await prisma.user.findUnique({ where: { username: input.identifier } });

  // OAuth-only users have `passwordHash = null`; still burn equal bcrypt CPU time before throwing uniform 401
  if (!dbUser || !dbUser.passwordHash) {
    await bcrypt.compare(input.password, DUMMY_PASSWORD_HASH);
    throw new AppError(
      401,
      'INVALID_CREDENTIALS',
      'Invalid email/username or password'
    );
  }

  const isPasswordValid = await bcrypt.compare(
    input.password,
    dbUser.passwordHash
  );
  if (!isPasswordValid) {
    throw new AppError(
      401,
      'INVALID_CREDENTIALS',
      'Invalid email/username or password'
    );
  }

  const token = signAccessToken({ sub: dbUser.id, role: dbUser.role });
  const { refreshToken } = signRefreshToken(dbUser.id);
  return { user: toPublicUser(dbUser), token, refreshToken };
};

/** Revokes a refresh token by recording its unique jti in Redis until expiration. */
export const revokeRefreshToken = async (
  rawToken: string,
  options?: { failClosed?: boolean }
): Promise<void> => {
  let payload;
  try {
    payload = verifyRefreshToken(rawToken);
  } catch {
    return;
  }

  if (!payload.jti) return;

  if (redis.status !== 'ready') {
    if (options?.failClosed) {
      throw new AppError(
        503,
        'AUTH_SERVICE_UNAVAILABLE',
        'Unable to verify session revocation state'
      );
    }
    return;
  }

  try {
    await redis.set(
      `codecollab:revoked_refresh:${payload.jti}`,
      '1',
      'EX',
      30 * 24 * 60 * 60
    );
  } catch {
    if (options?.failClosed) {
      throw new AppError(
        503,
        'AUTH_SERVICE_UNAVAILABLE',
        'Unable to verify session revocation state'
      );
    }
  }
};

/**
 * Checks whether a refresh token jti has been revoked.
 * Fails closed when Redis is unreachable so revocation state cannot be bypassed during outages.
 */
export const isRefreshTokenRevoked = async (jti: string): Promise<boolean> => {
  if (redis.status !== 'ready') {
    throw new AppError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      'Unable to verify session revocation state'
    );
  }

  try {
    const exists = await redis.exists(`codecollab:revoked_refresh:${jti}`);
    return exists === 1;
  } catch {
    throw new AppError(
      503,
      'AUTH_SERVICE_UNAVAILABLE',
      'Unable to verify session revocation state'
    );
  }
};

/**
 * Validates a long-lived refresh token and issues a fresh rotated token pair.
 * Ensures the user account is still valid in the database and revokes the old token.
 */
export const rotateRefreshToken = async (
  rawToken: string
): Promise<{ user: User; accessToken: string; refreshToken: string }> => {
  let payload;
  try {
    payload = verifyRefreshToken(rawToken);
  } catch {
    throw new AppError(
      401,
      'INVALID_REFRESH_TOKEN',
      'Refresh token is invalid or expired'
    );
  }

  const isRevoked = await isRefreshTokenRevoked(payload.jti);
  if (isRevoked) {
    throw new AppError(
      401,
      'INVALID_REFRESH_TOKEN',
      'Refresh token has been revoked'
    );
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: payload.sub },
  });

  if (!dbUser) {
    throw new AppError(
      401,
      'USER_NOT_FOUND',
      'The user session is no longer active'
    );
  }

  // Enforce single-use refresh token rotation: invalidate old token (fail closed if Redis is down)
  await revokeRefreshToken(rawToken, { failClosed: true });

  const accessToken = signAccessToken({ sub: dbUser.id, role: dbUser.role });
  const { refreshToken: newRefreshToken } = signRefreshToken(dbUser.id);

  return {
    user: toPublicUser(dbUser),
    accessToken,
    refreshToken: newRefreshToken,
  };
};

/** Fetches a user by ID for session rehydration (`GET /api/auth/me` & `requireAuth`). */
export const getUserById = async (userId: string): Promise<User | null> => {
  const dbUser = await prisma.user.findUnique({
    where: { id: userId },
  });
  return dbUser ? toPublicUser(dbUser) : null;
};
