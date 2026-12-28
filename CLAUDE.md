# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Vernyr is La Europa's study-abroad platform (Vernyr is the product, La Europa the company. Screens, emails, the walk-in poster and the referral card say "Vernyr"; "La Europa" / "Euroverse Service LLP" stay only in legal texts, consent wording, offer terms, signed PDFs, invoices, receipts, vouchers, agreements and the document verify page. Stored values such as `La Europa service fee` keep their name in the database and go through `vn()` in `le/format.ts` on screen, `vernyr()` in `services/emailTheme.ts` for saved email templates). Six sub-projects:

- **`backend/`**: Express + TypeScript API (port 5000)
- **`crm/`**: Next.js 16 staff-facing CRM dashboard (port 3000)
- **`portal/`**: Next.js 16 student self-service portal (port 3001)
- **`partner/`**: Next.js 16 university partner portal (port 3003): the client's `legacy/public/university/` screens in `src/le/` (same toolkit as the CRM), token in `localStorage` under `partner_token`, API under `/api/university` (`routes/uni*.ts`)
- **`agent/`**: Next.js 16 agent portal (port 3004), white label (only the Vernyr name): token in `localStorage` under `agent_token`, API under `/api/agent`
- **`website/`**: Next.js 16 public marketing site (port 3002)

## Feature reference

`legacy/` (git-ignored) holds the client's final build (Express + SQLite + plain JS). It is the feature spec being ported into this monorepo; where the two disagree, `legacy/` behaviour wins. See `PORTING.md`. Do not change UI without asking the user first.

## Deploying

`DEPLOY.md` is the runbook. `npm run doctor` checks every env file, `npm run deploy:env` writes what to paste into Render and Vercel, `npm run bootstrap` creates a CRM Admin (username + password, asked in the terminal); with `-- --super` a Super Admin, without whom no staff member can log in.

## Commands

npm workspaces monorepo: run everything from the repo root (one root `node_modules`, one `package-lock.json`). Never run `npm install` inside a workspace; that recreates the per-app `node_modules` this layout exists to avoid. Root scripts are `npm run <script> -w <workspace>` wrappers, listed in `package.json`.

Every Next app sets `outputFileTracingRoot` to the repo root in `next.config.ts`, required because dependencies are hoisted above each app directory.

## Environment Setup

No env file is committed anywhere. `backend/.env`, `crm/.env` and `portal/.env`
are all gitignored and created by hand.

**backend/.env**: `MODE=local|live` picks the `LOCAL_`/`LIVE_` variant of each
mode-scoped var; the bare name (`MONGODB_URI`) still works as a fallback.

```
MODE=local
PORT=5000

LOCAL_MONGODB_URI=...
LOCAL_CLIENT_CRM_URL=http://localhost:3000
LOCAL_CLIENT_STUDENT_URL=http://localhost:3001

LIVE_MONGODB_URI=...
LIVE_CLIENT_CRM_URL=...
LIVE_CLIENT_STUDENT_URL=...

JWT_SECRET=...
JWT_EXPIRES_IN=7d
CLOUDINARY_CLOUD_NAME=...
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
CLOUDINARY_FOLDER=vernyr-docs

MAIL_PROVIDER=resend            # sandbox (default: .eml in backend/outbox) | resend | smtp
RESEND_API_KEY=...
MAIL_FROM=Vernyr <service@vernyr.com>
MAIL_REDIRECT_TO=...            # local/staging only: every email goes to this one inbox
```

Email goes out through Resend's HTTP API (`services/mailer.ts`); vernyr.com is the verified domain. Admins send to anyone on any platform from Admin console > Send email (`/api/console/mail/*`, Admin role only, one copy per person, one copy to the hard CC inbox).

`backend/src/config/env.ts` is the only place env is read. It throws at boot when
`MODE=live` (or `NODE_ENV=production`) and a required value is missing.

Uploads return `503` until the `CLOUDINARY_*` values are filled in; `GET /api/health`
reports `storage: "cloudinary" | "unconfigured"`.

The Cloudinary API key must carry a role that can **create** assets. A key
without one still passes `api.ping()` and reports `configured`, but every
upload is refused with a 403; the routes answer 502 with a message saying so.

### Frontend environments

`crm/.env` and `portal/.env` are gitignored. Each holds both URL sets plus
`NEXT_PUBLIC_MODE=local|live`; flip that one line to switch locally. On Vercel
the values are entered in project settings instead; `NEXT_PUBLIC_MODE=live`
plus the `LIVE_` pair.

