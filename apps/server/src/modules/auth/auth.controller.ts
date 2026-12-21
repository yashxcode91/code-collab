import { createHash } from 'node:crypto';
import { RequestHandler } from 'express';
import {
  ApiResponse,
  AuthResponse,
  LoginInput,
  RegisterInput,
} from '@codecollab/shared';
import { AppError } from '../../utils/AppError';
import { getAllowedOrigin } from '../../middleware/csrf.middleware';
import { disconnectSocketsByTokenHash } from '../../realtime/socketServer';
import {
  AUTH_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
  OAuthProviderKey,
  REFRESH_COOKIE_NAME,
  getAuthCookieMaxAgeMs,
  getAuthCookieOptions,
  getOAuthStateCookieMaxAgeMs,
  getOAuthStateCookieOptions,
  getRefreshCookieMaxAgeMs,
  getRefreshCookieOptions,
  verifyAccessToken,
} from '../../utils/jwt';
import {
  getUserById,
  loginUser,
  registerUser,
  revokeRefreshToken,
  rotateRefreshToken,
} from './auth.service';
import {
  OAuthFlowError,
  completeOAuthCallback,
  createOAuthAuthorizationRequest,
} from './oauth.service';

/**
 * Registers a user and stores the JWT inside an HttpOnly cookie (never in JSON body,
 * so frontend JS/XSS cannot steal session tokens).
 */
export const registerController: RequestHandler = async (req, res) => {
  // req.body is already validated & normalized (trim/lowercase) by validateBody(RegisterSchema)
  const input = req.body as RegisterInput;
  const { user, token, refreshToken } = await registerUser(input);

  // Store JWT access token in an HttpOnly cookie
  res.cookie(AUTH_COOKIE_NAME, token, {
    ...getAuthCookieOptions(),
    maxAge: getAuthCookieMaxAgeMs(),
  });

  // Store long-lived refresh token in a restricted /api/auth HttpOnly cookie
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...getRefreshCookieOptions(),
    maxAge: getRefreshCookieMaxAgeMs(),
  });

  const response: ApiResponse<AuthResponse> = {
    success: true,
    data: { user },
  };
  res.status(201).json(response);
};

/** Authenticates credentials and sets the HttpOnly JWT session and refresh cookies. */
export const loginController: RequestHandler = async (req, res) => {
  const input = req.body as LoginInput;
  const { user, token, refreshToken } = await loginUser(input);

  // Set the browser's session cookie with matching expiration maxAge
  res.cookie(AUTH_COOKIE_NAME, token, {
    ...getAuthCookieOptions(),
    maxAge: getAuthCookieMaxAgeMs(),
  });

  // Set the long-lived refresh token cookie (30 days)
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...getRefreshCookieOptions(),
    maxAge: getRefreshCookieMaxAgeMs(),
  });

  const response: ApiResponse<AuthResponse> = {
    success: true,
    data: { user },
  };
  res.status(200).json(response);
};

/** Rotates the long-lived refresh token and issues a fresh short-lived access token. */
export const refreshTokenController: RequestHandler = async (req, res) => {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (!rawRefreshToken || typeof rawRefreshToken !== 'string') {
    throw new AppError(
      401,
      'REFRESH_TOKEN_REQUIRED',
      'No refresh token provided in session'
    );
  }

  const { user, accessToken, refreshToken } = await rotateRefreshToken(
    rawRefreshToken
  );

  // Set fresh rotated access token cookie
  res.cookie(AUTH_COOKIE_NAME, accessToken, {
    ...getAuthCookieOptions(),
    maxAge: getAuthCookieMaxAgeMs(),
  });

  // Rotate and set new refresh token cookie
  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    ...getRefreshCookieOptions(),
    maxAge: getRefreshCookieMaxAgeMs(),
  });

  const response: ApiResponse<AuthResponse> = {
    success: true,
    data: { user },
  };
  res.status(200).json(response);
};

/** Clears the HttpOnly auth cookies and evicts active WebSocket sessions bound to that token. */
export const logoutController: RequestHandler = async (req, res) => {
  const token =
    typeof req.cookies?.[AUTH_COOKIE_NAME] === 'string'
      ? req.cookies[AUTH_COOKIE_NAME]
      : null;
  if (token) {
    const tokenHash = createHash('sha256').update(token, 'utf8').digest('hex');
    await disconnectSocketsByTokenHash(tokenHash);
  }

  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof rawRefreshToken === 'string') {
    await revokeRefreshToken(rawRefreshToken).catch(() => undefined);
  }

  // Passing exact same { httpOnly, sameSite, path, secure } ensures browsers delete both cookies
  res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions());
  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());

  const response: ApiResponse<{ message: string }> = {
    success: true,
    data: { message: 'Logged out successfully' },
  };
  res.status(200).json(response);
};

/** Returns the currently authenticated user attached to `req.user` by `requireAuth`. */
export const meController: RequestHandler = async (req, res, next) => {
  // Defensive fallback in case route is ever mounted without `requireAuth`
  if (!req.user) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    return;
  }

  const response: ApiResponse<AuthResponse> = {
    success: true,
    data: { user: req.user },
  };
  res.status(200).json(response);
};

/**
 * Non-failing session probe for public frontend hydration (`200 { user: User | null }`).
 * Silently refreshes an expired access token if a valid refresh cookie exists, avoiding
 * browser 401 console noise for unauthenticated Landing/Roadmap visitors.
 */
