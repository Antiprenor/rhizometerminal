# AetherTech terminal: proof of concept

A lightweight in-world terminal for the cyberpunk larp. Static HTML, CSS and vanilla JS on
GitHub Pages, with a free Supabase project for logins, roles and data.

**The amber CRT style is a PLACEHOLDER** until the WA:MP4 CREW design deck is available.

## What is in it

| Page | Who sees it | What it does |
| --- | --- | --- |
| `index.html` | Everyone | Boot screen ("Establishing connection ...") and Jack in (login by handle + passcode) |
| `home.html` | Logged in | Identity (handle, game ID, roles), editable public note, notice board, directory, screen effects setting |
| `security.html` | Security, XL | Case files filtered by clearance, lookup by handle or game ID, new entries. Others get ACCESS DENIED, plus a test line proving the database returns 0 records |
| `control.html` | XL, Admin | Role table: tick roles on and off, set Security level. Admin cannot touch XL |

Handles are turned into hidden fake emails (`rook` -> `rook@aethertech.invalid`), so nobody needs a real email.

Access is enforced in the database with row level security (`supabase/01_schema.sql`), not only by hiding links.

## Test accounts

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
- Roles in this first cut: XL, Admin, Citizen, Security. Visitor, Breacher, Medical and Publisher come later.

## Setup

### 1. Supabase

1. Create a free project at supabase.com.
2. **Authentication > Sign In / Providers > Email**: turn **Confirm email** off.
   Also turn **Allow new users to sign up** off for now, since there is no sign-up page yet (the event code comes later).
3. **SQL Editor > New query**: paste and run `supabase/01_schema.sql`, then `supabase/02_seed.sql`.
   Both can be run again safely.
4. **Project Settings > API keys**: copy the Project URL and the anon / publishable key into `js/config.js`.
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
