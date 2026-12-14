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

  // Effects setting: full, low (no flicker) or off. Stored per device.
  function applyFx() {
    const fx = localStorage.getItem("at-fx") || "full";
    document.body.classList.toggle("fx-flicker", fx === "full");
    document.body.classList.toggle("fx-off", fx === "off");
    return fx;
  }

  // Status bar on top, dock at the bottom. Links only appear for roles you hold,
  // but the database is what actually enforces access.
  function chrome(me, active) {
    const top = document.createElement("div");
    top.className = "status";
    top.innerHTML = `
      <span>NODE: AETHERTECH</span>
      <span>${esc(me.profile?.handle || "?")} / ${esc(me.profile?.game_id || "")}</span>
      <span id="clock"></span>`;
    document.body.prepend(top);

    const links = [["home.html", "F1", "HOME"]];
    if (me.has("security") || me.has("xl")) links.push(["security.html", "F2", "SECURITY"]);
    if (me.has("xl") || me.has("admin")) links.push(["control.html", "F3", "CONTROL"]);

    const dock = document.createElement("nav");
    dock.className = "dock";
    dock.innerHTML =
      links.map(([href, key, label]) =>
        `<a href="${href}" ${href === active ? 'aria-current="page"' : ""}><span class="key">${key}</span>${label}</a>`
      ).join("") +
      `<button type="button" id="dc"><span class="key">ESC</span>DISCONNECT</button>`;
    document.body.append(dock);
    dock.querySelector("#dc").onclick = disconnect;

    // Function keys on a keyboard (kiosk, desktop).
    document.addEventListener("keydown", (e) => {
      if (e.target.matches("input, textarea")) return;
      const hit = links.find(([, key]) => key === e.key);
      if (hit) location.href = hit[0];
      if (e.key === "Escape") disconnect();
    });

    const tick = () => {
      document.getElementById("clock").textContent = new Date().toTimeString().slice(0, 8);
    };
    tick();
    setInterval(tick, 1000);
  }

  function deny(message) {
    document.querySelector("main").innerHTML = `
      <div class="denied">
        <div class="big alert">ACCESS DENIED</div>
        <p>${esc(message)}</p>
        <p><a href="home.html">Return to node</a></p>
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

  window.AT = { sb, configured, initialHash, esc, jackIn, pageUrl, disconnect, whoami, guard, deny, roleTags, applyFx, SEC_LEVELS };
})();
