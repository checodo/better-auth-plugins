import type { BetterAuthOptions } from "better-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { twoFactor } from "better-auth/plugins";
import { describe, expect, it } from "vitest";
import { PASSWORD, setup, UA } from "./helpers";

const secureAccount = { callbackURL: "/secure-account", resetPasswordURL: "/reset-password" };
const EVIL = "evil@evil.test";
const NEW_PASSWORD = "attacker-password-1";
const BASE = "http://localhost:3000/api/auth";

type SecureOptions = Record<string, unknown>;

/** Ada's account with an attacker signed in from a new device; collects verification links. */
async function attacked(options: SecureOptions = {}, auth: Partial<BetterAuthOptions> = {}) {
  const verifications: { email: string; token: string }[] = [];
  const instance = await setup(
    { secureAccount: { ...secureAccount, ...options } },
    {
      auth: {
        user: { changeEmail: { enabled: true } },
        emailVerification: {
          sendVerificationEmail: async ({ user, token }) => {
            verifications.push({ email: user.email, token });
          },
        },
        ...auth,
      },
    },
  );
  const { user, headers } = await instance.signUp("ada@example.com");
  const attacker = await instance.signIn("ada@example.com", UA.firefoxLinux);
  const secureTokenOf = (type: "new-device" | "email-changed") =>
    instance.ofType(type)[0]?.secureAccountUrl?.split("/").at(-1) ?? "";
  const emailOf = async () => (await instance.context.internalAdapter.findUserById(user.id))?.email;
  const verify = (token = "", callbackURL = "") =>
    instance.auth.handler(
      new Request(
        `${BASE}/verify-email?token=${token}${callbackURL ? `&callbackURL=${callbackURL}` : ""}`,
      ),
    );
  const reset = (token = "", newPassword = NEW_PASSWORD) =>
    instance.auth.api.resetPassword({ body: { token, newPassword } });
  return {
    ...instance,
    user,
    headers,
    attacker,
    verifications,
    secureTokenOf,
    emailOf,
    verify,
    reset,
  };
}

describe("links from before the account was secured", () => {
  it.each([false, true])("can't change the email anymore (verified user: %s)", async (verified) => {
    const t = await attacked();
    await t.context.internalAdapter.updateUser(t.user.id, { emailVerified: verified });
    await t.auth.api.changeEmail({ body: { newEmail: EVIL }, headers: t.attacker });
    const link = t.verifications.find(({ email }) => email === EVIL)?.token;
    expect(link).toBeTruthy();
    await t.auth.api.secureAccount({ body: { token: t.secureTokenOf("new-device") } });

    expect((await t.verify(link)).status).toBe(401);
    const redirect = await t.verify(link, "/done");
    expect(redirect.headers.get("location")).toContain("error=INVALID_TOKEN");
    expect(await t.emailOf()).toBe("ada@example.com");
  });

  it("still work for users who didn't secure their account", async () => {
    const t = await attacked();
    await t.auth.api.changeEmail({ body: { newEmail: "new@example.com" }, headers: t.headers });
    expect((await t.verify(t.verifications.at(-1)?.token)).status).toBe(200);
    expect(await t.emailOf()).toBe("new@example.com");
  });

  it('can\'t undo emailChange: "restore"', async () => {
    const t = await attacked({ emailChange: "restore" });
    await t.auth.api.changeEmail({ body: { newEmail: EVIL }, headers: t.attacker });
    const link = t.verifications.at(-1)?.token;
    await t.verify(link);
    expect(await t.emailOf()).toBe(EVIL);
    await t.auth.api.requestPasswordReset({ body: { email: EVIL } });
    const stolen = t.resetEmails.at(-1);
    expect(stolen?.email).toBe(EVIL);

    await t.auth.api.secureAccount({ body: { token: t.secureTokenOf("email-changed") } });
    expect((await t.verify(link)).status).toBe(401);
    expect(await t.emailOf()).toBe("ada@example.com");
    await expect(t.reset(stolen?.token)).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });

    // The link that securing sent works, once.
    const own = t.resetEmails.at(-1);
    expect(own?.email).toBe("ada@example.com");
    await expect(t.reset(own?.token, "my-new-password-1")).resolves.toEqual({ status: true });
    await expect(
      t.signIn("ada@example.com", UA.chromeMac, {}, "my-new-password-1"),
    ).resolves.toBeInstanceOf(Headers);
    await expect(t.reset(own?.token)).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });
  });

  it("new links work", async () => {
    const t = await attacked();
    await t.auth.api.secureAccount({ body: { token: t.secureTokenOf("new-device") } });
    // Email tokens know only whole seconds.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await t.auth.api.requestPasswordReset({ body: { email: "ada@example.com" } });
    await t.reset(t.resetEmails.at(-1)?.token, "my-new-password-1");
    const headers = await t.signIn("ada@example.com", UA.chromeMac, {}, "my-new-password-1");
    await t.auth.api.changeEmail({ body: { newEmail: "new@example.com" }, headers });
    expect((await t.verify(t.verifications.at(-1)?.token)).status).toBe(200);
    expect(await t.emailOf()).toBe("new@example.com");
  });
});

