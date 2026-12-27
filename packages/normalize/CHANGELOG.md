# @checodo/better-auth-normalize

## 0.2.3

### Patch Changes

- 2e1983b: Require `better-auth` and `@better-auth/core` 1.7.31 or a later 1.x release (was 1.7.30). It brings better-auth's recent fixes, such as API key requests no longer receiving session cookies that kept working after the key was deleted. The plugins' own behavior is unchanged.
- 2e1983b: Depend on `libphonenumber-js` 1.13.19 or later, for its newest phone number metadata.

## 0.2.2

### Patch Changes

- ba05324: Require `better-auth` and `@better-auth/core` 1.7.30 or a later 1.x release (was 1.7.27). It brings better-auth's recent fixes, such as deleting a user and revoking sessions no longer reporting success when nothing was deleted or revoked. The plugins' own behavior is unchanged.
- ba05324: Depend on `libphonenumber-js` 1.13.18 or later, for its newest phone number metadata.

## 0.2.1

### Patch Changes

- c59d897: Require `better-auth` and `@better-auth/core` 1.7.27 or a later 1.x release (was 1.7.20). It brings better-auth's recent fixes, such as the origin check on anonymous sign-in and expired two-factor challenges being rejected. The plugins' own behavior is unchanged.
- c59d897: Depend on `libphonenumber-js` 1.13.17 or later, for its newest phone number metadata.

## 0.2.0

### Minor Changes

- 2e6b989: First release: email and phone number normalization.
  
  - `emailNormalization()` (`/email`): stores the address an email reaches in `user.normalizedEmail` (unique): trimmed, lowercased, and the tags (and Gmail's dots) that Gmail, Outlook, iCloud, Proton, and Fastmail ignore removed, or `+tags` at every domain with `subaddressing: "all"`. A second account for the same inbox is refused on every way of creating a user or changing an email, with better-auth's own answer for an existing email (`USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`, or, where better-auth hides existing users, its success-shaped response and `onExistingUserSignUp`). `allowNormalizedSignIn` lets people sign in with any form of their address. `backfillNormalizedEmails` fills existing users a batch at a time and reports inboxes with two accounts. With the audit log, refusals are recorded as `normalize.email-alias-refused`.
  - `phoneNormalization()` (`/phone`): stores every number of better-auth's `phoneNumber` plugin in E.164 and refuses invalid ones (`INVALID_PHONE_NUMBER`), with `defaultCountry` for national numbers.
