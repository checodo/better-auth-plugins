import type { AuthContext, GenericEndpointContext } from "@better-auth/core";
import { BASE_ERROR_CODES } from "@better-auth/core/error";
import { APIError } from "better-auth/api";
import { makeSignature, verifyJWT } from "better-auth/crypto";

/** Prefix of the `verification` rows that say when an account was last secured. */
const SECURED_IDENTIFIER = "security-alerts:secured:";

/** Where the before-hook leaves when the request started. */
const STARTED_KEY = "securityAlertsStartedAt";

/** Replaces a refused token: better-auth answers it like any other invalid one. */
const REFUSED_TOKEN = "refused";

const DEFAULT_LINK_LIFETIME = 3600;

interface Secured {
  /** Milliseconds. */
  at: number;
  /** Signature of the reset token that securing the account sent: the one that still works. */
  resetToken: string;
}

/** Remembers when the current request started, for `isFromBeforeSecured`. */
export function rememberStart(ctx: GenericEndpointContext): void {
  (ctx.context as unknown as Record<string, unknown>)[STARTED_KEY] = Date.now();
}

/**
 * Records that the account is being secured: links sent before now stop
 * working. Kept as long as the longest-lived of them.
 */
export async function markSecured(
  authContext: AuthContext,
  userId: string,
  resetToken: string,
): Promise<void> {
  const { emailVerification, emailAndPassword } = authContext.options;
  const lifetime = Math.max(
    emailVerification?.expiresIn ?? DEFAULT_LINK_LIFETIME,
    emailAndPassword?.resetPasswordTokenExpiresIn ?? DEFAULT_LINK_LIFETIME,
    DEFAULT_LINK_LIFETIME,
  );
  const now = Date.now();
  const secured: Secured = {
    at: now,
    resetToken: await makeSignature(resetToken, authContext.secret),
  };
  await authContext.internalAdapter.createVerificationValue({
    identifier: `${SECURED_IDENTIFIER}${userId}`,
    value: JSON.stringify(secured),
    // A minute more than the links, which are only as exact as the clocks.
    expiresAt: new Date(now + (lifetime + 60) * 1000),
  });
}

async function findSecured(authContext: AuthContext, userId: string): Promise<Secured | null> {
  const row = await authContext.internalAdapter.findVerificationValue(
    `${SECURED_IDENTIFIER}${userId}`,
  );
  return row ? (JSON.parse(row.value) as Secured) : null;
}

/**
 * Whether the current request started before the user's account was
 * secured: it may have checked a password or a session that is gone by now.
 */
export async function isFromBeforeSecured(
  context: GenericEndpointContext | null | undefined,
  userId: string,
): Promise<boolean> {
  const startedAt = (context?.context as Record<string, unknown> | undefined)?.[STARTED_KEY];
  if (!context || typeof startedAt !== "number") return false;
  const secured = await findSecured(context.context, userId);
  // Not the same millisecond: the password was blocked before `at` was taken.
  return !!secured && startedAt < secured.at;
}

/** The error for such a request. */
export const securedMeanwhile = () =>
  APIError.from("UNAUTHORIZED", BASE_ERROR_CODES.SESSION_EXPIRED);

/**
 * Whether the token of `/verify-email` was issued before the account was
 * secured. These tokens are signed, not stored, so they can't be deleted:
 * whoever holds one could change the email (again) without a session.
 */
async function isOldEmailToken(ctx: GenericEndpointContext, token: string): Promise<boolean> {
  const payload = await verifyJWT<{ email?: string; userId?: string; iat?: number }>(
    token,
    ctx.context.secret,
  );
  if (!payload) return false;
  const userId =
    payload.userId ??
    (payload.email
      ? (await ctx.context.internalAdapter.findUserByEmail(payload.email))?.user.id
      : undefined);
  if (!userId) return false;
  const secured = await findSecured(ctx.context, userId);
  // `iat` is in whole seconds, rounded down: the same second counts as before.
  return !!secured && (payload.iat ?? 0) * 1000 <= secured.at;
}

/** Whether a password reset token was issued before the account was secured. */
async function isOldResetToken(ctx: GenericEndpointContext, token: string): Promise<boolean> {
  const reset = await ctx.context.internalAdapter.findVerificationValue(`reset-password:${token}`);
  if (!reset) return false;
  const secured = await findSecured(ctx.context, reset.value);
  if (!secured || new Date(reset.createdAt).getTime() > secured.at) return false;
  return (await makeSignature(token, ctx.context.secret)) !== secured.resetToken;
}

/** Endpoints that act on a token from an email, without a session. */
export const EMAILED_TOKEN_PATHS: ReadonlySet<string> = new Set([
  "/verify-email",
  "/reset-password",
]);

/**
 * Refuses links sent before the account was secured, by swapping the token
 * for an invalid one: the endpoint then answers (or redirects) as usual.
 */
export async function refuseOldTokens(ctx: GenericEndpointContext) {
  const query = (ctx.query ?? {}) as Record<string, unknown>;
  if (ctx.path === "/verify-email") {
    if (typeof query.token !== "string" || !(await isOldEmailToken(ctx, query.token))) return;
    return { context: { query: { ...query, token: REFUSED_TOKEN } } };
  }
  const body = (ctx.body ?? {}) as Record<string, unknown>;
  const token = body.token || query.token;
  if (typeof token !== "string" || !(await isOldResetToken(ctx, token))) return;
  return { context: { body: { ...body, token: REFUSED_TOKEN } } };
}
