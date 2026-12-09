# Authentication and sessions: changelog, setup and test checklist

Status: built, **waiting for your "Phase 2 approved"** (this is the Authentication brief; do not start the next one). Defaults used where you did not answer the six decisions: all API calls go through the app's own address; an Admin "Reset link" button plus console-logged links in development (SMTP optional); landing pages `/admin/dashboard`, `/dashboard`, `/portal`; remember-this-device = 8 h idle / 7 days; the permission engine is kept as it is; the new demo emails sit next to the old ones.

## What changed
**Accounts (migration 0015, additive, with a downgrade).** Users gained `status` (ACTIVE, SUSPENDED, DEACTIVATED, PENDING), `last_login_at`, `failed_login_count`, `last_failed_at`, `locked_until`, `password_changed_at`, `must_change_password`, `mfa_enabled`, `mfa_secret` (encrypted), `email_verified_at`. `is_active` stays and moves with `status`. E-mail is unique ignoring case in the database itself. New tables: `auth_sessions`, `refresh_tokens`, `login_history`, `password_reset_tokens`, `mfa_backup_codes`, `app_settings`. Existing users keep their account type and designation; status came from `is_active`.

**Sign-in.** argon2id (old hashes upgrade on the next login). A 15-minute access token and a rotating refresh token, both in httpOnly cookies (the refresh cookie only travels to `/api/v1/auth`). **Nothing is stored in localStorage or sessionStorage.** Refresh reuse revokes the whole session (a 10-second grace covers two tabs renewing at once). Writes that rely on cookies need a CSRF token and a trusted Origin. `Authorization: Bearer` still works for scripts and tests.

**Brute force.** 5 failures lock an account for 15 minutes; a growing wait from the 3rd failure; 30 failures from one address block that address for 15 minutes. Counted by the e-mail typed, so a made-up address behaves exactly like a real one. Every failure (wrong password, unknown account, locked, suspended) returns the same message.

**Passwords.** At least 10 characters, a strength check (zxcvbn score 2 or more, blocks common passwords), and not built from the person's name or e-mail. Applies when setting, changing, resetting and when an Admin creates an account. Admin-created accounts must choose their own password at first sign-in (enforced on the server, not only on screen). Reset links are single use, expire in 30 minutes, and a newer link cancels the older one; a reset signs the account out everywhere.

**Sessions.** Idle timeout 30 minutes (warning with countdown at 2 minutes left) and absolute 12 hours, enforced on the server; polling calls do not keep a session alive. My Sessions with revoke, Sign out, Sign out everywhere. Cross-tab sign-out and sign-in (BroadcastChannel). Suspending or deactivating a person ends their sessions on their very next request.

**Login history.** Every attempt with IP, device, browser and OS; flags "New device" and "Locked after repeated failures". Each person sees their own; Admins see everyone's with filters.

**MFA (TOTP).** QR code and manual key, 6-digit confirmation, 8 single-use backup codes (stored hashed, shown once). Password step then code step. Turn off needs the password. Admin can reset someone's MFA (audited, signs them out). Setting "require MFA for Admin accounts" (default off): an Admin without it can only reach the security page until they enrol.

**Routing.** Admin goes to `/admin/dashboard`, Internal to `/dashboard`, Customer to `/portal` (placeholder listing their projects). `/` redirects by account type. Wrong account type sees the Permission-denied screen. Backend hooks: `current_user` (authenticate + session checks), `require_active`, `require_account_type(...)`; the permission engine sits on top. `/auth/me` is the single source for the front end.

**Screens.** New sign-in page (split layout, animated gradient mesh, floating glass cards, rotating tagline), forgot / reset password with a strength meter and live rule checklist, 6-box code input (auto-advance, paste and autofill, auto-submit, backup-code link), first-login password change, `/settings/security` (password, two-step verification, My Sessions, history, Admin controls), idle-warning dialog, account menu (Security and sessions, Sign out, Sign out everywhere), Users screen (status, Suspend, Reset link, Reset 2-step).

## Setup that changes
**Backend (Render) environment variables**
| Variable | Value | Notes |
|---|---|---|
| `SECRET_KEY` | long random (Render generates it) | signs tokens; also protects the MFA key if `MFA_ENCRYPTION_KEY` is empty. Changing it signs everyone out |
| `ENVIRONMENT` | `production` | makes cookies Secure |
| `TRUST_PROXY` | `true` | real visitor address from `X-Forwarded-For` |
| `FRONTEND_URL` | your Vercel address | used in reset links |
| `CORS_ORIGINS` | your Vercel address | also the allowed Origin for writes |
| `ACCESS_TOKEN_MINUTES` | 15 | |
| `IDLE_TIMEOUT_MINUTES` / `ABSOLUTE_TIMEOUT_HOURS` | 30 / 12 | |
| `REMEMBER_IDLE_HOURS` / `REMEMBER_ABSOLUTE_DAYS` | 168 / 7 | "remember this device" |
| `LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES` / `LOGIN_IP_MAX_FAILURES` | 5 / 15 / 30 | |
| `COOKIE_SECURE` / `COOKIE_SAMESITE` / `COOKIE_DOMAIN` | auto (on in production) / lax / empty | leave empty: the cookies belong to the Vercel address |
| `MFA_ENCRYPTION_KEY` | optional Fernet key | otherwise derived from `SECRET_KEY` |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | optional | without them reset links are only logged in development; Admins use **Reset link** |