describe("requests still running while the account is secured", () => {
  /** Pauses the next password check or hash with `password`, until `release` is called. */
  function gate() {
    let armed: { kind: string; password: string } | null = null;
    let release = () => {};
    let reached = () => {};
    const wait = async (kind: string, password: string) => {
      if (armed?.kind !== kind || armed.password !== password) return;
      armed = null;
      reached();
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    return {
      arm: (kind: "hash" | "verify", password: string) => {
        armed = { kind, password };
        return new Promise<void>((resolve) => {
          reached = resolve;
        });
      },
      release: () => release(),
      password: {
        hash: async (password: string) => {
          const hash = await hashPassword(password);
          await wait("hash", password);
          return hash;
        },
        verify: async (data: { hash: string; password: string }) => {
          const valid = await verifyPassword(data);
          await wait("verify", data.password);
          return valid;
        },
      },
    };
  }

  const sessionsOf = (t: Awaited<ReturnType<typeof attacked>>) =>
    t.context.internalAdapter.listSessions(t.user.id);

  it("a sign-in with the old password gets no session", async () => {
    const g = gate();
    const t = await attacked({}, { emailAndPassword: { enabled: true, password: g.password } });
    const reached = g.arm("verify", PASSWORD);
    const signIn = t.signIn("ada@example.com", UA.firefoxLinux);
    const outcome = expect(signIn).rejects.toMatchObject({ statusCode: 401 });
    await reached;
    await t.auth.api.secureAccount({ body: { token: t.secureTokenOf("new-device") } });
    g.release();
    await outcome;
    expect(await sessionsOf(t)).toEqual([]);
  });

  it("a sign-in between signing out and blocking the password is signed out too", async () => {
    let signInNow: (() => Promise<unknown>) | null = null;
    const t = await attacked(
      {},
      {
        emailAndPassword: {
          enabled: true,
          password: {
            verify: verifyPassword,
            hash: async (password) => {
              const run = signInNow;
              signInNow = null;
              await run?.();
              return hashPassword(password);
            },
          },
        },
      },
    );
    let signedIn = false;
    signInNow = async () => {
      signedIn = await t.auth
        .handler(
          new Request(`${BASE}/sign-in/email`, {
            method: "POST",
            headers: { "content-type": "application/json", origin: "http://localhost:3000" },
            body: JSON.stringify({ email: "ada@example.com", password: PASSWORD }),
          }),
        )
        .then((response) => response.ok);
    };
    await t.auth.api.secureAccount({ body: { token: t.secureTokenOf("new-device") } });
    expect(signedIn).toBe(true);
    expect(await sessionsOf(t)).toEqual([]);
  });

  it.each(["change", "reset"])(
    "a password %s doesn't replace the blocked password",
    async (how) => {
      const g = gate();
      const t = await attacked({}, { emailAndPassword: { enabled: true, password: g.password } });
      let token = "";
      if (how === "reset") {
        await t.auth.api.requestPasswordReset({ body: { email: "ada@example.com" } });
        token = t.resetEmails.at(-1)?.token ?? "";
      }
      const reached = g.arm("hash", NEW_PASSWORD);
      const request =
        how === "reset"
          ? t.reset(token)
          : t.auth.api.changePassword({
              body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
              headers: t.attacker,
            });
      const outcome = expect(request).rejects.toMatchObject({ statusCode: 401 });
      await reached;
      await t.auth.api.secureAccount({ body: { token: t.secureTokenOf("new-device") } });
      g.release();
      await outcome;
      await expect(
        t.signIn("ada@example.com", UA.firefoxLinux, {}, NEW_PASSWORD),
      ).rejects.toMatchObject({ statusCode: 401 });
    },
  );
});

describe("plugin order", () => {
  it("warns when twoFactor comes later", async () => {
    const { getTestInstance } = await import("better-auth/test");
    const { securityAlerts } = await import("../src/index");
    const start = async (order: "before" | "after", newDevice = true) => {
      const logs: string[] = [];
      const alerts = securityAlerts({ sendAlert: () => {}, alerts: { "new-device": newDevice } });
      const { auth } = await getTestInstance(
        {
          logger: { log: (level, message) => void logs.push(`${level} ${message}`) },
          plugins: order === "before" ? [alerts, twoFactor()] : [twoFactor(), alerts],
        },
        { disableTestUser: true },
      );
      await auth.$context;
      return logs.some((line) => line.includes("Put securityAlerts() after two-factor"));
    };
    expect(await start("before")).toBe(true);
    expect(await start("before", false)).toBe(false);
    expect(await start("after")).toBe(false);
  });
});