```
NEXT_PUBLIC_MODE=local
NEXT_PUBLIC_LOCAL_API_ORIGIN=http://localhost:5000
NEXT_PUBLIC_LOCAL_STUDENT_URL=http://localhost:3001
NEXT_PUBLIC_LIVE_API_ORIGIN=...
NEXT_PUBLIC_LIVE_STUDENT_URL=...
```

`src/lib/config.ts` reads them and exports `mode`, `apiOrigin`, `apiUrl`
(= `apiOrigin + '/api'`) and, in the CRM, `studentUrl`. Import from
`@/lib/config`; never read `process.env` in a component. `next.config.ts`
throws if the selected mode's values are missing.

## Architecture

The CRM and the student portal run the client's product: their routes (ported into `backend/src/routes/`) and their screens (ported into `crm/src/le/` and `portal/src/le/`). An older permission and chat layer from before the port is still mounted; it is described at the end of this section, and nothing in the two apps' UI calls it.

### Auth Flow
JWT-based. Staff and students both sign in at `POST /api/auth/login`. The CRM keeps the token in `localStorage` under `crm_token`, the portal under `student_token`; each has a Zustand `persist` store (`crm-auth` / `student-auth`). The axios instance in each app's `src/lib/api.ts` attaches it and redirects to `/login` on 401. Only an email or a username is accepted as login ID, never a mobile number or a code.

**Login rules (`services/loginGuard.ts`, the same for every app; routes `auth.ts`, `agentAuth.ts`, `uniAuth.ts`):**
- **3 wrong attempts lock the login for 24 hours.** `Try.take()` counts an attempt before the password is checked. Unknown login IDs are locked the same way. A password reset does not open the lock; only the Super Admin does (Admin console → Login security).
- No login screen, message or email says how many tries there are.
- **Staff log in only from an approved system, one computer and one phone each.** The login page never asks for the role (the account has it) and sends the browser's keys (`crm_devices`); a new system is `Pending` until the Super Admin approves it, and approving one removes the earlier one of the same `device_kind`. Staff tokens carry the system (`dv`); `staffTokenOk()` refuses a staff token whose system is not approved any more (`Principal.devices`). Students, agents and universities are not held back.
- **Every login and refused login is kept** in `LoginRecord` (IP, system, result; 3 years).
- **The Super Admin is a separate account** (`is_super_admin`, stored role `admin`), made only by another Super Admin (`/api/security/super-admins`) or `npm run bootstrap -- --super`. No route ever sets the flag on an existing account; `npm run bootstrap -- --to-admin` takes it off an old one. Sign-in only at `/super`: email + password, email code, Google Authenticator (`services/totp.ts`), every time, 12 hours; the token carries `sa`. Admins cannot see or change a Super Admin, change roles, or add an Admin.
- **Passwords are Argon2id** (`services/hash.ts`); an old bcrypt hash still opens and is replaced at the next login. Never call bcrypt or argon2 elsewhere.
- **Bot check on every public form** (login, forgot, sign-up, agent request, document check): `human` in `middleware/human.ts`, answered by `src/lib/human.ts` (the same file in crm, portal, agent, partner; its `FORMS` lists the routes). One answer works once, for 10 minutes.
- **No answer tells whether an email has an account.** Sign-up, forgot password and the email change give the same answer for both; for a known or unknown email `issueCode({ decoy: true, accountId: decoyId(email) })` makes a code that never matches, and the mailbox is told by email. `evenTime()` keeps the time the same.
- Email codes (`services/authCodes.ts`): 10 minutes, 3 tries, one use, all counted in one database step.
- A new login route must use `loginId`, `Try`, `passwordOk`, `record`, `loginLimiter`, `human` and `evenTime`.

### Accounts live in two collections
- **`users`**: staff, `role` one of `admin`, `counsellor`, `manager`. Super Admin, finance, signing authority and discount approver are flags on the user.
- **`portalaccounts`**: the people we serve, `student` (and `university`, for the partner portal).

Both share `models/accountFields.ts`. `services/accounts.ts` is the seam for anything spanning both (`findAccountByCredential`, `findAccountById`, `credentialConflict`, `attachAccounts`): usernames and emails must be unique across **both** collections, so every create and update path calls `credentialConflict`.

