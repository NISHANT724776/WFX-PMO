# Authentication and sessions: Step 0 audit (nothing changed, nothing installed)

## 1. How login works today
| Item | Found |
|---|---|
| Library | Custom: FastAPI + PyJWT (`app/core/security.py`, `app/api/auth.py`) |
| Token | One JWT (HS256), 60 minutes (`ACCESS_TOKEN_MINUTES`). No refresh token, no session id, no revocation |
| Where the token lives | Browser `sessionStorage` (key `wfx_token`), sent as `Authorization: Bearer`. Each new tab starts signed out |
| Password hashing | argon2id (argon2-cffi defaults). A dummy hash is verified for unknown emails (no timing leak). No rehash-on-login if parameters change |
| Users table | `email` (unique), `full_name`, `password_hash`, `is_active`, `role_id`, `account_type` (admin / internal / customer), `designation`, `customer_id`, `is_customer_admin`, timestamps |
| Roles | `role_id` is a permission set; `account_type` decides Admin / Internal / Customer. No Super Admin account type (a built-in set is just named "Full access") |
| Route guards | Backend: every endpoint needs a valid token (tested: all 174 operations refuse an unauthenticated call), `require(permission)`, `project_gate`. The user is loaded from the database on every request, so deactivating a user takes effect on their next request. Frontend: `AppShell` redirects to `/login` when there is no token; there is no per-account-type routing, everyone lands on `/` |
| Logout | Client only: clears `sessionStorage`. The token stays valid on the server until it expires |
| Login events | Written to the audit log (`login`, `login_failed`: email only, no IP or device) |
| Email | Nothing sends email. No SMTP settings |
| Seed | `ADMIN_EMAIL` + `ADMIN_PASSWORD` bootstrap admin; demo users only via `app/seed_demo.py` with `DEMO_PASSWORD` |
| Deployment | Frontend on Vercel (`wfx-pmo.vercel.app`), API on Render (`onrender.com`): two different sites. CORS allows only the Vercel origin, `allow_credentials=False` |

## 2. Security gaps
| # | Gap | Severity |
|---|---|---|
| 1 | Token readable by any script (sessionStorage), so one XSS flaw steals the session | High |
| 2 | No refresh token, no session record: a stolen 60-minute token cannot be revoked, and "logout" does not log out | High |
| 3 | No rate limit, no lockout, no progressive delay: passwords can be guessed at full speed | High |
| 4 | No idle or absolute timeout, no "log out everywhere", no session list | Medium |
| 5 | No password reset: a forgotten password needs an Admin | Medium |
| 6 | Password rules are length only (10), no common-password or strength check, enforced on user creation only | Medium |
| 7 | No MFA | Medium |
| 8 | Login history has no IP, device or browser, so no new-device or many-failures signal | Medium |
| 9 | Email uniqueness is case-sensitive in the database (the app lowercases, but an import or direct insert could create `A@x` and `a@x`) | Low |
| 10 | No CSRF protection (not needed for bearer tokens, **required** once cookies carry the session) | Required by this phase |
| 11 | One static signing key, no key id, so rotation would log everyone out | Low |
| 12 | No security headers (CSP, frame, referrer, HSTS) on the frontend | Low |
| 13 | Audit log is append-only by convention, not enforced by the database | Low |

