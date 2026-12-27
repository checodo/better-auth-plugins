---
"@checodo/better-auth-audit-log": patch
"@checodo/better-auth-authentication": patch
"@checodo/better-auth-blocklist": patch
"@checodo/better-auth-normalize": patch
"@checodo/better-auth-referral": patch
"@checodo/better-auth-security-alerts": patch
"@checodo/better-auth-waitlist": patch
---

Require `better-auth` and `@better-auth/core` 1.7.31 or a later 1.x release (was 1.7.30). It brings better-auth's recent fixes, such as API key requests no longer receiving session cookies that kept working after the key was deleted. The plugins' own behavior is unchanged.