### Staff permissions: the client's matrix
`config/clientPerms.ts` is the client's permission matrix (`legacy/server/rbac.js`): module × role → F / E / V / -. Routes ask `need(req, module, action)` from `services/crm.ts`; `staffOnly` in `middleware/auth.ts` refuses portal tokens outright. **Only staff roles hold anything in the matrix**: a portal login holds nothing on any staff route, whatever it sends. `GET /api/meta` returns the caller's `perms` and the masters the CRM draws from.

The Admin console has its own permissions (`services/console.ts`: `AD_MODULES`, per-role overrides, Super Admin checks), edited in Console → Roles.

### Row scoping
A permission answers *whether*; it never answers *whose*.
- **Staff**: `seesAll()` (admin, manager) see every record. A counsellor sees the students whose `primary_counsellor_id` is theirs: one counsellor per student, as in the client. Next to the counsellor every student has a manager (`manager_id`), who watches the counsellor's work; `managerFor()` picks one for a new student (the counsellor's `reports_to`, or the only manager) and Admin changes both in the transfer dialog. `studentScope(req)` is the list filter, `loadStudent(req, id)` the single-row guard (`services/students.ts`). Leads follow the same rule.
- **Students**: `portalAuth` (`middleware/portal.ts`) mounts every `/api/portal` route. It loads the account and its context (`req.su`, `req.c`), refuses locked or deactivated accounts, and answers 428 to every write until the Student Declaration & Consent is signed (only `/consent`, `/privacy`, `/ping` stay open). Handlers read only through `req.c`, so a student can only ever reach their own lead or student record.
- **Staff preview** ("View as student"): `previewToken()` mints a 2-hour portal token with a `pv` claim. It is read only: every non-GET answers 403.

### The student portal API
`/api/portal/auth/*` (invite activation) is public; everything else under `/api/portal` goes through `portalAuth`: `routes/portal.ts` (me, consent and signing, dashboard, documents, applications), `portalAccount.ts` (profile, settings, chat, notifications, privacy, referrals), `portalModules.ts` (info form, appointments, promotions, wallet, invoices, referral card). The staff side of the same features is `portalStaff.ts`.

Consent and signing: `services/consent.ts`, `services/signing.ts` (email codes, guardian co-signature for under-18s, one locked PDF per signature), `services/legalPdf.ts`. The Declaration and the Constitution (Terms & Conditions) are two separate documents: the student signs the Declaration under the Constitution, which opens on its own from the signing screen and is added to the PDF as an annex; each gets its own consent record and its own row in the Audit Trail. Every page carries a QR code to the portal's public `/legal/verify` (`services/docVerify.ts`): the visitor gives their details, confirms an email code, then sees the original. Only the QR's key opens a document at once; a Document ID alone never may, because IDs are sequential. A request by Document ID waits for the student's counsellor (CRM → Verification requests, `/api/verification-requests`), and approving emails the visitor a private 7-day link. Verifications are kept in `DocumentVerification` and shown in the student's history. Public legal texts are `GET /api/legal/:type`.

