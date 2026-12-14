// Rhizome-terminal: the NET .txt file format, shared by net.html and tools/net-sync.cjs.
//
//   TITLE: Memo 7 - blackout schedule
//   ADDRESS: aether/internal/memo-7        (optional: directory/name)
//   KEYWORDS: blackout, aether, memo        (comma separated, what people search for)
//   PASSWORD: neonrain                      (optional: leave out for an open file)
//   HINT: what falls on the city            (optional: shown on the lock screen)
//   HACK: 2                                 (optional: hacker level needed to crack, 1-3)
//   HIDDEN: yes                             (optional: only the exact address finds it)
//   IMAGE: memo-7.jpg                       (optional, GitHub folder only: picture next to the file)
//   ---
//   Everything under the --- line is the text of the file.
//
// A file without a --- line is all text; the title then comes from the file name.
(function (root) {
  const KEYS = ["title", "address", "keywords", "password", "hint", "hack", "hidden", "image"];

  // "Memo 7: Blackout!" -> "memo-7-blackout"
  function slug(s) {
    return String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9_.-]+/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);
  }

  // "Aether/Internal Docs/memo 7" -> "aether/internal-docs/memo-7"
  function address(s) {
    return String(s || "").split("/").map(slug).filter(Boolean).join("/").slice(0, 120);
  }

  const yes = (v) => /^(y|yes|true|1|on|ja)$/i.test(String(v).trim());

  // Text of a .txt file -> { title, address, keywords[], password, hint, hack_level, hidden, image, body }
  function parse(text, fileName = "") {
    const lines = String(text || "").replace(/^﻿/, "").replace(/\r\n?/g, "\n").split("\n");
    const sep = lines.findIndex((l) => l.trim() === "---");
    const head = {};
    let body = lines.join("\n");
    if (sep >= 0 && lines.slice(0, sep).every((l) => !l.trim() || /^\s*[A-Za-z]+\s*:/.test(l))) {
      for (const l of lines.slice(0, sep)) {
        const m = l.match(/^\s*([A-Za-z]+)\s*:\s*(.*)$/);
        if (m && KEYS.includes(m[1].toLowerCase())) head[m[1].toLowerCase()] = m[2].trim();
      }
      body = lines.slice(sep + 1).join("\n");
    }
    const base = String(fileName).split("/").pop().replace(/\.txt$/i, "");
    const hack = parseInt(head.hack, 10);
    return {
      title: (head.title || base.replace(/[-_]+/g, " ") || "untitled").slice(0, 120),
      address: address(head.address || ""),
      keywords: (head.keywords || "").split(/[,;]/).map((k) => k.trim().toLowerCase()).filter(Boolean).slice(0, 30),
      password: head.password || null,
      hint: (head.hint || "").slice(0, 140),
      hack_level: hack >= 1 && hack <= 3 ? hack : 1,
      hidden: yes(head.hidden || ""),
      image: head.image || "",
      body: body.replace(/^\n+/, "").replace(/\s+$/, "").slice(0, 20000),
    };
  }

  // The other way round, for "download as .txt".
  function format(f) {
    const out = [`TITLE: ${f.title || ""}`, `ADDRESS: ${f.address || ""}`, `KEYWORDS: ${(f.keywords || []).join(", ")}`];
    if (f.password) out.push(`PASSWORD: ${f.password}`);
    if (f.hint) out.push(`HINT: ${f.hint}`);
    if (f.hack_level && f.hack_level !== 1) out.push(`HACK: ${f.hack_level}`);
    if (f.hidden) out.push("HIDDEN: yes");
    return out.join("\n") + "\n---\n" + (f.body || "") + "\n";
  }

  const api = { parse, format, slug, address };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.NetFile = api;
})(this);
