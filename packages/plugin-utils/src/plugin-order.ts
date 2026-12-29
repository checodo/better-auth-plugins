import type { AuthContext } from "@better-auth/core";

/** Plugins whose after-hooks clear `ctx.context.newSession` (a sign-in that isn't done yet). */
const CLEARS_NEW_SESSION: ReadonlySet<string> = new Set(["two-factor"]);

/**
 * Sign-ins are read from `ctx.context.newSession` after the endpoint ran,
 * and some plugins clear it in their own after-hooks (with two-factor, a
 * sign-in isn't done until the second factor). Hooks run in plugin order,
 * so a plugin that reads sign-ins must come after them. Returns the ids of
 * the ones that come later than `pluginId`, for a warning at startup.
 */
export function signInPluginsAfter(ctx: Pick<AuthContext, "options">, pluginId: string): string[] {
  const plugins = ctx.options.plugins ?? [];
  const index = plugins.findIndex((plugin) => plugin.id === pluginId);
  return plugins
    .slice(index + 1)
    .filter((plugin) => CLEARS_NEW_SESSION.has(plugin.id))
    .map((plugin) => plugin.id);
}
