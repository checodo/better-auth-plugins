import type { AuthContext, BetterAuthOptions, GenericEndpointContext } from "@better-auth/core";
import type { User } from "@better-auth/core/db";
import { createNewUserMemory, createUserChangeTracker } from "@repo/plugin-utils/user-changes";
import { eraseOnUserDelete } from "@repo/plugin-utils/user-data";
import type { Alerter } from "../alerts";
import { PLUGIN_ID } from "../alerts";
import { deleteDevices } from "../devices";
import { isFromBeforeSecured, securedMeanwhile } from "../secured";
import type { ResolvedSecurityAlertsOptions } from "../types";
import { passwordResetUserIdOf } from "./paths";

/** Providers whose accounts aren't "linked accounts": the password is its own alert. */
const NOT_LINKED_PROVIDERS = new Set(["credential"]);

/** Masks an email for people other than its owner: `j***@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email.slice(0, 1)}***${email.slice(at)}`;
}

/** The user whose password the request sets: their own, or with a reset token or OTP. */
const passwordOwner = (context: GenericEndpointContext): string | undefined =>
  context.path === "/change-password"
    ? context.context.session?.user.id
    : passwordResetUserIdOf(context);

/**
 * Alerts about users and accounts, however they change (any endpoint, any
 * plugin, server-side calls with a request): changed emails, two-factor
 * turned off, linked accounts. Also forgets a deleted user's devices
 * (databases without foreign keys don't cascade), and stops requests that
 * were still running when the account was secured.
 */
export function createDatabaseHooks(
  authContext: AuthContext,
  options: ResolvedSecurityAlertsOptions,
  alert: Alerter,
): BetterAuthOptions["databaseHooks"] {
  const userChanges = createUserChangeTracker(authContext);
  const newUsers = createNewUserMemory();

  return {
    user: {
      create: {
        after: async (user) => {
          newUsers.remember(user.id);
        },
      },
      update: {
        before: async (data, context) => {
          await userChanges.before(data, context, PLUGIN_ID);
        },
        after: async (user, context) => {
          const change = userChanges.after(user, context);
          if (!change || !user) return;
          const updated = user as User & Record<string, unknown>;
          if (change.email) {
            const from = change.email.from;
            if (from) {
              await alert(authContext, context, {
                type: "email-changed",
                userId: change.userId,
                user: updated,
                email: from,
                details: { newEmail: maskEmail(change.email.to) },
              });
            } else {
              authContext.logger.warn(
                `[${PLUGIN_ID}] the email of user ${change.userId} changed, but the old address isn't known: no email-changed alert`,
              );
            }
          }
          if (change.twoFactor === false) {
            await alert(authContext, context, {
              type: "two-factor-disabled",
              userId: change.userId,
              user: updated,
            });
          }
        },
      },
      delete: {
        after: eraseOnUserDelete(authContext, PLUGIN_ID, "the devices", (user) =>
          deleteDevices(authContext.adapter, user.id),
        ),
      },
    },
    ...(options.secureAccount
      ? {
          session: {
            create: {
              // After, not before: securing the account deletes the sessions
              // last, so a session is either deleted there or noticed here.
              after: async (session, context) => {
                if (!(await isFromBeforeSecured(context, session.userId))) return;
                await authContext.internalAdapter.deleteSession(session.token);
                throw securedMeanwhile();
              },
            },
          },
        }
      : {}),
    account: {
      ...(options.secureAccount
        ? {
            update: {
              before: async (account, context) => {
                if (!account.password || !context) return;
                const userId = passwordOwner(context);
                if (userId && (await isFromBeforeSecured(context, userId))) {
                  throw securedMeanwhile();
                }
              },
            },
          }
        : {}),
      create: {
        after: async (account, context) => {
          // The first account of a new user is part of the sign-up.
          if (newUsers.wasJustCreated(account.userId)) return;
          if (NOT_LINKED_PROVIDERS.has(account.providerId)) return;
          await alert(authContext, context, {
            type: "account-linked",
            userId: account.userId,
            details: { providerId: account.providerId },
            undo: { model: "account", id: account.id },
          });
        },
      },
    },
  };
}