**Frontend (Vercel):** set `API_PROXY_URL` to the Render address (for example `https://wfx-pmo-api.onrender.com`) and **remove `NEXT_PUBLIC_API_URL`** (the browser now calls the app's own address, which forwards `/api/*`). Redeploy after changing it.

**First deploy effect:** everyone has to sign in again once (old tokens have no session). Existing customer users still need to be linked to a customer. Every live account becomes ACTIVE or DEACTIVATED from its old flag.

**Unverified on the real hosts:** large Excel uploads (up to 25 MB) through Vercel's forwarding. Locally they pass (the proxy limit is raised to 30 MB in `next.config.ts`). Test one real workbook after deploying. If Vercel refuses, the fallback is the cross-site cookie option.

## Demo accounts (development only)
Run `DEMO_PASSWORD="Demo-Passphrase-2026" python -m app.seed_demo auth` from `backend` (refuses in production; use any password of 10+ characters you like).
| Email | Type | Notes |
|---|---|---|
| admin@wfx.test | ADMIN | |
| pm@wfx.test | INTERNAL, PM | |
| apm@wfx.test | INTERNAL, APM | |
| customer@acme.test | CUSTOMER | linked to the placeholder customer ACME |
| suspended@wfx.test | INTERNAL | SUSPENDED: cannot sign in |
| mfa@wfx.test | ADMIN | two-step on; authenticator key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP` (public, development only); backup codes are printed once when the account is created |
These were created in your local database with the password above.

## Files
Backend created: `app/core/{sessions,passwords,mfa,mail}.py`, `alembic/versions/0015_authentication.py`, `tests/test_auth.py`. Modified: `app/api/{auth,users}.py` (rewritten / extended), `app/core/{deps,security,audit}.py`, `app/models/{auth,__init__}.py`, `app/config.py`, `app/main.py` (CORS with cookies; `.test` addresses allowed outside production), `app/seed_demo.py`, `requirements.txt`, tests (`conftest.py` and four files adjusted for the new rules), `render.yaml`.
Frontend created: `components/auth/{AuthShell,OtpInput,PasswordStrength,SessionGuard,AccountGuard}.tsx`, pages `forgot-password`, `reset-password`, `change-password`, `(app)/settings/security`, `(app)/dashboard`, `(app)/admin/dashboard`, `(app)/portal`, `(app)/home-redirect.tsx`. Modified: `lib/api.ts` and `lib/auth.tsx` (rewritten), `login/client.tsx`, `AppShell.tsx`, `Topbar.tsx`, `nav-config.ts`, `Providers.tsx`, Users screen, `imports.ts`, `Workspace.tsx`, `AlertsBell.tsx`, `next.config.ts`, `globals.css`. New libraries: pyotp, cryptography, zxcvbn, user-agents (backend); qrcode.react, @zxcvbn-ts/core, language-common, language-en (frontend).

## Known limits
- Customers can still open the normal project pages (they were never blocked); only the new routes are guarded by account type. Locking customers to the portal is a later step.
- The idle clock in the browser mirrors the server; if a device's clock is far off the warning can be early or late, but the server always decides.
- "Remember this device" lengthens the session; it does not skip the MFA code.
- Resets and the Admin "Reset link" are the only recovery paths until SMTP is configured.

## Test checklist
Ticked = verified in this session (backend by automated tests, screens in the browser). Unticked = please try.
- [x] All three account types sign in and land on the right page (Admin `/admin/dashboard`, Internal `/dashboard`; Customer is covered by the account tests and the `/portal` route builds)
- [x] Wrong password 5 times locks the account, generic message (tests; the generic message also seen on screen)
- [x] Suspended user cannot sign in, and an active session ends on its next request (tests)
- [x] Tokens are not in localStorage or sessionStorage (checked in the browser: only theme and layout preferences; only the CSRF cookie is readable by scripts)
- [x] Refresh token reuse revokes the session family (test)
- [x] Idle warning appears with a countdown and expiry redirects with return-to (seen: `/login?reason=idle&returnTo=%2Fdashboard`); "Stay signed in" is covered by the keep-alive test, not clicked
- [x] Logging out in one tab logs out the other (seen)
- [x] MFA enrol, sign-in with a real authenticator code, backup code, Admin reset (sign-in seen on screen; the rest by tests; the QR dialog itself is not yet seen)
- [x] Password reset link works once and expires (tests); the pages render
- [x] Login history shows success, failures and the new-device flag (tests; the table renders)
- [x] Forced password change on first login (test; screen builds)
- [x] Existing pages still work for existing users after the migration (existing admin kept access; full backend suite)
- [ ] Open the QR dialog (Settings, Security, Set up) with an account that has no two-step yet and scan it with your phone
- [ ] Click "Stay signed in" in the idle warning
- [ ] Try "Remember this device", close the browser, reopen: you should still be signed in
- [ ] Sign in with two browsers and revoke one from My Sessions
- [ ] No console errors in your browser; the build and tests pass (build, lint and type-check pass here)
