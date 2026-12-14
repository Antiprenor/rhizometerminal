# AetherTech terminal: proof of concept

A lightweight in-world terminal for the cyberpunk larp. Static HTML, CSS and vanilla JS on
GitHub Pages, with a free Supabase project for logins, roles and data.

The look is **shell v2**: amber CRT, mobile first. It approximates the WA:MP4 CREW deck; values marked
GUESS in `css/terminal.css` wait for the deck's screenshots or files.

## Design shell

- **Boot / jack-in** (`index.html`): typed BIOS lines, carrier handshake, block meter, then the login window.
  ACCESS GRANTED, the screen collapses like a CRT switching off, and home powers on. Full boot once per
  browser session, instant after that (or tap SKIP).
- **Status bar** on every logged-in page: node, signal bars (cosmetic; NO CARRIER when offline), credits,
  unread pings, clock. Later features set the numbers with `AT.status.set({ credits: 1200, unread: 3 })`.
- **F-key dock** at the bottom: keycaps built from the `NAV` list in `js/app.js`. Add a page with one entry
  (`href, key, label, path, show(me), skin, badge`); `badge: "unread"` puts the ping count on that key.
  Keyboard F-keys work on kiosks and desktops; F10 opens SYS.
- **SYS sheet** (F10): identity, roles, screen effects FULL / LOW / OFF, DISCONNECT.
  Phones that ask for less motion start on LOW.
- **Skins**: `skin: "security"` gives red chrome, a hazard stripe, a RESTRICTED watermark and a SECURE CHANNEL
  banner; `skin: "control"` gives yellow chrome. Skins only swap `--accent`, so new ones are a few lines.
- **Glitch**: a rare screen tear in FULL mode; `AT.GLITCH_RATE` stands in for the GM-set strength.

## What is in it

| Page | Who sees it | What it does |
| --- | --- | --- |
| `index.html` | Everyone | Boot screen ("Establishing connection ...") and Jack in (login by handle + passcode) |
| `signup.html` | Everyone | Register with event code, handle, real email and passcode; a confirmation link is emailed |
| `reset.html` | Everyone | Forgot passcode: emails a reset link, then lets the player set a new passcode |
| `home.html` | Logged in | Identity (handle, game ID, roles), editable public note, notice board, directory, screen effects setting |
| `security.html` | Security, XL | Case files filtered by clearance, lookup by handle or game ID, new entries. Others get ACCESS DENIED, plus a test line proving the database returns 0 records |
| `control.html` | XL, Admin | Role table: tick roles on and off, set Security level. Admin cannot touch XL. Shows each player's email and whether it is confirmed, with a CSV export |

## Accounts and email

- Players register with a **real email**, which they must confirm before they can jack in.
- They still **log in with their handle**. The database function `login_email` returns the account's email
  only when the passcode is right, so no player can look up another player's address. Ten wrong passcodes
  in 15 minutes lock that handle for a while.
- Only **XL and Admin** can see emails (`staff_emails`), on the Control page.
- Registration needs the **event code** (default `NEONRAIN`; the repo is public, so change it right after setup, in SQL:
  `update private.settings set value = 'NEWCODE' where key = 'event_code';`). A wrong code makes the database refuse the account.

Access is enforced in the database with row level security (`supabase/01_schema.sql`), not only by hiding links.

## Test accounts

The seeded accounts use fake `@aethertech.invalid` emails, are pre-confirmed, and skip the event code.

All use the passcode **`jackin-2077`**. Change or delete them before the event.

| Handle | Roles |
| --- | --- |
| `nyx` | Citizen, XL |
| `patch` | Citizen, Admin |
| `halberd` | Citizen, Security (Officer, level 3) |
| `vex` | Citizen, Security (Basic, level 1) |
| `rook` | Citizen |
| `kestrel` | Citizen |

There are four seeded case files at clearance 1, 1, 2 and 3: `vex` sees two, `halberd` and `nyx` see all four,
everyone else sees none.

## Guesses to confirm (open questions in the brief)

- Game ID format `AT-0000`, assigned automatically.
- Security levels 1 Basic, 2 Agent, 3 Officer; a higher level sees everything a lower one does.
- Only XL (not Admin) reads case files.
- Anyone logged in posts on the notice board; the author, XL and Admin can remove posts.
- Players can edit only their public note; handle and game ID are staff-only.
- Admin sees players' emails, the same as XL.
- Roles in this first cut: XL, Admin, Citizen, Security. Visitor, Breacher, Medical and Publisher come later.

## Setup

### 1. Supabase

1. Create a free project at supabase.com.
2. **Authentication > Sign In / Providers > Email**: keep **Confirm email** on, and keep sign-ups allowed.
3. **Custom SMTP (needed for real players).** Supabase's built-in mailer only sends to your own team members,
   2 emails an hour. Sign up for a free SMTP service (for example Brevo or Resend), then fill in
   **Authentication > Emails > SMTP Settings**. The limit then becomes 30 an hour; raise it under
   **Authentication > Rate Limits** before a sign-up rush. See https://supabase.com/docs/guides/auth/auth-smtp
4. **Authentication > URL Configuration**: set **Site URL** to your GitHub Pages address
   (`https://<user>.github.io/<repo>/`) and add `https://<user>.github.io/<repo>/**` to **Redirect URLs**,
   so confirm and reset links come back to the site.
5. **SQL Editor > New query**: paste and run `supabase/01_schema.sql`, then `supabase/02_seed.sql`.
   Both can be run again safely.
6. **Project Settings > API keys**: copy the Project URL and the anon / publishable key into `js/config.js`.
   Never put the service_role / secret key in this repository.

### 2. GitHub Pages

1. Create a GitHub repository and push these files to `main`.
2. **Settings > Pages**: Source "Deploy from a branch", branch `main`, folder `/ (root)`.
3. The site appears at `https://<user>.github.io/<repo>/` after a minute.

To try it locally instead: `python3 -m http.server` in this folder, then open http://localhost:8000.

## Size

About 260 KB on first load, mostly the Supabase client (vendored, ~60 KB gzipped) and one 18 KB font subset.
No CDN or framework; nothing is fetched from third parties except your Supabase project.

## Licences

`vendor/supabase-2.120.0.js` is supabase-js (MIT). `fonts/vt323-latin-400-normal.woff2` is VT323 (SIL OFL) via Fontsource.
