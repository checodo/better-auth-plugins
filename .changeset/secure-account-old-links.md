---
"@checodo/better-auth-security-alerts": patch
---

Security: "This wasn't me" now also stops what was started before it. Upgrade if you use `secureAccount`.

- Links sent before the account was secured no longer work: better-auth's links to change or verify the email, and password reset links (except the one that securing sends). Before, such a link could still change the email, also after `emailChange: "restore"`.
- Sessions are deleted again after the password is blocked, and a sign-in, password change, or password reset still running at that moment is refused.
- A warning at startup when `securityAlerts()` comes before `twoFactor()` in `plugins`: a sign-in that still waits for the second factor then already made its device a known one.
