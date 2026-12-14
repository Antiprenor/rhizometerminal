// Rhizome-terminal: shared helpers for every page.
(function () {
  const cfg = window.AT_CONFIG;
  // Email links (confirm, reset) arrive with tokens in the hash; remember it before Supabase clears it.
  const initialHash = location.hash;
  // A page shown inside the home dashboard's MAIN SCREEN runs "embedded": no status bar,
  // dock or CRT overlay of its own (the home page around it has those).
  let embedded = false;
  try { embedded = window.top !== window.self && !!window.parent.AT; } catch (e) { embedded = false; }
  const topNav = (href) => { (embedded ? window.top : window).location.href = href; };
  const configured = cfg && !cfg.SUPABASE_URL.includes("YOUR-PROJECT");
  const sb = configured
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  const ROLE_LABELS = { xl: "XL", admin: "ADMIN", citizen: "CITIZEN", security: "SECURITY", publisher: "PUBLISHER", hacker: "HACKER" };
  // GUESS: the currency's in-world name is not chosen yet (open question in the brief).
  const CURRENCY = "CR";
  const SEC_LEVELS = { 1: "BASIC", 2: "AGENT", 3: "OFFICER" };
  // HACKER levels (08_net_hackers.sql). GUESS: in-world names, change freely.
  //   1 cracks level 1 files and traces IDs, 2 also breaches directories and sees
  //   wanted status + NET files on a trace, 3 cracks anything, sees hidden files and messages.
  const HACK_LEVELS = { 1: "SCRIPTER", 2: "BREAKER", 3: "GHOST" };
  // Security wanted levels (06_profiles_security.sql). GUESS: in-world names, change freely.
  const WANTED = {
    0: { code: "CLR", label: "CLEAR", desc: "No flag.", cls: "ok" },
    1: { code: "REC", label: "ON RECORD", desc: "Known offences. Not wanted.", cls: "" },
    2: { code: "POI", label: "PERSON OF INTEREST", desc: "Wanted for questioning.", cls: "warn" },
    3: { code: "DET", label: "DETAIN", desc: "Wanted for apprehension.", cls: "alert" },
    4: { code: "PRI", label: "PRIORITY TARGET", desc: "Major wanted. All units.", cls: "alert" },
  };

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Players type a handle; the database hands back the account's email only if the
  // passcode is right (see login_email in 01_schema.sql), then we sign in normally.
  async function jackIn(handle, password) {
    const { data: email, error } = await sb.rpc("login_email", { p_handle: handle, p_password: password });
    if (error) throw new Error(error.message.includes("AT_LOCKED") ? "LOCKED" : "NODE");
    if (!email) throw new Error("DENIED");
    const res = await sb.auth.signInWithPassword({ email, password });
    if (res.error) throw new Error(res.error.code === "email_not_confirmed" ? "UNCONFIRMED" : "DENIED");
  }

  // Where Supabase email links (confirm, reset) send people back to.
  function pageUrl(page) {
    return new URL(page, location.href).href.split("#")[0].split("?")[0];
  }

  async function disconnect() {
    await sb.auth.signOut();
    sessionStorage.removeItem("at-booted");
    await powerOff();
    topNav("index.html");
  }

  // Loads the logged-in user's profile and roles, or null when logged out.
  async function whoami() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return null;
    const uid = session.user.id;
    const [{ data: profile }, { data: roles }] = await Promise.all([
      sb.from("profiles").select("*").eq("id", uid).single(),
      sb.from("user_roles").select("role, level").eq("user_id", uid),
    ]);
    const has = (r) => (roles || []).some((x) => x.role === r);
    const secLevel = (roles || []).find((x) => x.role === "security")?.level || 0;
    const hackLevel = has("xl") ? 3 : (roles || []).find((x) => x.role === "hacker")?.level || 0;
    return { uid, profile, roles: roles || [], has, secLevel, hackLevel };
  }

  function roleTags(roles) {
    return roles
      .map((r) => {
        const label = ROLE_LABELS[r.role] || r.role.toUpperCase();
        const lvl = r.role === "security" ? ":" + SEC_LEVELS[r.level] : r.role === "hacker" ? ":" + HACK_LEVELS[r.level] : "";
        const cls = r.role === "xl" ? "warn" : r.role === "security" ? "alert" : r.role === "hacker" ? "ok" : "";
        return `<span class="tag ${cls}">${esc(label + lvl)}</span>`;
      })
      .join("");
  }

  // "[DET] DETAIN" tag for a wanted level; empty for 0 unless showClear.
  function wantedTag(level, showClear = false) {
    const w = WANTED[level || 0];
    if (!level && !showClear) return "";
    return `<span class="tag wanted w${level || 0} ${w.cls}" title="${esc(w.desc)}">${w.code} ${esc(w.label)}</span>`;
  }

  // ---------- Screen effects ----------
  // full, low or off, stored per device. Phones that ask for less motion start on low.
  function fxLevel() {
    const saved = localStorage.getItem("at-fx");
    if (saved) return saved;
    return matchMedia("(prefers-reduced-motion: reduce)").matches ? "low" : "full";
  }

  let glitchTimer = null;
  function applyFx(level) {
    if (level) localStorage.setItem("at-fx", level);
    const fx = fxLevel();
    const b = document.body;
    ["full", "low", "off"].forEach((l) => b.classList.toggle("fx-" + l, fx === l));
    if (embedded) { b.classList.add("embedded"); return fx; }
    if (!document.querySelector(".crt-overlay")) {
      const o = document.createElement("div");
      o.className = "crt-overlay";
      o.setAttribute("aria-hidden", "true");
      b.append(o);
    }
    // Rare screen tear. GLITCH_RATE is a stand-in for the GM-set glitch strength in the brief.
    clearTimeout(glitchTimer);
    if (fx === "full") {
      const next = () => {
        glitchTimer = setTimeout(() => {
          b.classList.add("glitch");
          setTimeout(() => b.classList.remove("glitch"), 300);
          next();
        }, (20 + Math.random() * 40) * 1000 / AT.GLITCH_RATE);
      };
      next();
    }
    return fx;
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function powerOff() {
    if (fxLevel() === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    document.body.classList.add("power-off");
    await wait(450);
  }

  // ---------- Navigation ----------
  // One entry per terminal page. To add a page: push an entry here (or call AT.addNav
  // before AT.guard) and it appears in the dock, gets its F-key and its skin.
  //   show(me): whether this user gets the dock button (the database still enforces access)
  //   skin:     optional body class suffix, e.g. "security" -> body.skin-security
  const NAV = [
    { href: "home.html", key: "F1", label: "HOME", path: "/home", show: () => true },
    { href: "msg.html", key: "F2", label: "MSG", path: "/msg", badge: "unread", show: () => true },
    { href: "wallet.html", key: "F3", label: "CREDITS", path: "/wallet", show: () => true },
    { href: "news.html", key: "F4", label: "NEWS", path: "/news", show: () => true },
    { href: "security.html", key: "F5", label: "SECURITY", path: "/sec/casefiles", skin: "security",
      show: (me) => me.has("security") || me.has("xl") },
    { href: "control.html", key: "F6", label: "CONTROL", path: "/ctl/roles", skin: "control",
      show: (me) => me.has("xl") || me.has("admin") },
    { href: "xl.html", key: "F7", label: "XL", path: "/xl/panel", skin: "control",
      show: (me) => me.has("xl") },
    { href: "net.html", key: "F8", label: "NET", path: "/net", show: () => true },
    { href: "hack.html", key: "F9", label: "HACK", path: "/ice/breach", skin: "hack",
      show: (me) => me.hackLevel > 0 },
    // Pages without a dock key: they still get their path and skin.
    { href: "profile.html", key: "", label: "", path: "/id", show: () => false },
    { href: "dossier.html", key: "", label: "", path: "/sec/dossier", skin: "security", show: () => false },
  ];
  const addNav = (entry) => NAV.push(entry);

  // ---------- Status bar ----------
  // live() below keeps it current: AT.status.set({ credits, unread }).
  const status = {
    el: null,
    set(values) {
      if (embedded) { window.parent.AT.status.set(values); return; }
      emit("status", values);
      if (!this.el) return;
      if ("credits" in values) {
        this.el.querySelector(".credits .val").textContent =
          values.credits == null ? "----" : Number(values.credits).toLocaleString("en-US");
      }
      if ("unread" in values) {
        const n = Number(values.unread) || 0;
        const p = this.el.querySelector(".pings");
        p.dataset.count = n;
        p.querySelector(".val").textContent = n;
        document.querySelectorAll(".dock [data-badge='unread']").forEach((b) => {
          b.textContent = n;
          b.classList.toggle("hidden", n === 0);
        });
      }
    },
  };

  // Cosmetic signal strength: drifts between 2 and 4 bars, drops to NO CARRIER when offline.
  function runSignal(el) {
    let bars = 3;
    const tick = () => {
      if (!navigator.onLine) bars = 0;
      else bars = Math.max(2, Math.min(4, (bars || 3) + Math.round(Math.random() * 2 - 1)));
      el.dataset.bars = bars;
    };
    tick();
    setInterval(tick, 4000);
    addEventListener("online", tick);
    addEventListener("offline", tick);
  }

  function chrome(me, active) {
    const page = NAV.find((n) => n.href === active);
    if (page?.skin) document.body.classList.add("skin-" + page.skin);
    if (embedded) {
      // Links back to home (and anything marked target=_top) leave the main screen.
      document.addEventListener("click", (e) => {
        const a = e.target.closest("a[href]");
        if (a && /(^|\/)(home|index)\.html/.test(a.getAttribute("href"))) { e.preventDefault(); topNav(a.href); }
      });
      return;
    }
    document.body.classList.add("has-chrome");

    const top = document.createElement("header");
    top.className = "status";
    top.innerHTML = `
      <span class="node">&#9670; <b>RHIZOME</b></span>
      <span class="item" title="Signal"><span class="signal" aria-label="signal"><i></i><i></i><i></i><i></i></span><span class="nocarrier">NO CARRIER</span></span>
      <span class="spacer"></span>
      <a class="item credits" href="wallet.html" title="Credits"><span class="lbl">${CURRENCY}</span><span class="val">----</span></a>
      <a class="item pings" href="msg.html" title="Unread pings" data-count="0"><span class="lbl">PING</span><span class="val">0</span></a>
      <span class="item clock"></span>`;
    document.body.prepend(top);
    status.el = top;
    runSignal(top.querySelector(".signal"));

    // Page header: NODE://RHIZOME/home  handle
    const main = document.querySelector("main");
    const head = document.createElement("div");
    head.className = "pagehead";
    head.innerHTML = `<span class="path">NODE://RHIZOME${esc(page?.path || "")}</span><span class="rule"></span><span>${esc(me.profile?.handle || "?")}</span>`;
    main.before(head);
    head.classList.add("wrap");

    // Dock: one keycap per page this user can open, then SYS.
    const links = NAV.filter((n) => n.show(me));
    const dock = document.createElement("nav");
    dock.className = "dock";
    dock.setAttribute("aria-label", "Terminal");
    dock.innerHTML =
      links.map((n) =>
        `<a class="cap" href="${n.href}" ${n.href === active ? 'aria-current="page"' : ""}><span class="key">${n.key}</span>${esc(n.label)}${n.badge ? `<span class="badge hidden" data-badge="${n.badge}">0</span>` : ""}</a>`
      ).join("") +
      `<button type="button" class="cap" id="sysbtn" aria-haspopup="dialog"><span class="key">F10</span>SYS</button>`;
    document.body.append(dock);
    dock.querySelector("#sysbtn").onclick = () => toggleSys(me);

    // Function keys on a keyboard (kiosk, desktop). Escape closes SYS, F10 opens it.
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.querySelector(".sheet")) { toggleSys(me, false); return; }
      if (e.target.matches("input, textarea, select")) return;
      const hit = links.find((n) => n.key === e.key);
      if (hit) { e.preventDefault(); location.href = hit.href; }
      if (e.key === "F10") { e.preventDefault(); toggleSys(me); }
    });

    const clock = top.querySelector(".clock");
    const tick = () => { clock.textContent = new Date().toTimeString().slice(0, 8); };
    tick();
    setInterval(tick, 1000);

    // CRT power-on right after jacking in.
    if (sessionStorage.getItem("at-poweron")) {
      sessionStorage.removeItem("at-poweron");
      document.body.classList.add("power-on");
      setTimeout(() => document.body.classList.remove("power-on"), 700);
    }
  }

  // SYS sheet: who you are, screen effects, disconnect. Same on every page.
  function toggleSys(me, open) {
    const existing = document.querySelector(".sheet");
    if (open === false || existing) {
      existing?.remove();
      document.querySelector(".sheet-backdrop")?.remove();
      return;
    }
    const back = document.createElement("div");
    back.className = "sheet-backdrop";
    back.onclick = () => toggleSys(me, false);
    const sheet = document.createElement("section");
    sheet.className = "panel sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", "System");
    const fx = fxLevel();
    sheet.innerHTML = `
      <h2>// SYS</h2>
      <p class="kv"><span>USER</span><span class="dots"></span><span>${esc(me.profile?.handle || "?")}</span></p>
      <p class="kv"><span>ID-NUMBER</span><span class="dots"></span><span>${esc(me.profile?.game_id || "")}</span></p>
      <div>${roleTags(me.roles)}</div>
      <label>SCREEN EFFECTS</label>
      <div class="fx-pick">
        ${["full", "low", "off"].map((l) => `<button type="button" class="small" data-fx="${l}" aria-pressed="${fx === l}">${l.toUpperCase()}</button>`).join("")}
      </div>
      <p class="muted" style="font-size:.85rem">LOW stops flicker and motion. OFF removes glow and scanlines.</p>
      <label>PING SOUND</label>
      <div class="fx-pick">
        ${["off", "on"].map((l) => `<button type="button" class="small" data-snd="${l}" aria-pressed="${soundOn() === (l === "on")}">${l.toUpperCase()}</button>`).join("")}
      </div>
      <p><button type="button" class="danger wide" id="dc">DISCONNECT</button></p>`;
    document.body.append(back, sheet);
    sheet.querySelectorAll("[data-fx]").forEach((b) => b.onclick = () => {
      applyFx(b.dataset.fx);
      sheet.querySelectorAll("[data-fx]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    });
    sheet.querySelectorAll("[data-snd]").forEach((b) => b.onclick = () => {
      localStorage.setItem("at-sound", b.dataset.snd);
      sheet.querySelectorAll("[data-snd]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      if (b.dataset.snd === "on") blip();
    });
    sheet.querySelector("#dc").onclick = disconnect;
    sheet.querySelector("[aria-pressed='true']").focus();
  }

  // ---------- Live pings ----------
  // While a page is open, new messages and credit movements arrive through Supabase
  // Realtime (the database only sends rows this user may read). Pages listen with
  // AT.on("message", fn) / AT.on("ledger", fn) / AT.on("refresh", fn).
  const listeners = {};
  function on(evt, fn) { (listeners[evt] ||= []).push(fn); }
  function emit(evt, data) { (listeners[evt] || []).forEach((fn) => { try { fn(data); } catch (e) { console.error(e); } }); }

  let meRef = null;
  const handleCache = {};
  async function handleOf(uid) {
    if (!uid) return null;
    if (!(uid in handleCache)) {
      const { data } = await sb.from("profiles").select("handle").eq("id", uid).maybeSingle();
      handleCache[uid] = data?.handle || "unknown";
    }
    return handleCache[uid];
  }

  // Re-reads balance and unread count (on load, when the tab comes back, after actions).
  async function refresh() {
    if (!meRef) return;
    const [{ data: w }, { count }] = await Promise.all([
      sb.from("wallets").select("balance").eq("user_id", meRef.uid).maybeSingle(),
      sb.from("messages").select("id", { count: "exact", head: true })
        .eq("recipient_id", meRef.uid).is("read_at", null),
    ]);
    status.set({ credits: w ? w.balance : null, unread: count || 0 });
    emit("refresh", { balance: w?.balance, unread: count || 0 });
  }

  function live(me) {
    meRef = me;
    refresh();
    const uid = me.uid;
    sb.channel("pings-" + uid)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages", filter: "recipient_id=eq." + uid },
        async ({ new: m }) => {
          const from = m.sender_id ? (await handleOf(m.sender_id)) : "NODE BROADCAST";
          m.from_handle = from;
          refresh();
          emit("message", m);
          if (!embedded && !threadOpen(String(m.sender_id || "node"))) {
            const kind = m.kind || "text";
            const title = { request: "CR REQUEST", payment: `+${cr(m.amount)} ${CURRENCY}`, declined: "DECLINED", cancelled: "CANCELLED" }[kind] || "PING";
            toast(`${title} // ${from}`, m.body, "msg.html?with=" + encodeURIComponent(m.sender_id ? from : "node"),
              kind === "payment" ? "ok" : kind === "declined" ? "alert" : "");
          }
        })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "ledger", filter: "to_id=eq." + uid },
        async ({ new: l }) => {
          refresh();
          emit("ledger", l);
          if (embedded || l.kind === "transfer") return; // player payments arrive as a chat message with its own ping
          const from = l.from_id ? await handleOf(l.from_id) : "NODE";
          toast(`+${cr(l.amount)} // ${from}`, l.memo || "Credits received.", "wallet.html", "ok");
        })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "ledger", filter: "from_id=eq." + uid },
        ({ new: l }) => {
          refresh();
          emit("ledger", l);
          if (!embedded && l.kind === "take") toast(`-${cr(l.amount)} // NODE`, l.memo || "Credits withdrawn.", "wallet.html", "alert");
        })
      .subscribe();
    // Phones drop the live link when the screen locks; catch up when the page is back.
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  }

  // Is that chat open on screen, here or in the home dashboard's main screen?
  function threadOpen(key) {
    const docs = [document];
    document.querySelectorAll("iframe").forEach((f) => { try { if (f.contentDocument) docs.push(f.contentDocument); } catch (e) { /* other origin */ } });
    return docs.some((d) => d.location.pathname.endsWith("msg.html") && d.body?.dataset.thread === key);
  }

  // Small in-world notification in the corner. kind: "" (yellow ping), "ok", "alert".
  function toast(title, body, href, kind = "") {
    let box = document.querySelector(".toasts");
    if (!box) {
      box = document.createElement("div");
      box.className = "toasts";
      box.setAttribute("role", "status");
      box.setAttribute("aria-live", "polite");
      document.body.append(box);
    }
    const t = document.createElement(href ? "a" : "div");
    t.className = "toast " + kind;
    if (href) t.href = href;
    t.innerHTML = `<b>${esc(title)}</b><span>${esc(String(body).slice(0, 120))}</span>`;
    box.prepend(t);
    while (box.children.length > 3) box.lastChild.remove();
    setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 400); }, 6000);
    blip();
  }

  // Notification blip, off by default (brief). Toggle in SYS.
  const soundOn = () => localStorage.getItem("at-sound") === "on";
  let audio = null;
  function blip() {
    if (!soundOn()) return;
    try {
      audio ||= new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = "square";
      o.frequency.setValueAtTime(880, audio.currentTime);
      o.frequency.setValueAtTime(1320, audio.currentTime + 0.07);
      g.gain.setValueAtTime(0.04, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.18);
      o.connect(g).connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + 0.2);
    } catch (e) { /* no audio, no problem */ }
  }

  // "4m ago", "2h ago", then a date.
  function ago(ts) {
    const s = (Date.now() - new Date(ts)) / 1000;
    if (s < 60) return "now";
    if (s < 3600) return Math.floor(s / 60) + "m ago";
    if (s < 86400) return Math.floor(s / 3600) + "h ago";
    return new Date(ts).toLocaleDateString();
  }
  const cr = (n) => Number(n || 0).toLocaleString("en-US");

  // Database error codes from 03_v1_features.sql, in in-world words.
  function dbError(error) {
    const m = error?.message || "";
    const known = {
      AT_NO_SUCH_ACCOUNT: "UNKNOWN RECIPIENT: no handle or ID-number matches.",
      AT_SELF: "LOOP DETECTED: you cannot send to yourself.",
      AT_BAD_AMOUNT: "INVALID AMOUNT.",
      AT_INSUFFICIENT: "INSUFFICIENT " + CURRENCY + ".",
      AT_ACCESS_DENIED: "ACCESS DENIED.",
      AT_REQUEST_CLOSED: "REQUEST ALREADY CLOSED.",
      AT_TOO_MANY_REQUESTS: "TOO MANY OPEN REQUESTS to this person.",
      AT_CLEARANCE: "CLEARANCE TOO LOW for that wanted level.",
      AT_BAD_LEVEL: "INVALID WANTED LEVEL.",
      AT_NO_SUCH_FILE: "404 // NO FILE AT THAT ADDRESS.",
      AT_BAD_PASSWORD: "WRONG PASSWORD. Attempt logged.",
      AT_NOT_HACKER: "NO INTRUSION SUITE INSTALLED.",
      AT_HACK_LEVEL: "ICE TOO STRONG for your hacker level.",
      AT_ICE: "BLACK ICE: this account cannot be traced.",
      AT_NET_QUOTA: "STORAGE FULL: 20 files per citizen.",
      net_files_address_key: "ADDRESS TAKEN: pick another address.",
      net_files_address_check: "BAD ADDRESS: use letters, numbers, - _ . and / only.",
    };
    const k = Object.keys(known).find((x) => m.includes(x));
    if (k) return known[k];
    if (/row-level security|permission denied/i.test(m)) return "ACCESS DENIED.";
    return "NODE UNREACHABLE: " + m;
  }

  // Intrusion animation for hacks: scrolling hex and a block meter in `box` for about
  // `seconds`, then resolves. Shorter with screen effects off. Pure show; the database decides.
  async function crack(box, seconds, label = "BREACHING") {
    const fast = fxLevel() === "off" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    const total = (fast ? 0.6 : seconds) * 1000;
    box.innerHTML = `<p class="ok">${esc(label)} ...</p><pre class="crack" aria-hidden="true"></pre><div class="meter"></div>`;
    const pre = box.querySelector("pre"), meter = box.querySelector(".meter");
    meter.innerHTML = "<i></i>".repeat(20);
    const hex = () => Array.from({ length: 6 }, () => Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0")).join(" ");
    const verbs = ["PROBE", "SPOOF", "INJECT", "FORK", "DECRYPT", "BYPASS", "TRACE", "PATCH"];
    const t0 = performance.now();
    while (performance.now() - t0 < total) {
      const f = (performance.now() - t0) / total;
      const lines = pre.textContent.split("\n").slice(-6);
      lines.push(`${verbs[Math.floor(Math.random() * verbs.length)].padEnd(8)} 0x${hex()}`);
      pre.textContent = lines.join("\n");
      meter.querySelectorAll("i").forEach((i, n) => i.classList.toggle("on", n < Math.round(f * 20)));
      await wait(70);
    }
    meter.querySelectorAll("i").forEach((i) => i.classList.add("on"));
  }

  function deny(message) {
    document.querySelector("main").innerHTML = `
      <div class="denied">
        <div class="big alert">ACCESS DENIED</div>
        <p>${esc(message)}</p>
        <p><a class="btn" href="home.html">RETURN TO NODE</a></p>
      </div>`;
  }

  // Use at the top of every page behind the login.
  // Returns the user, or null after redirecting / showing an in-world error.
  async function guard(active, allowed) {
    applyFx();
    if (!sb) {
      document.querySelector("main").innerHTML =
        '<p class="alert">NODE UNREACHABLE</p><p class="muted">Setup: fill in js/config.js.</p>';
      return null;
    }
    const me = await whoami();
    if (!me) { topNav("index.html"); return null; }
    chrome(me, active);
    live(me);
    if (allowed && !allowed.some((r) => me.has(r))) {
      deny("Your credentials do not open this node.");
      return null;
    }
    return me;
  }

  window.AT = {
    sb, configured, initialHash, esc, jackIn, pageUrl, disconnect, whoami, guard, deny, roleTags,
    applyFx, fxLevel, wait, powerOff, status, NAV, addNav, SEC_LEVELS, HACK_LEVELS, WANTED, wantedTag,
    CURRENCY, on, refresh, toast, ago, cr, dbError, embedded, crack,
    GLITCH_RATE: 1, // 0.5 = calmer, 2 = twice as often. Later set by the XL panel.
  };
})();
