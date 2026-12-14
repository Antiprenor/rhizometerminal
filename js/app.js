// AetherTech terminal: shared helpers for every page.
(function () {
  const cfg = window.AT_CONFIG;
  // Email links (confirm, reset) arrive with tokens in the hash; remember it before Supabase clears it.
  const initialHash = location.hash;
  const configured = cfg && !cfg.SUPABASE_URL.includes("YOUR-PROJECT");
  const sb = configured
    ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY)
    : null;

  const ROLE_LABELS = { xl: "XL", admin: "ADMIN", citizen: "CITIZEN", security: "SECURITY" };
  const SEC_LEVELS = { 1: "BASIC", 2: "AGENT", 3: "OFFICER" };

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
    location.href = "index.html";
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
    return { uid, profile, roles: roles || [], has, secLevel };
  }

  function roleTags(roles) {
    return roles
      .map((r) => {
        const label = ROLE_LABELS[r.role] || r.role.toUpperCase();
        const lvl = r.role === "security" ? ":" + SEC_LEVELS[r.level] : "";
        const cls = r.role === "xl" ? "warn" : r.role === "security" ? "alert" : "";
        return `<span class="tag ${cls}">${esc(label + lvl)}</span>`;
      })
      .join("");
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
    { href: "security.html", key: "F2", label: "SECURITY", path: "/sec/casefiles", skin: "security",
      show: (me) => me.has("security") || me.has("xl") },
    { href: "control.html", key: "F3", label: "CONTROL", path: "/ctl/roles", skin: "control",
      show: (me) => me.has("xl") || me.has("admin") },
  ];
  const addNav = (entry) => NAV.push(entry);

  // ---------- Status bar ----------
  // Pages and later features update it with AT.status.set({ credits, unread }).
  // Until credits and messages exist these show "----" and "0".
  const status = {
    el: null,
    set(values) {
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
    document.body.classList.add("has-chrome");
    const page = NAV.find((n) => n.href === active);
    if (page?.skin) document.body.classList.add("skin-" + page.skin);

    const top = document.createElement("header");
    top.className = "status";
    top.innerHTML = `
      <span class="node">&#9670; <b>AETHERTECH</b></span>
      <span class="item" title="Signal"><span class="signal" aria-label="signal"><i></i><i></i><i></i><i></i></span><span class="nocarrier">NO CARRIER</span></span>
      <span class="spacer"></span>
      <span class="item credits" title="Credits"><span class="lbl">CR</span><span class="val">----</span></span>
      <span class="item pings" title="Unread pings" data-count="0"><span class="lbl">PING</span><span class="val">0</span></span>
      <span class="item clock"></span>`;
    document.body.prepend(top);
    status.el = top;
    runSignal(top.querySelector(".signal"));

    // Page header: NODE://AETHERTECH/home  handle
    const main = document.querySelector("main");
    const head = document.createElement("div");
    head.className = "pagehead";
    head.innerHTML = `<span class="path">NODE://AETHERTECH${esc(page?.path || "")}</span><span class="rule"></span><span>${esc(me.profile?.handle || "?")}</span>`;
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
      <p class="kv"><span>GAME ID</span><span class="dots"></span><span>${esc(me.profile?.game_id || "")}</span></p>
      <div>${roleTags(me.roles)}</div>
      <label>SCREEN EFFECTS</label>
      <div class="fx-pick">
        ${["full", "low", "off"].map((l) => `<button type="button" class="small" data-fx="${l}" aria-pressed="${fx === l}">${l.toUpperCase()}</button>`).join("")}
      </div>
      <p class="muted" style="font-size:.85rem">LOW stops flicker and motion. OFF removes glow and scanlines.</p>
      <p><button type="button" class="danger wide" id="dc">DISCONNECT</button></p>`;
    document.body.append(back, sheet);
    sheet.querySelectorAll("[data-fx]").forEach((b) => b.onclick = () => {
      applyFx(b.dataset.fx);
      sheet.querySelectorAll("[data-fx]").forEach((x) => x.setAttribute("aria-pressed", x === b));
    });
    sheet.querySelector("#dc").onclick = disconnect;
    sheet.querySelector("[aria-pressed='true']").focus();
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
    if (!me) { location.href = "index.html"; return null; }
    chrome(me, active);
    if (allowed && !allowed.some((r) => me.has(r))) {
      deny("Your credentials do not open this node.");
      return null;
    }
    return me;
  }

  window.AT = {
    sb, configured, initialHash, esc, jackIn, pageUrl, disconnect, whoami, guard, deny, roleTags,
    applyFx, fxLevel, wait, powerOff, status, NAV, addNav, SEC_LEVELS,
    GLITCH_RATE: 1, // 0.5 = calmer, 2 = twice as often. Later set by the XL panel.
  };
})();