## 3. Dependencies this phase needs
Already installed: argon2-cffi (argon2id), PyJWT.
Backend, to add: **pyotp** (TOTP codes), **cryptography** (encrypt the MFA secret at rest), **zxcvbn** (password strength and common passwords, server side), **user-agents** (device, browser and OS from the user agent).
Frontend, to add: **qrcode.react** (draws the MFA QR code from the setup link), **@zxcvbn-ts/core** + **@zxcvbn-ts/language-common** + **@zxcvbn-ts/language-en** (the live strength meter, loaded only on the password screens).
Not needed: a rate-limit library (counted in the database, so it works with more than one server), a session store (a table), a cookie library, an email library (Python's built-in `smtplib`; optional).

## 4. Proposed plan (after you approve)
**Migration 0015 (additive, with downgrade):** users gets `status`, `last_login_at`, `failed_login_count`, `locked_until`, `password_changed_at`, `must_change_password`, `mfa_enabled`, `mfa_secret` (encrypted), `email_verified_at`; new tables `auth_sessions`, `refresh_tokens` (hashed, with a family id), `login_history`, `password_reset_tokens` (hashed, single use), `mfa_backup_codes` (hashed), and `app_settings` (the "MFA mandatory for Admins" switch). A unique index on `lower(email)`.
**Account mapping for your review** (account types already exist from the accounts phase; values stay lower-case in the data and show as ADMIN / INTERNAL / CUSTOMER on screen):
| Today | Becomes | status |
|---|---|---|
| account_type admin | ADMIN | ACTIVE if `is_active`, else DEACTIVATED |
| account_type internal (PM, APM, consultant, developer, QA, management) | INTERNAL (designation kept) | same rule |
| account_type customer | CUSTOMER | same rule. A customer user with no customer stays ACTIVE (they already see nothing); I will list them for you |
| `is_active` | kept and kept in sync with `status` until the old column is retired in a later clean-up | |
Local database today: 1 user (admin). I will print the same mapping for your live database as a dry run before it is applied.
**Backend:** login with lockout (5 failures, 15 minutes), progressive delay, per-IP and per-account limits and a generic error; 15-minute access token with the session id inside; opaque rotating refresh token in an httpOnly cookie with reuse detection (reuse revokes the whole family); CSRF token (double submit) on every write; password rules and strength; forgot / reset (single use, 30 minutes); forced change on first login; logout and log out everywhere; idle (30 min, warning at 28) and absolute (12 h) timeouts checked on the server; immediate invalidation when status changes; login history with IP and device and an "unusual" flag; TOTP MFA with 8 hashed backup codes, Admin reset (audited), optional "Admins must use MFA"; `authenticate`, `require_account_type` and `require_active` hooks (the permission engine from earlier is already behind them); `/auth/me` as the single session source.
**Frontend:** new login (split layout, animated gradient mesh, floating KPI glass cards, rotating tagline), forgot and reset pages with the strength meter and live rule checklist, 6-box OTP, first-login password change, `/settings/security` (password, MFA with QR, My Sessions, Login History), idle warning with countdown, cross-tab logout (BroadcastChannel), return-to URL, routing by account type, guards with the PermissionDenied screen. Built on the Phase 1 components.
**Seed + tests:** the six demo accounts (dev only, password from an environment variable) and the test list you gave.

## 5. Things I need you to decide
1. **Cookies across two sites (the big one).** Today the app and the API are on different sites (Vercel and Render). Browsers increasingly block cookies set across sites, and Safari already does. Recommended: send all API calls through the frontend's own address (a Next.js rewrite `/api/*` to Render), so the cookies are first-party and `SameSite=Lax` works everywhere. Risk to test on Vercel: very large Excel uploads (up to 25 MB) through that route. Alternative: keep two sites with `SameSite=None; Secure` cookies (works in Chrome and Firefox, fragile in Safari). OK to go with the rewrite?
2. **Email.** Nothing can send email yet. Production password reset needs an SMTP account (for example a Gmail app password, Brevo or Resend: all have free tiers). Until then: the reset link is logged in development, and I would add an Admin-only "copy a reset link" button on the Users screen so resets still work live. Do you have an SMTP service to use, or shall I build the Admin link only?
3. **Where each account type lands.** The brief says ADMIN `/admin/dashboard`, INTERNAL `/dashboard`, CUSTOMER `/portal`. Today the dashboard is at `/`. Proposal: add `/admin/dashboard` and `/dashboard` as the same existing dashboard (already scoped by project access), make `/` redirect by account type, and add a placeholder `/portal`. OK?
4. **"Remember this device".** The brief also asks for a 12-hour absolute timeout. Proposal: normal sign-in = 30 min idle, 12 h absolute; remembered device = 8 h idle, 7 days absolute. OK?
5. **Earlier permission engine.** The module-by-action permission matrix, permission sets and project gates (earlier called "Phase 2") are built and tested but never got your "approved". This brief says Phase 4 extends the auth hooks; that work already exists. I will build on it unchanged. Say so if you want to review it first.
6. **Seed emails.** The brief uses `@wfx.test` / `@acme.test`. The earlier demo seed uses `example.com`. I will add the new accounts without touching the old ones.
