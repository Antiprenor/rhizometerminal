# NET import folder

Every `.txt` file in this folder (sub folders too) is copied into the in-world NET search
when it is pushed to `main`, by `.github/workflows/net-import.yml`. A file deleted here is
deleted from the NET on the next push. The three files under `aether/` are samples.

Format (only TITLE and KEYWORDS matter much; every header line is optional):

```
TITLE: Memo 7 // blackout schedule
ADDRESS: aether/internal/memo-7     (default: the path in this folder, without .txt)
KEYWORDS: blackout, memo, grid      (what players must search for)
PASSWORD: neonrain                  (leave out for an open file)
HINT: what falls on the city        (shown on the lock screen)
HACK: 2                             (hacker level needed to crack it, 1-3, default 1)
HIDDEN: yes                         (never in search; exact address or level 3 breach only)
IMAGE: memo-7.jpg                   (default: a .jpg/.png with the same name next to the file)
---
The text of the file goes under the --- line.
```

Pictures are uploaded as they are (max 512 KB). For the amber look, run them through
the site's own picture filter first, or upload them from the NET page instead.

**Heads-up:** this repository is public, and GitHub Pages also serves this folder, so anyone
who finds it can read these files, passwords included.

Check what the import will do without touching the database:
`DRY_RUN=1 node tools/net-sync.cjs`