### Opening stored files
Cloudinary refuses plain delivery URLs for raw files on this account (`401 deny or ACL failure`), so **never link a PDF by its stored URL**. The server signs every link it hands out (`fileUrl()` in `services/files.ts`, `signedFileUrl()` in `config/cloudinary.ts`). Where a route answers `{ url }` instead (`/documents/:id/open`, `/chat/attachments/:aid/open`, the portal's `/chatfile/:aid`), the CRM opens it with `openFile()` (`crm/src/le/portalcrm.tsx`) and the portal with `openLink()` (`portal/src/le/p.tsx`).

Paths the API serves itself (`/api/logos/:id`, PDFs, `.ics`) need care: the apps are served from another origin than the API. Images go through `apiSrc()` (in each app's `le/` toolkit); files that need the token go through `download()`.

### Request hardening
- `helmet`, `x-powered-by` off, `trust proxy` so `req.ip` is the caller and not Render's load balancer.
- The five Next apps send their security headers from `next.config.ts` (the same list in each; the CRM also `noindex`). No page may be framed by another site.
- `express-rate-limit` in `middleware/rateLimit.ts`: `loginLimiter` one limit per IP and one on IP **plus the credential tried**, 5 wrong logins (401, 423) in 15 minutes each; `formLimiter` for codes, invite links and password changes, counted apart, `signupLimiter`, `apiLimiter` as the backstop.
- JSON bodies capped at 256 kb; uploads are multipart with their own 10 MB limit.
- **A caught error never reaches the client**: `serverError()` / `handle()` log it and answer with a bare message.
- **HTML typed by people goes through `safeHtml()`** (`services/crm.ts`) when it is saved and again when it is sent: no `dangerouslySetInnerHTML` without it (legal texts are made by `toHtml`, which escapes). Never clean HTML with a regex of your own.
- `scalar(req.query.x)` (`utils/query.ts`) and `oid()` before any query value lands in a filter.

```bash
npm run test:security      # 129 checks; needs a local mongod, uses its own scratch db
```

`backend/scripts/security-smoke.js` is the regression suite. Every check in it stands for a hole that was open in this codebase, so a failure is a return of one, not a style disagreement. Re-run it after any auth, permission or scoping change.

### Background jobs
`services/jobs.ts` (`startJobs`) sends the reminders and scheduled reports. `ReminderSent` (60-day TTL) dedupes them, so a restart never sends a reminder twice.

### Course catalogue and reports
Catalogue model, importer, filter vocabulary and the reports API: see `backend/CLAUDE.md`, which loads when working in that folder.

### File Storage (Cloudinary)
Every user-uploaded file goes to Cloudinary; nothing is written to the local disk. `middleware/upload.ts` exports a memory-storage `multer` instance plus a `requireCloudinary` guard (503 when credentials are missing); `config/cloudinary.ts` streams the buffer up and owns the folder vocabulary (`<CLOUDINARY_FOLDER>/students/<id>/documents/`, `chat/<id>/files/`). Images upload as `image`, audio and video as `video`, everything else (PDF, DOCX) as `raw` so it is delivered byte for byte. Deleting a document destroys its Cloudinary assets, except any still referenced by a chat message.

### Agents (recruitment partners)
`models/Agent.ts`: agents are their own collection with their own token (`{aid, typ:'agent'}`, `middleware/agent.ts`), refused on every staff and portal route. Access: public request (`routes/agentAuth.ts`), Admin approves with a counsellor, the emailed 7-day link registers the agent, email + password after that. Two legal texts in `backend/legal/`: the **Agent Constitution** is public (`/api/legal/agent_agreement`, agent app `/constitution`) and ticked at registration together with the Privacy Policy; the **Agent Declaration & Consent** is what the agent e-signs (`services/agentSign.ts`), accepting the Constitution. The first signature activates the account (`Agent.signed_at`); before it every route but `/me`, `/details`, `/agreement*`, `/password` answers 428. After a new version of either (`SIGN.due`, a `(rev. n)` does not count) the agent must sign again and cannot add students until then (Clause 17.1). A route that returns the legal text sets `res.locals.legal`, so `neutral()` leaves its words alone.

- `routes/agent.ts` loads every student by `agent_id` and passes every answer through `neutral()`, which removes the company name, `LE-` codes and storage links. Files are streamed by the API. Keep both for any new route.
- Every application needs the agent's consent: every statement in `STATEMENTS` (`routes/agent.ts`) ticked, the first being full responsibility for the documents. Kept in `AgentConsent` (append-only, with the document list and a seal).
- An application of an agent has its App ID (`application_code`) from the moment it is sent; the counsellor's accept creates the `Application` with the same one.
- Chat is one thread per student plus a general one (`AgentMessage.student_id`), and a message can name one application. A student's thread belongs to the counsellor of that student (`loadThread` in `routes/agentStaff.ts`); it is also the Chat tab of the student in the CRM.
- Course search is the CRM's (`services/courseSearch.ts` serves both, the agent screens are copies of the CRM's `courses` pages): change both together.
- The agent's bank account (`Agent.bank`) is encrypted; the agent changes it with the password, only Admin and Manager read the full number (`/agents/:id/bank`, audited).
- Invoices to agents are the student invoice with another customer: `invoiceFields()` and `readProof()` in `routes/invoices.ts` serve both, `services/agentInvoices.ts` holds the rest. They live in `AgentInvoice`, apart from `ServiceInvoice` and `Payment`, so student lists and the payments overview never include them. An agent is charged only for the `SERVICES` (A, B, C or the package of all three), and every invoice names one student of that agent (`student_id`, required). Numbers are `AGT/` and `ARC/` (receipt), without `LE-`. Permission: `fees`, within the agent scope. `GET /api/agent/invoices` keeps the account holder's legal name.
- Students of an agent get no emails: `trigger()` tells the agent instead (`services/agentNotify.ts`).
- An agent may give two people of the office a login (`AgentStaff`, `/api/agent/team`; name, mobile, email, no email check) and ticks their rights (`STAFF_RIGHTS`). `STAFF_ROUTES` in `middleware/agent.ts` is the list of what staff may call; a route that is not in it is closed to them. Commission, bank, agreement, team and the general chat are never in it, and `/dashboard`, `/me` and notifications leave them out (`req.staff`).
- Staff side: `routes/agentStaff.ts`, CRM `le/agents.tsx`. A counsellor sees only their own agents. Approval, pause and the commission structure are Admin only; commission entries are Admin and Manager. Changing the counsellor of an agent moves the agent's students too.

### The older layer (still mounted, not used by the apps)
From before the port, still mounted and still covered by the security suite: the module / preset / override permission system (`config/modules.ts`, `config/presets.ts`, `services/access.ts`, `/api/access`), row scoping helpers (`services/scope.ts`), `/api/users`, and the staff chat API (`/api/messages`) with its Socket.IO server (`socket/index.ts`: token required to connect, `mayJoin()` on every room). The `/dev` console uses them. Leave them in place until they are removed on purpose; do not build new features on them.

### Developer Console (local only)
`/dev` in the CRM is an unauthenticated console for local development: user CRUD, password resets, impersonation, the access matrix, a read-only collection browser. It talks to `backend/src/routes/dev.ts` via `crm/src/lib/devApi.ts` (raw `fetch`, not the shared axios instance).

It is gated four ways; leave every one of them in place:

| Gate | Where |
|---|---|
| `NODE_ENV !== 'production'` **and** `ENABLE_DEV_ROUTES === 'true'` | mount check in `index.ts` |
| same check re-run per request | `localhostOnly` in `routes/dev.ts` |
| caller must be loopback (`127.0.0.1` / `::1`) | `localhostOnly` |
| CRM page renders `notFound()` in production builds | `crm/src/app/dev/layout.tsx` |

`ENABLE_DEV_ROUTES` must never be set on a deployed backend.

### CRM and portal frontends
CRM structure, the client UI toolkit and its screens: see `crm/CLAUDE.md`. Student portal: see `portal/CLAUDE.md`. Both load when working in that folder.

## Key Conventions

- Backend routes always import `AuthRequest` (not plain `Request`) for authenticated handlers, and use `req.user!.id` for the caller's identity.
- Mongoose models export both the interface (`IStudent`, etc.) and the compiled model as the default export.
- `User.toJSON` strips the `password` field automatically; never manually omit it in routes.
- Frontend pages use `'use client'` and fetch data in `useEffect`; there is no server-side data fetching (RSC) in use.

## Installable apps (PWA)

Both Next apps install to a phone home screen from the browser.

- `src/app/manifest.ts` in each app → `/manifest.webmanifest`
- Icons are `public/icon-192.png` and `icon-512.png` (`any` + `maskable`).
- `components/InstallPrompt.tsx` shows the banner. Android/Chrome uses
  `beforeinstallprompt`; iOS fires no such event, so Safari gets the Share →
  Add to Home Screen wording instead.

**There is no service worker, on purpose.** Its cache kept installed apps on an
old build after deploys. `InstallPrompt` unregisters any worker and clears every
Cache Storage entry on load, and `public/sw.js` is a retired worker that does the
same for a browser whose old worker checks for an update. Do not bring caching
back.

Nothing holds data for long:

- API answers carry `Cache-Control: no-store` and no ETag (`backend/src/index.ts`).
- Pages are static shells Vercel serves with `max-age=0, must-revalidate`; only
  content-hashed `/_next/static` files are cached long-term.
- `src/lib/api.ts` shares identical GETs that are *in flight at the same time*
  and forgets them as they settle; no response is reused afterwards.
- The persisted auth store (token, profile) survives reloads so sign-in sticks;
  each app's `le/Shell.tsx` loads the live profile on mount (`/meta` in the CRM,
  `/portal/me` in the portal).

**Phone app look (CRM and portal, screens under 900px).** `styles/le-app.css` (one
media query, the same file in both apps) and `le/phone.tsx` (the same in both):
back button and page title in the top bar, bottom tabs, dialogs as bottom sheets,
the phone's back button closing a dialog. `le/Shell.tsx` adds the `app-mode` class
on phones only. Desktop must not change: put phone styles in `le-app.css`, and
draw phone markup only when `usePhone()` is true.

The client's own install screens sit beside it: `/install` in both apps,
`/get-app` (public) and a weekly phone banner in the portal, all reading
`le/install.ts`, which catches the browser's install event on first load.

## Marketing site (`website/`)

Static marketing site, links file, gradient skin, type: see `website/CLAUDE.md`, which loads when working in that folder.
