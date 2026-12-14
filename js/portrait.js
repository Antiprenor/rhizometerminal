// Rhizome-terminal: citizen portraits (07_portraits.sql).
// Players pick a photo, pan and zoom it inside a 4:5 frame, and the browser runs it
// through an amber CRT filter. Only the small filtered JPEG is uploaded.
//   AT.portrait.img(profile, cls)   <img> for a profile, or an initials chip if none
//   AT.portrait.editor(profile, onDone)   opens the upload sheet for that profile
//   AT.portrait.capture(opts)   the same crop + filter sheet for any picture (NET files use it):
//     { w, h, title, removable, save: async (blob) => {}, remove: async () => {} }
(function () {
  const W = 240, H = 300;              // stored size, 4:5 like an ID card photo
  const BUCKET = "portraits";
  const QUALITY = 0.85;

  // Amber ramp from the tube's black to hot white-amber. Matches --bg / --amber in terminal.css.
  const RAMP = [
    [0.00, [10, 6, 0]],
    [0.30, [70, 40, 0]],
    [0.62, [200, 128, 0]],
    [0.85, [255, 176, 0]],
    [1.00, [255, 236, 170]],
  ];
  const LUT = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    let k = 0;
    while (k < RAMP.length - 2 && t > RAMP[k + 1][0]) k++;
    const [t0, c0] = RAMP[k], [t1, c1] = RAMP[k + 1];
    const f = (t - t0) / (t1 - t0);
    for (let c = 0; c < 3; c++) LUT[i * 3 + c] = c0[c] + (c1[c] - c0[c]) * f;
  }
  // Four tones for the DITHER style.
  const TONES = [0, 90, 185, 255];
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

  // Turns the cropped colour picture on ctx into the terminal look, in place.
  function filter(ctx, style) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const n = W * H;
    const lum = new Float32Array(n);
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const l = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
      lum[i] = l;
      hist[l | 0]++;
    }
    // Auto levels: stretch the 2nd..98th percentile to full range, so dark phone photos still read.
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.02) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= n * 0.02) { hi = v; break; } }
    const span = Math.max(hi - lo, 30);

    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        let t = Math.min(1, Math.max(0, (lum[i] - lo) / span));
        t = t * t * (3 - 2 * t) * 0.65 + t * 0.35;                // gentle S-curve for contrast
        const dx = x / W - 0.5, dy = y / H - 0.5;
        t *= 1 - 0.55 * (dx * dx + dy * dy);                       // vignette, like the tube's edge
        let v;
        if (style === "dither") {
          const s = t * 3 + (BAYER[(y & 3) * 4 + (x & 3)] / 16 - 0.5);
          v = TONES[Math.max(0, Math.min(3, Math.round(s)))];
        } else {
          v = t * 255 + (Math.random() - 0.5) * 14;                // film grain
          if (y % 3 === 2) v *= 0.55;                              // scanlines
          v = Math.max(0, Math.min(255, v));
        }
        const o = i * 4, l = (v | 0) * 3;
        d[o] = LUT[l]; d[o + 1] = LUT[l + 1]; d[o + 2] = LUT[l + 2];
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // Phone photos can be 12+ megapixels; shrink once so panning stays smooth.
  async function loadFile(file) {
    let src;
    try {
      src = await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch (e) {
      src = await new Promise((ok, fail) => {
        const im = new Image();
        im.onload = () => ok(im);
        im.onerror = () => fail(new Error("BAD_IMAGE"));
        im.src = URL.createObjectURL(file);
      });
    }
    const w = src.width, h = src.height;
    const scale = Math.min(1, 1200 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  function url(profile) {
    if (!profile?.portrait_v || !AT.sb) return null;
    const { data } = AT.sb.storage.from(BUCKET).getPublicUrl(profile.id + ".jpg");
    return data.publicUrl + "?v=" + profile.portrait_v;
  }

  function img(profile, cls = "") {
    const u = url(profile);
    const initials = AT.esc((profile?.handle || "?").slice(0, 2).toUpperCase());
    return u
      ? `<img class="portrait ${cls}" src="${AT.esc(u)}" alt="Portrait of ${AT.esc(profile.handle)}" width="${W}" height="${H}" loading="lazy">`
      : `<div class="portrait portrait-none ${cls}" aria-hidden="true">${initials}</div>`;
  }

  // Crop + filter sheet. save(blob) gets the filtered JPEG; throw to show an error.
  function capture({ w: W = 240, h: H = 300, title = "PORTRAIT CAPTURE", removable = false, save, remove }) {
    document.querySelector(".sheet")?.remove();
    document.querySelector(".sheet-backdrop")?.remove();
    const back = document.createElement("div");
    back.className = "sheet-backdrop";
    const sheet = document.createElement("section");
    sheet.className = "panel sheet portrait-sheet";
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", title);
    sheet.innerHTML = `
      <h2>// ${AT.esc(title)}</h2>
      <div class="pe-frame" style="aspect-ratio:${W} / ${H};${W > H ? "width:min(22rem,80vw)" : ""}"><canvas width="${W}" height="${H}" aria-label="Preview"></canvas>
        <p class="pe-empty muted">NO SIGNAL<br>Select an image</p></div>
      <p class="pe-row">
        <label class="btn pe-pick">SELECT IMAGE<input type="file" accept="image/*" class="sr-only"></label>
      </p>
      <div class="pe-tools hidden">
        <label for="pe-zoom">ZOOM <span class="muted">(drag the picture to move it)</span></label>
        <input type="range" id="pe-zoom" min="1" max="4" step="0.01" value="1">
        <label>FILTER</label>
        <div class="fx-pick">
          <button type="button" class="small" data-style="crt" aria-pressed="true">CRT</button>
          <button type="button" class="small" data-style="dither" aria-pressed="false">DITHER</button>
        </div>
      </div>
      <p class="pe-row">
        <button type="button" id="pe-save" disabled>UPLOAD</button>
        <button type="button" id="pe-cancel">CANCEL</button>
        ${removable ? '<button type="button" class="danger" id="pe-del">REMOVE</button>' : ""}
      </p>
      <p id="pe-msg" role="status"></p>`;
    document.body.append(back, sheet);

    const canvas = sheet.querySelector("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const zoomEl = sheet.querySelector("#pe-zoom");
    const msg = sheet.querySelector("#pe-msg");
    let src = null, style = "crt", zoom = 1, cx = 0, cy = 0, raf = 0;

    const close = () => { back.remove(); sheet.remove(); };
    back.onclick = close;
    sheet.querySelector("#pe-cancel").onclick = close;

    // Crop window in source pixels: covers the 4:5 frame at zoom 1, smaller when zoomed in.
    function crop() {
      const cover = Math.min(src.width / W, src.height / H);
      const sw = (W * cover) / zoom, sh = (H * cover) / zoom;
      cx = Math.min(Math.max(cx, sw / 2), src.width - sw / 2);
      cy = Math.min(Math.max(cy, sh / 2), src.height - sh / 2);
      return { sx: cx - sw / 2, sy: cy - sh / 2, sw, sh };
    }

    function draw() {
      raf = 0;
      if (!src) return;
      const { sx, sy, sw, sh } = crop();
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(src, sx, sy, sw, sh, 0, 0, W, H);
      filter(ctx, style);
    }
    const redraw = () => { raf ||= requestAnimationFrame(draw); };

    sheet.querySelector("input[type=file]").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      msg.className = "muted"; msg.textContent = "DECODING";
      try {
        src = await loadFile(file);
      } catch (err) {
        msg.className = "alert"; msg.textContent = "UNREADABLE IMAGE. Try a JPEG or PNG.";
        return;
      }
      // Start centred, a little above the middle where faces usually are.
      cx = src.width / 2; cy = src.height * 0.42; zoom = 1; zoomEl.value = 1;
      sheet.querySelector(".pe-empty").remove();
      sheet.querySelector(".pe-tools").classList.remove("hidden");
      sheet.querySelector("#pe-save").disabled = false;
      msg.textContent = "";
      draw();
    };

    zoomEl.oninput = () => { zoom = Number(zoomEl.value); redraw(); };
    sheet.querySelectorAll("[data-style]").forEach((b) => b.onclick = () => {
      style = b.dataset.style;
      sheet.querySelectorAll("[data-style]").forEach((x) => x.setAttribute("aria-pressed", x === b));
      redraw();
    });

    // Drag to pan (mouse, touch, pen). Moving right shows more of the left side.
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (!src) return;
      canvas.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY };
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const { sw } = crop();
      const k = sw / canvas.getBoundingClientRect().width;
      cx -= (e.clientX - drag.x) * k;
      cy -= (e.clientY - drag.y) * k;
      drag = { x: e.clientX, y: e.clientY };
      redraw();
    });
    const stop = () => { drag = null; };
    canvas.addEventListener("pointerup", stop);
    canvas.addEventListener("pointercancel", stop);
    canvas.addEventListener("wheel", (e) => {
      if (!src) return;
      e.preventDefault();
      zoom = Math.min(4, Math.max(1, zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)));
      zoomEl.value = zoom;
      redraw();
    }, { passive: false });

    sheet.querySelector("#pe-save").onclick = async () => {
      draw();
      msg.className = "muted"; msg.textContent = "TRANSMITTING";
      const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", QUALITY));
      try { await save(blob); close(); }
      catch (err) { msg.className = "alert"; msg.textContent = AT.dbError(err); }
    };

    sheet.querySelector("#pe-del")?.addEventListener("click", async (e) => {
      if (e.target.dataset.armed !== "1") { e.target.dataset.armed = "1"; e.target.textContent = "CONFIRM REMOVE"; return; }
      try { await remove(); close(); }
      catch (err) { msg.className = "alert"; msg.textContent = AT.dbError(err); }
    });
  }

  // Portrait upload sheet. onDone(newVersion) runs after a save or removal.
  function editor(profile, onDone) {
    async function bump(v) {
      const { error } = await AT.sb.from("profiles").update({ portrait_v: v }).eq("id", profile.id);
      if (error) throw error;
      profile.portrait_v = v;
      onDone?.(v);
    }
    capture({
      w: W, h: H, title: "PORTRAIT CAPTURE", removable: !!profile.portrait_v,
      async save(blob) {
        const { error } = await AT.sb.storage.from(BUCKET)
          .upload(profile.id + ".jpg", blob, { upsert: true, contentType: "image/jpeg", cacheControl: "31536000" });
        if (error) throw error;
        // Seconds since 1970: always new, so phones never show a cached older picture.
        await bump(Math.max(Math.floor(Date.now() / 1000), (profile.portrait_v || 0) + 1));
      },
      async remove() {
        await AT.sb.storage.from(BUCKET).remove([profile.id + ".jpg"]);
        await bump(0);
      },
    });
  }

  window.AT.portrait = { img, url, editor, capture, filter, W, H };
})();