export const sessionController: RequestHandler = async (req, res) => {
  const token = req.cookies?.[AUTH_COOKIE_NAME];
  let shouldClearAccessCookie = false;

  if (typeof token === 'string' && token.length > 0) {
    let payload: ReturnType<typeof verifyAccessToken> | null = null;
    try {
      payload = verifyAccessToken(token);
    } catch {
      // Malformed or expired access token — safe to clear unless replaced by refresh below
      shouldClearAccessCookie = true;
    }

    if (payload) {
      try {
        const user = await getUserById(payload.sub);
        if (user) {
          const response: ApiResponse<{ user: AuthResponse['user'] | null }> = {
            success: true,
            data: { user },
          };
          res.status(200).json(response);
          return;
        }
        shouldClearAccessCookie = true;
      } catch {
        // Transient DB failure — fail closed as anonymous without clearing valid access cookie
      }
    }
  }

  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
  if (typeof rawRefreshToken === 'string' && rawRefreshToken.length > 0) {
    try {
      const { user, accessToken, refreshToken } =
        await rotateRefreshToken(rawRefreshToken);
      res.cookie(AUTH_COOKIE_NAME, accessToken, {
        ...getAuthCookieOptions(),
        maxAge: getAuthCookieMaxAgeMs(),
      });
      res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
        ...getRefreshCookieOptions(),
        maxAge: getRefreshCookieMaxAgeMs(),
      });
      const response: ApiResponse<{ user: AuthResponse['user'] | null }> = {
        success: true,
        data: { user },
      };
      res.status(200).json(response);
      return;
    } catch (err) {
      // Only clear cookies for confirmed invalid/expired/revoked/deleted-user token errors;
      // preserve cookies across Redis (503) or transient DB/infrastructure outages.
      if (
        err instanceof AppError &&
        (err.code === 'INVALID_REFRESH_TOKEN' || err.code === 'USER_NOT_FOUND')
      ) {
        res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions());
        res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieOptions());
      } else if (shouldClearAccessCookie) {
        res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions());
      }
    }
  } else if (shouldClearAccessCookie) {
    res.clearCookie(AUTH_COOKIE_NAME, getAuthCookieOptions());
  }

  const response: ApiResponse<{ user: AuthResponse['user'] | null }> = {
    success: true,
    data: { user: null },
  };
  res.status(200).json(response);
};

// Reject array/object query tampering like `?code[]=a&code[]=b` — only accept non-empty strings
const asSingleQueryString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/**
 * Initiates OAuth login for `google` or `github`: mints a single-use CSRF `stateToken` cookie
 * and redirects the browser to the provider's consent screen.
 */
export const oauthStartController =
  (provider: OAuthProviderKey): RequestHandler =>
  (_req, res) => {
    const clientOrigin = getAllowedOrigin();
    try {
      // 1. Build provider auth URL + signed JWT containing random `state` (and PKCE verifier for Google)
      const { authorizationUrl, stateToken } =
        createOAuthAuthorizationRequest(provider);

      // 2. Bind `stateToken` to the browser via a 10-min HttpOnly cookie scoped to `/api/auth`
      res.cookie(OAUTH_STATE_COOKIE_NAME, stateToken, {
        ...getOAuthStateCookieOptions(),
        maxAge: getOAuthStateCookieMaxAgeMs(),
      });

      // 3. Send browser to Google / GitHub consent page
      res.redirect(302, authorizationUrl);
    } catch (err) {
      // Redirect errors back to frontend `/login?error=...` instead of showing raw JSON on full-page OAuth load
      const code =
        err instanceof OAuthFlowError ? err.errorCode : 'oauth_failed';
      res.redirect(
        302,
        `${clientOrigin}/login?error=${encodeURIComponent(code)}`
      );
    }
  };

/**
 * Handles the OAuth provider callback redirect: clears the one-time state cookie,
 * verifies CSRF state + authorization code, logs user in via HttpOnly cookie, and redirects home.
 */
export const oauthCallbackController =
  (provider: OAuthProviderKey): RequestHandler =>
  async (req, res) => {
    const clientOrigin = getAllowedOrigin();

    // 1. Read the temporary CSRF state cookie created during `/api/auth/:provider`
    const stateToken =
      typeof req.cookies?.[OAUTH_STATE_COOKIE_NAME] === 'string'
        ? req.cookies[OAUTH_STATE_COOKIE_NAME]
        : undefined;

    // 2. Single-use cookie: clear immediately on arrival so callbacks cannot be replayed twice
    res.clearCookie(OAUTH_STATE_COOKIE_NAME, getOAuthStateCookieOptions());

    try {
      // 3. Verify `state`, exchange authorization `code` for verified profile, and upsert/link User
      const { token, refreshToken } = await completeOAuthCallback({
        provider,
        code: asSingleQueryString(req.query.code),
        queryState: asSingleQueryString(req.query.state),
        errorParam: asSingleQueryString(req.query.error),
        stateToken,
      });

      // 4. Issue normal session HttpOnly JWT cookie and long-lived refresh cookie
      res.cookie(AUTH_COOKIE_NAME, token, {
        ...getAuthCookieOptions(),
        maxAge: getAuthCookieMaxAgeMs(),
      });

      res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
        ...getRefreshCookieOptions(),
        maxAge: getRefreshCookieMaxAgeMs(),
      });

      res.redirect(302, `${clientOrigin}/`);
    } catch (err) {
      if (!(err instanceof OAuthFlowError)) {
        console.error(`[OAuth ${provider} callback error]:`, err);
      }
      const code =
        err instanceof OAuthFlowError ? err.errorCode : 'oauth_failed';
      res.redirect(
        302,
        `${clientOrigin}/login?error=${encodeURIComponent(code)}`
      );
    }
  };
