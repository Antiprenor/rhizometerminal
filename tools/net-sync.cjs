// Rhizome-terminal: copy every .txt file in the repository's net/ folder into the NET.
// Run by .github/workflows/net-import.yml on every push that touches net/.
//
//   SUPABASE_SECRET_KEY   the project's secret (service role) key, from a GitHub secret.
//                         Never commit it. It bypasses row level security.
//   SUPABASE_URL          optional; read from js/config.js when not set.
//   DRY_RUN=1             only parse and print, no key needed.
//
// File format: see js/netfile.js. The address defaults to the path inside net/
// (net/aether/internal/memo-7.txt -> aether/internal/memo-7). A picture with the same
// name next to the file (memo-7.jpg / .png), or named in an IMAGE: line, is uploaded too.
// Imported files have no owner and source 'github'. A file deleted from the folder
// is deleted from the NET on the next run. Files players uploaded are never touched,
// unless one has the same address as a file here: then the folder wins.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const NetFile = require("../js/netfile.js");

const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "net");
const DRY = !!process.env.DRY_RUN;
const KEY = process.env.SUPABASE_SECRET_KEY || "";
const URL_ = process.env.SUPABASE_URL
  || (fs.readFileSync(path.join(ROOT, "js/config.js"), "utf8").match(/SUPABASE_URL:\s*"([^"]+)"/) || [])[1];

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}

function collect() {
  const rows = [], images = {}, seen = {};
  for (const file of walk(DIR).filter((f) => /\.txt$/i.test(f)).sort()) {
    const rel = path.relative(DIR, file).split(path.sep).join("/");
    const f = NetFile.parse(fs.readFileSync(file, "utf8"), rel);
    const address = f.address || NetFile.address(rel.replace(/\.txt$/i, ""));
    if (!address) throw new Error(`${rel}: no usable address`);
    if (seen[address]) throw new Error(`${rel}: address ${address} is also used by ${seen[address]}`);
    seen[address] = rel;

    const base = file.replace(/\.txt$/i, "");
    const pic = f.image ? path.join(path.dirname(file), f.image)
      : [".jpg", ".jpeg", ".png"].map((x) => base + x).find((p) => fs.existsSync(p));
    let image_v = 0;
    if (pic) {
      if (!fs.existsSync(pic)) throw new Error(`${rel}: IMAGE ${f.image} not found`);
      const bytes = fs.readFileSync(pic);
      if (bytes.length > 512 * 1024) throw new Error(`${rel}: picture is over 512 KB`);
      image_v = parseInt(crypto.createHash("sha1").update(bytes).digest("hex").slice(0, 7), 16) || 1;
      images[address] = { bytes, type: /\.png$/i.test(pic) ? "image/png" : "image/jpeg" };
    }
    rows.push({
      address, title: f.title, keywords: f.keywords, body: f.body, password: f.password, hint: f.hint,
      hack_level: f.hack_level, hidden: f.hidden, image_v, owner_id: null, source: "github",
    });
  }
  return { rows, images };
}

async function api(method, route, body, headers = {}) {
  const res = await fetch(URL_ + route, {
    method,
    headers: {
      apikey: KEY,
      ...(KEY.startsWith("eyJ") ? { Authorization: "Bearer " + KEY } : {}),
      ...(body && !(body instanceof Buffer) ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body == null ? undefined : body instanceof Buffer ? body : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${route} -> ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

(async () => {
  const { rows, images } = collect();
  console.log(`net/: ${rows.length} file(s), ${Object.keys(images).length} picture(s)`);
  for (const r of rows) {
    console.log(`  ${r.address}  "${r.title}"  [${r.keywords.join(", ")}]${r.password ? "  LOCKED/ICE " + r.hack_level : ""}${r.hidden ? "  HIDDEN" : ""}`);
  }
  if (DRY) return;
  if (!KEY) throw new Error("SUPABASE_SECRET_KEY is not set. Add it under the repository's Settings > Secrets and variables > Actions.");
  if (!URL_) throw new Error("No Supabase URL.");

  const saved = rows.length
    ? await api("POST", "/rest/v1/net_files?on_conflict=address", rows,
        { Prefer: "resolution=merge-duplicates,return=representation" })
    : [];
  for (const s of saved) {
    const img = images[s.address];
    if (!img) continue;
    await api("POST", `/storage/v1/object/net/${s.id}.jpg`, img.bytes,
      { "Content-Type": img.type, "x-upsert": "true", "cache-control": "max-age=31536000" });
  }

  const keep = new Set(rows.map((r) => r.address));
  const existing = await api("GET", "/rest/v1/net_files?source=eq.github&select=id,address,image_v");
  const gone = existing.filter((e) => !keep.has(e.address));
  if (gone.length) {
    await api("DELETE", `/rest/v1/net_files?id=in.(${gone.map((g) => g.id).join(",")})`);
    const pics = gone.filter((g) => g.image_v).map((g) => g.id + ".jpg");
    if (pics.length) await api("DELETE", "/storage/v1/object/net", { prefixes: pics });
  }
  console.log(`Imported ${saved.length}, removed ${gone.length}: ${gone.map((g) => g.address).join(", ") || "-"}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
