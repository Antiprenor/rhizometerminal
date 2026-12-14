# Rhizome-terminal (powered by AetherTech): proof of concept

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
| `home.html` | Logged in | Identity (handle, ID-number, roles), editable public note, notice board, directory, screen effects setting |
| `security.html` | Security, XL | Case files filtered by clearance, lookup by handle or ID-number, new entries. Others get ACCESS DENIED, plus a test line proving the database returns 0 records |
| `control.html` | XL, Admin | Role table: tick roles on and off, set Security level. Admin cannot touch XL. Shows each player's email and whether it is confirmed, with a CSV export |

## V1 features: news, messages, credits, XL panel

Run `supabase/03_v1_features.sql` once in the SQL editor (after `01_schema.sql`), then optionally
`supabase/04_v1_seed.sql` for test content. Both are safe to run again.

| Page | Key | Who | What it does |
| --- | --- | --- | --- |
| `home.html` | F1 | Logged in | Now opens with the **news rotator** (newest 6 published items, 8 s each, tap a dot to jump). Directory rows get MSG and PAY links |
| `msg.html` | F2 | Logged in | **Inbox**: one line per conversation with unread counts, open a channel by handle or ID-number, threaded chat. Broadcasts from XL arrive as NODE BROADCAST |
| `wallet.html` | F3 | Logged in | **Credits**: balance, two-step transfer by handle or ID-number, ledger of every movement |
| `news.html` | F4 | Logged in | News archive and full articles. **Publisher** and XL also get NEW ITEM, EDIT, drafts and PURGE |
| `xl.html` | F7 | XL only | **Broadcast** to everyone or one role, **mint / take** credits per account, global ledger, and **intercept** (every private message, with WIPE) |
| `control.html` | F6 | XL, Admin | Role table now has a PUBLISHER column |

**Live pings.** While any page is open, a new message or incoming credits pop a toast under the status bar,
and the status bar's CR and PING counts update at once (Supabase Realtime). The page also re-checks when a
phone comes back from the lock screen. A short blip can be turned on under SYS (F10); it is off by default.

**How credits stay honest.** Players cannot write to `wallets` or `ledger` at all. `send_credits()` locks both
wallets, checks the balance and moves the amount in one step; `adjust_credits()` does the same for XL only.

**Credits in chat** (`supabase/05_credit_requests.sql`, run after 03). In any chat, open
`CR // REQUEST OR SEND CREDITS`:
- **REQUEST** puts a card in the chat. The other side gets a ping and PAY / DECLINE buttons; the asker can CANCEL.
  Paying moves the credits and closes the request in one database step, so it can't be paid twice.
- **SEND** pays without being asked (press twice to confirm). Sends from the wallet page now show in the chat too.
- Players can only write plain text messages; request and payment cards come only from the database functions.
- At most 5 open requests to the same person. Requests don't expire (guess).
- Re-running `03_v1_features.sql` after 05 puts back the old `send_credits`; run 05 again after it.

**Guesses to confirm (V1):**

- Currency shown as **CR** (`AT.CURRENCY` in `js/app.js`); every account starts with **500**
  (`update private.settings set value = '1000' where key = 'starting_credits';`).
- Only **XL** reads other players' messages; Admin does not.
- Only **XL** mints and takes credits; Admin can see balances.
- Broadcasts land in each inbox as a NODE BROADCAST thread that cannot be replied to.
- Publishers can keep drafts that only Publishers and XL see.
- Test publisher: `kestrel`.

## Citizen IDs, Security notes and wanted status

Run `supabase/06_profiles_security.sql` once in the SQL editor (after 01, and after 03/05 if you use them).
It is safe to run again, and it adds a little test content when the 02 test accounts exist.

| Page | Who | What it does |
| --- | --- | --- |
| `profile.html?u=rook` | Logged in | **Citizen ID**: handle, ID-number, registration date, public note, MSG and PAY. No `u` = your own card. Directory handles on home, and the ID button in a chat, open it. Security and XL also see OPEN SECURITY FILE with the current status |
| `dossier.html?u=rook` | Security, XL | **Security file** (red skin): wanted status with who set it and why, field notes every Security officer reads and writes, case files at your clearance, and a log of every status change |
| `security.html` | Security, XL | Now has a **WANTED LIST** (everyone flagged, highest first) and OPEN FILE by handle or ID-number |

**Wanted levels** (GUESS, names live in `AT.WANTED` in `js/app.js`):

