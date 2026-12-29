import type { AuthContext } from "@better-auth/core";
import { describe, expect, it } from "vitest";
import { signInPluginsAfter } from "../src/plugin-order";

const ctx = (...ids: string[]) =>
  ({ options: { plugins: ids.map((id) => ({ id })) } }) as unknown as Pick<AuthContext, "options">;

describe("signInPluginsAfter", () => {
  it("returns only the sign-in plugins that come later", () => {
    expect(signInPluginsAfter(ctx("mine", "admin", "two-factor"), "mine")).toEqual(["two-factor"]);
    expect(signInPluginsAfter(ctx("two-factor", "mine", "admin"), "mine")).toEqual([]);
  });
});