| Code | Label | Meaning |
| --- | --- | --- |
| CLR | CLEAR | No flag |
| REC | ON RECORD | Has committed offences, not wanted |
| POI | PERSON OF INTEREST | Wanted for questioning |
| DET | DETAIN | Wanted for apprehension |
| PRI | PRIORITY TARGET | Major wanted |

**What the database enforces:** citizens without Security never get notes, flags or history, and nobody gets
the file about themselves (a Security player is never shown their own notes, flag or case files). XL sees
everything. Flags change only through `set_flag()`, which records who, when and why.

**Guesses to confirm:**
- Security level caps the wanted level: Basic up to POI, Agent up to DETAIN, Officer and XL up to PRIORITY TARGET.
  A lower rank can't change or clear a flag above its cap.
- Notes are open to every Security level; case files keep their clearance levels.
- A note can be purged by its author, any Officer, or XL. Admin gets no access to Security files.
- The wanted status is not shown to the public or to the person.

## Portraits

Run `supabase/07_portraits.sql` once in the SQL editor (after 01). It adds `profiles.portrait_v`, a public
Storage bucket `portraits` (JPEG only, 300 KB max) and rules so each player can only write `<their id>.jpg`;
XL and Admin can replace or remove anyone's.

- On their Citizen ID (`profile.html`), a player taps **ADD / CHANGE PORTRAIT**, picks a photo, drags and zooms it
  inside a 4:5 frame and picks a filter: **CRT** (amber ramp, scanlines, grain, vignette) or **DITHER**
  (four amber tones, ordered dither). `js/portrait.js` does this on the phone; only the filtered
  240x300 JPEG (about 15-30 KB) is uploaded, never the original photo.
- Portraits show on the Citizen ID and in the Security file, where the red skin tints them red.
- Guesses: public-read bucket (links hold the random account id, so they can't be guessed or listed);
  players can upload any picture through the API if they try, the filter is not enforced server side.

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

- ID-number format `AT-0000`, assigned automatically.
- Security levels 1 Basic, 2 Agent, 3 Officer; a higher level sees everything a lower one does.
- Only XL (not Admin) reads case files.
- Anyone logged in posts on the notice board; the author, XL and Admin can remove posts.
- Players can edit only their public note; handle and ID-number are staff-only.
- Admin sees players' emails, the same as XL.
- Roles so far: XL, Admin, Citizen, Security, Publisher. Visitor, Breacher and Medical come later.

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

## NET search, uploads and the HACKER role

Run `supabase/08_net_hackers.sql` once in the SQL editor (after 01-07). Safe to run again.

| Page | Key | Who | What it does |
| --- | --- | --- | --- |
| `net.html` | F8 | Logged in | **NET search** over `.txt` files by keyword, title word or exact address. There is no public index. **MY FILES** lists only your own uploads; UPLOAD / NEW FILE takes a `.txt` file (or typed text), keywords, an optional soft password + hint, an ICE level, HIDDEN, and one picture cropped 4:3 with the CRT / DITHER filter. Owners get BREACH ALERTS (when, not who). XL also sees the full **NET INDEX** with passwords and the **INTRUSION LOG** |
| `hack.html` | F9 | Hackers, XL | **Intrusion suite**: CRACK a file's password ICE, BREACH a directory (list it), TRACE a user ID |
| `control.html` | F6 | XL, Admin | New HACKER column with a level picker |

**Hacker levels** (GUESS names in `AT.HACK_LEVELS`): 1 SCRIPTER cracks ICE 1 and traces identity, roles and credits;
2 BREAKER also cracks ICE 2, breaches directories and sees wanted status + NET files on a trace; 3 GHOST cracks
everything, sees HIDDEN files in a breach and the last 8 messages on a trace. XL and Admin accounts cannot be traced.
Every hack is logged.

**Batch import from GitHub.** Every `.txt` in `net/` is copied into the NET by `.github/workflows/net-import.yml`
on each push to `main` (format and samples in `net/README.md`; `DRY_RUN=1 node tools/net-sync.cjs` previews it).
It needs one repository secret: **Settings > Secrets and variables > Actions > New repository secret**, name
`SUPABASE_SECRET_KEY`, value = the Supabase **secret** key (Project Settings > API Keys; or the legacy
`service_role` key). Never put that key in a file. This repository is public, so files in `net/` can be read on GitHub.

`profiles.game_id` keeps its database name; the site shows it as **ID-NUMBER** everywhere.
