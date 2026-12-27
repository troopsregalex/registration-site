/* Card and photo tools for the leader form (ported from the SGWEN leaders form).
   photoFromFile: a personal photo, resized and flattened to JPEG.
   cardFrom: an ID card photo → a straightened card image (automatic edge finding, the manual cropper as fallback).
   cameraShot: a live camera view with a card-shaped frame. Rejects when the camera is not allowed here.
   Exposed as window.CardKit. Needs the dialogs #dlgCam, #dlgShot, #dlgCrop in the page. */
(function () {
"use strict";
const $ = s => document.querySelector(s);
function canvasBlob(c) { return new Promise(r => c.toBlob(r, "image/jpeg", 0.86)); }
async function photoFromFile(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const s = Math.min(1, 900 / Math.max(bmp.width, bmp.height)), c = document.createElement("canvas");
  c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
  return canvasBlob(c);
}
/* ---------- ID card cropper: a card-shaped frame (85.6 × 54 mm); the photo moves, zooms and tilts under it ---------- */
const CARD = 85.6 / 54, OUT_W = 1200, OUT_H = Math.round(OUT_W / CARD);
const C = { bmp: null, rot: 0, tilt: 0, zoom: 1, px: 0, py: 0, det: null, flip: false, hint: null }; // px/py: pan as a fraction of the frame width
const cv = $("#cropCanvas"), box = $("#cropBox"), dlg = $("#dlgCrop");
function frame() { const W = cv.width, H = cv.height, fw = W * 0.86, fh = fw / CARD; return { W, H, fw, fh, x: (W - fw) / 2, y: (H - fh) / 2 }; }
function baseScale(fw, fh) { const r = C.rot % 2, w = r ? C.bmp.height : C.bmp.width, h = r ? C.bmp.width : C.bmp.height; return Math.max(fw / w, fh / h); }
function drawPhoto(g, cx, cy, fw, fh) {
  g.save(); g.translate(cx + C.px * fw, cy + C.py * fw); g.rotate((C.rot * 90 + C.tilt) * Math.PI / 180);
  const s = baseScale(fw, fh) * C.zoom; g.scale(s, s); g.drawImage(C.bmp, -C.bmp.width / 2, -C.bmp.height / 2); g.restore();
}
function drawCrop() {
  const dpr = devicePixelRatio || 1, w = box.clientWidth || 600;
  cv.width = Math.round(w * dpr); cv.height = Math.round(w * dpr * 0.72);
  const F = frame(), g = cv.getContext("2d");
  g.fillStyle = "#222"; g.fillRect(0, 0, F.W, F.H);
  drawPhoto(g, F.W / 2, F.H / 2, F.fw, F.fh);
  g.fillStyle = "rgb(0 0 0 / .55)"; // darken outside the card frame
  g.beginPath(); g.rect(0, 0, F.W, F.H); g.roundRect(F.x, F.y, F.fw, F.fh, F.fw * 0.04); g.fill("evenodd");
  g.strokeStyle = "#fff"; g.lineWidth = 2 * dpr; g.beginPath(); g.roundRect(F.x, F.y, F.fw, F.fh, F.fw * 0.04); g.stroke();
}
function cropCard(file, hint = null) {
  return new Promise(async (resolve, reject) => {
    try { C.bmp = file instanceof Blob ? await createImageBitmap(file, { imageOrientation: "from-image" }) : file; } catch (e) { return reject(e); }
    Object.assign(C, { rot: C.bmp.height > C.bmp.width * 1.15 ? 1 : 0, tilt: 0, zoom: 1, px: 0, py: 0, hint }); // portrait photo of a card: start turned
    $("#cropZoom").value = 1; $("#cropTilt").value = 0;
    try { autoCard(hint); } catch (e) { $("#cropAuto").textContent = "اجعل حواف البطاقة على حواف الإطار الأبيض تماماً."; }
    dlg.returnValue = ""; dlg.showModal(); requestAnimationFrame(drawCrop);
    dlg.addEventListener("close", async () => {
      const ok = dlg.returnValue === "ok"; dlg.returnValue = "";
      if (!ok) return resolve(null);
      const out = document.createElement("canvas"); out.width = OUT_W; out.height = OUT_H;
      const g = out.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, OUT_W, OUT_H);
      drawPhoto(g, OUT_W / 2, OUT_H / 2, OUT_W, OUT_H);
      resolve(await canvasBlob(out));
    }, { once: true });
  });
}
/* ---------- automatic card finding: the card's straight edges (tilt up to ±15°), its size and position.
   Works on a small copy: edge strength (Sobel) → main tilt → in tilted coordinates, the best rectangle with the
   card's proportions whose four sides run along strong edges. hint: preferred area (the camera frame), in src pixels. ---------- */
function detectCard(src, hint) {
  if (hint && ![hint.x, hint.y, hint.w, hint.h].every(Number.isFinite) || hint && (hint.w <= 0 || hint.h <= 0)) hint = null;
  const S = Math.min(1, 420 / Math.max(src.width, src.height));
  const w = Math.max(16, Math.round(src.width * S)), h = Math.max(16, Math.round(src.height * S));
  const cvs = document.createElement("canvas"); cvs.width = w; cvs.height = h;
  const g = cvs.getContext("2d", { willReadFrequently: true }); g.drawImage(src, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h), bl = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let t = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) t += gray[(y + j) * w + x + i]; bl[y * w + x] = t / 9; }
  const mag = new Float32Array(w * h), ang = new Float32Array(w * h);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const a = (dx, dy) => bl[(y + dy) * w + x + dx];
    const gx = a(1, -1) + 2 * a(1, 0) + a(1, 1) - a(-1, -1) - 2 * a(-1, 0) - a(-1, 1);
    const gy = a(-1, 1) + 2 * a(0, 1) + a(1, 1) - a(-1, -1) - 2 * a(0, -1) - a(1, -1);
    mag[y * w + x] = Math.hypot(gx, gy); ang[y * w + x] = Math.atan2(gy, gx);
  }
  // strong pixels: the top ~12% of edge strength
  const sorted = Float32Array.from(mag).sort(), thr = Math.max(20, sorted[Math.floor(sorted.length * 0.88)]);
  const idx = []; let strongSum = 0;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) { const i = y * w + x; if (mag[i] >= thr) { idx.push(i); strongSum += mag[i]; } }
  if (idx.length < 50) return null;
  const mean = strongSum / idx.length, cx = w / 2, cy = h / 2, R = Math.ceil(Math.hypot(w, h) / 2) + 2, N = 2 * R + 1, minSide = 0.18 * Math.min(w, h);
  const GH = new Float32Array(N * N), GV = new Float32Array(N * N), PH = new Float32Array(N * (N + 1)), PV = new Float32Array(N * (N + 1)), profH = new Float32Array(N), profV = new Float32Array(N);
  const SPREAD = [0.25, 0.5, 0.8, 1, 0.8, 0.5, 0.25];
  const hc = hint && { x: hint.x * S - cx, y: hint.y * S - cy, w: hint.w * S, h: hint.h * S };
  // the best card-shaped rectangle when the card is tilted by `tilt` degrees
  function rectAt(tilt) {
    const th = tilt * Math.PI / 180, co = Math.cos(th), si = Math.sin(th), tol = 9 * Math.PI / 180;
    GH.fill(0); GV.fill(0); profH.fill(0); profV.fill(0);
    for (const i of idx) {
      const x = i % w, y = (i - x) / w;
      const u = Math.round((x - cx) * co + (y - cy) * si) + R, v = Math.round(-(x - cx) * si + (y - cy) * co) + R;
      const d = Math.abs((((ang[i] - th) % Math.PI) + Math.PI * 1.5) % Math.PI - Math.PI / 2); // 0: gradient along u (an edge across u)
      const m = Math.min(mag[i], mean * 3);
      // spread ±3 px: an angled shot makes opposite sides slightly non-parallel; the exact borders are fitted later (cardCorners)
      if (d < tol) { for (let k = -3; k <= 3; k++) GV[v * N + u + k] += m * SPREAD[k + 3]; }
      else if (Math.PI / 2 - d < tol) { for (let k = -3; k <= 3; k++) GH[(v + k) * N + u] += m * SPREAD[k + 3]; }
    }
    for (let v = 0; v < N; v++) { const o = v * (N + 1); for (let u = 0; u < N; u++) { PH[o + u + 1] = PH[o + u] + GH[v * N + u]; profH[v] += GH[v * N + u]; } }
    for (let u = 0; u < N; u++) { const o = u * (N + 1); for (let v = 0; v < N; v++) { PV[o + v + 1] = PV[o + v] + GV[v * N + u]; profV[u] += GV[v * N + u]; } }
    const peaks = prof => { const out = []; for (let i = 3; i < N - 3; i++) { const q = prof[i]; if (q <= 0) continue; let top = true; for (let j = -3; j <= 3; j++) if (prof[i + j] > q) { top = false; break; } if (top) out.push(i); } return out.sort((a, b) => prof[b] - prof[a]).slice(0, 16); };
    const pH = peaks(profH), pV = peaks(profV);
    const rowFill = (v, u1, u2) => (PH[v * (N + 1) + u2 + 1] - PH[v * (N + 1) + u1]) / ((u2 - u1 + 1) * mean);
    const colFill = (u, v1, v2) => (PV[u * (N + 1) + v2 + 1] - PV[u * (N + 1) + v1]) / ((v2 - v1 + 1) * mean);
    // the hint (camera frame) in these coordinates, as an axis-aligned box around its centre
    const hs = hc && (() => { const mx = hc.x + hc.w / 2, my = hc.y + hc.h / 2, hu = mx * co + my * si + R, hv = -mx * si + my * co + R; return { u1: hu - hc.w / 2, u2: hu + hc.w / 2, v1: hv - hc.h / 2, v2: hv + hc.h / 2 }; })();
    const all = [];
    for (let a = 0; a < pH.length; a++) for (let b = a + 1; b < pH.length; b++) {
      const v1 = Math.min(pH[a], pH[b]), v2 = Math.max(pH[a], pH[b]), H = v2 - v1; if (H < minSide) continue;
      const top = [], bot = [];
      for (let c = 0; c < pV.length; c++) for (let d = c + 1; d < pV.length; d++) {
        const u1 = Math.min(pV[c], pV[d]), u2 = Math.max(pV[c], pV[d]), W = u2 - u1; if (W < minSide) continue;
        const r = W / H, land = Math.abs(r / CARD - 1), port = Math.abs(1 / r / CARD - 1), off = Math.min(land, port);
        if (off > 0.13) continue;
        const e = [rowFill(v1, u1, u2), rowFill(v2, u1, u2), colFill(u1, v1, v2), colFill(u2, v1, v2)];
        const lo = Math.min(...e); if (lo < 0.3) continue;
        let score = (lo + (e[0] + e[1] + e[2] + e[3]) / 4) / 2 * (1 - off) * (1 + 0.25 * (W * H) / (w * h));
        if (hs) { const ix = Math.max(0, Math.min(u2, hs.u2) - Math.max(u1, hs.u1)), iy = Math.max(0, Math.min(v2, hs.v2) - Math.max(v1, hs.v1)), inter = ix * iy; score *= 0.7 + 0.6 * inter / (W * H + (hs.u2 - hs.u1) * (hs.v2 - hs.v1) - inter); }
        all.push({ score, u1, u2, v1, v2, portrait: port < land, tilt, co, si });
      }
    }
    return all.sort((x, y) => y.score - x.score).slice(0, 40);
  }
  let cands = [];
  for (let t = -15; t <= 15; t += 1.5) cands.push(...rectAt(t));
  if (!cands.length) return null;
  let best = cands.reduce((x, y) => y.score > x.score ? y : x);
  for (const t of [best.tilt - 0.75, best.tilt - 0.4, best.tilt + 0.4, best.tilt + 0.75]) if (Math.abs(t) <= 15) cands.push(...rectAt(t));
  best = cands.reduce((x, y) => y.score > x.score ? y : x);
  if (best.score < 0.5) return null;
  // a card holds smaller rectangles (photo, text block), never the reverse: a valid rectangle around the best one is the card
  const corners = c => [[c.u1, c.v1], [c.u2, c.v1], [c.u2, c.v2], [c.u1, c.v2]].map(([u, v]) => [(u - R) * c.co - (v - R) * c.si, (u - R) * c.si + (v - R) * c.co]);
  const inside = (pt, c, m) => { const u = pt[0] * c.co + pt[1] * c.si + R, v = -pt[0] * c.si + pt[1] * c.co + R; return u > c.u1 - m && u < c.u2 + m && v > c.v1 - m && v < c.v2 + m; };
  const area = c => (c.u2 - c.u1) * (c.v2 - c.v1), bc = corners(best);
  const outer = cands.filter(c => c.score >= best.score * 0.45 && Math.abs(c.tilt - best.tilt) <= 6 && area(c) > area(best) * 1.4 && bc.every(pt => inside(pt, c, 4)));
  if (outer.length) best = outer.reduce((x, y) => area(y) > area(x) || (area(y) === area(x) && y.score > x.score) ? y : x);
  const uc = ((best.u1 + best.u2) / 2 - R) / S, vc = ((best.v1 + best.v2) / 2 - R) / S;
  return { tilt: best.tilt, cx: uc * best.co - vc * best.si, cy: uc * best.si + vc * best.co, W: (best.u2 - best.u1) / S, H: (best.v2 - best.v1) / S, portrait: best.portrait, score: best.score };
}
/* ---------- the card's four borders, each fitted on its own (the phone is rarely exactly parallel to the card),
   then the card is straightened with a perspective correction. d: the rectangle from detectCard. ---------- */
function cardCorners(src, d) {
  const S = Math.min(1, 900 / Math.max(src.width, src.height)), w = Math.round(src.width * S), h = Math.round(src.height * S);
  const cvs = document.createElement("canvas"); cvs.width = w; cvs.height = h;
  const g = cvs.getContext("2d", { willReadFrequently: true }); g.drawImage(src, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h), bl = new Float32Array(w * h), gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) gray[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let t = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) t += gray[(y + j) * w + x + i]; bl[y * w + x] = t / 9; }
  let sum = 0, n = 0;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const a = (dx, dy) => bl[(y + dy) * w + x + dx], i = y * w + x;
    gx[i] = a(1, -1) + 2 * a(1, 0) + a(1, 1) - a(-1, -1) - 2 * a(-1, 0) - a(-1, 1);
    gy[i] = a(-1, 1) + 2 * a(0, 1) + a(1, 1) - a(-1, -1) - 2 * a(0, -1) - a(1, -1);
    const m = Math.hypot(gx[i], gy[i]); if (m > 20) { sum += m; n++; }
  }
  const cap = 3 * (n ? sum / n : 50);
  // rectangle corners (scaled): TL, TR, BR, BL in the photo's own orientation
  const t = d.tilt * Math.PI / 180, e1 = [Math.cos(t), Math.sin(t)], e2 = [-Math.sin(t), Math.cos(t)], c = [(d.cx + src.width / 2) * S, (d.cy + src.height / 2) * S];
  const P = (a, b) => [c[0] + (a * d.W / 2 * e1[0] + b * d.H / 2 * e2[0]) * S, c[1] + (a * d.W / 2 * e1[1] + b * d.H / 2 * e2[1]) * S];
  const rect = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)], r = Math.round(0.11 * Math.min(d.W, d.H) * S);
  // edge strength along a line, counting only gradients across the line
  function lineScore(A, B) {
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L; let s = 0;
    for (let k = 0; k <= 60; k++) {
      const f = 0.1 + 0.8 * k / 60, x = Math.round(A[0] + dx * f), y = Math.round(A[1] + dy * f);
      if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) continue;
      const i = y * w + x, m = Math.hypot(gx[i], gy[i]); if (m < 1) continue;
      if (Math.abs((gx[i] * nx + gy[i] * ny) / m) > 0.85) s += Math.min(m, cap);
    }
    return s / 61;
  }
  const lines = [];
  for (let side = 0; side < 4; side++) {
    const A = rect[side], B = rect[(side + 1) % 4], dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L;
    let best = { s: -1, A, B };
    for (let oa = -r; oa <= r; oa += 2) for (let ob = -r; ob <= r; ob += 2) {
      const a = [A[0] + nx * oa, A[1] + ny * oa], b = [B[0] + nx * ob, B[1] + ny * ob], s = lineScore(a, b);
      if (s > best.s) best = { s, A: a, B: b, oa, ob };
    }
    // fine step around the coarse best
    for (let oa = best.oa - 1; oa <= best.oa + 1; oa++) for (let ob = best.ob - 1; ob <= best.ob + 1; ob++) {
      const a = [A[0] + nx * oa, A[1] + ny * oa], b = [B[0] + nx * ob, B[1] + ny * ob], s = lineScore(a, b);
      if (s > best.s) best = { s, A: a, B: b, oa, ob };
    }
    lines.push(best);
  }
  const meet = (l1, l2) => { // intersection of two lines
    const [x1, y1] = l1.A, [x2, y2] = l1.B, [x3, y3] = l2.A, [x4, y4] = l2.B, den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(den) < 1e-6) return null; const u = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den; return [x1 + u * (x2 - x1), y1 + u * (y2 - y1)];
  };
  const q = [meet(lines[3], lines[0]), meet(lines[0], lines[1]), meet(lines[1], lines[2]), meet(lines[2], lines[3])];
  if (q.some(p => !p)) return null;
  // sanity: every corner close to the rectangle's, corners at roughly right angles, edges really found
  const far = q.some((p, i) => Math.hypot(p[0] - rect[i][0], p[1] - rect[i][1]) > r * 1.6);
  const angOk = q.every((p, i) => { const a = q[(i + 3) % 4], b = q[(i + 1) % 4], v1 = [a[0] - p[0], a[1] - p[1]], v2 = [b[0] - p[0], b[1] - p[1]]; const cs = (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2)); return Math.abs(cs) < 0.26; });
  const weak = Math.min(...lines.map(l => l.s)) < 0.25 * cap / 3;
  if (far || !angOk || weak) return null;
  return q.map(p => [p[0] / S, p[1] / S]);
}
/* perspective warp: src quad (TL, TR, BR, BL in src pixels) → OUT_W × OUT_H card */
function warpCard(src, q) {
  const s = Math.min(1, 2600 / Math.max(src.width, src.height)), sw = Math.round(src.width * s), sh = Math.round(src.height * s);
  const sc = document.createElement("canvas"); sc.width = sw; sc.height = sh; const sg = sc.getContext("2d", { willReadFrequently: true }); sg.drawImage(src, 0, 0, sw, sh);
  const sp = sg.getImageData(0, 0, sw, sh).data, Q = q.map(([x, y]) => [x * s, y * s]);
  // homography from output (u, v) to source (x, y): solve the 8 unknowns
  const U = [[0, 0], [OUT_W, 0], [OUT_W, OUT_H], [0, OUT_H]], M = [], V = [];
  for (let i = 0; i < 4; i++) { const [u, v] = U[i], [x, y] = Q[i]; M.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); V.push(x); M.push([0, 0, 0, u, v, 1, -u * y, -v * y]); V.push(y); }
  for (let i = 0; i < 8; i++) { let p = i; for (let j = i + 1; j < 8; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j; [M[i], M[p]] = [M[p], M[i]]; [V[i], V[p]] = [V[p], V[i]];
    for (let j = 0; j < 8; j++) if (j !== i) { const f = M[j][i] / M[i][i]; for (let k = i; k < 8; k++) M[j][k] -= f * M[i][k]; V[j] -= f * V[i]; } }
  const H = V.map((v, i) => v / M[i][i]);
  const out = document.createElement("canvas"); out.width = OUT_W; out.height = OUT_H; const og = out.getContext("2d"), img = og.createImageData(OUT_W, OUT_H), op = img.data;
  for (let v = 0; v < OUT_H; v++) for (let u = 0; u < OUT_W; u++) {
    const z = H[6] * u + H[7] * v + 1, x = (H[0] * u + H[1] * v + H[2]) / z, y = (H[3] * u + H[4] * v + H[5]) / z, o = (v * OUT_W + u) * 4;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
    if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { op[o] = op[o + 1] = op[o + 2] = 255; op[o + 3] = 255; continue; }
    const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
    for (let ch = 0; ch < 3; ch++) op[o + ch] = (sp[i00 + ch] * (1 - fx) + sp[i10 + ch] * fx) * (1 - fy) + (sp[i01 + ch] * (1 - fx) + sp[i11 + ch] * fx) * fy;
    op[o + 3] = 255;
  }
  og.putImageData(img, 0, 0); return out;
}
/* an ID photo (file or camera picture) → the finished card: automatic when the borders are found, else the manual cropper */
async function cardFrom(file, hint = null) {
  const bmp = file instanceof Blob ? await createImageBitmap(file, { imageOrientation: "from-image" }) : file;
  let q = null;
  try {
    const okHint = hint && [hint.x, hint.y, hint.w, hint.h].every(Number.isFinite) && hint.w > 0 && hint.h > 0 ? hint : null;
    const d = detectCard(bmp, okHint);
    if (d) { q = cardCorners(bmp, d); if (q && d.portrait) q = [q[3], q[0], q[1], q[2]]; } // upright card: turn so the long side is across
  } catch (e) { q = null; }
  if (!q) return cropCard(bmp, hint);
  let cv = warpCard(bmp, q);
  const sd = $("#dlgShot"), show = () => { $("#shotImg").src = cv.toDataURL("image/jpeg", 0.85); };
  show();
  const flip = () => { const c2 = document.createElement("canvas"); c2.width = cv.width; c2.height = cv.height; const g2 = c2.getContext("2d"); g2.translate(c2.width, c2.height); g2.rotate(Math.PI); g2.drawImage(cv, 0, 0); cv = c2; show(); };
  $("#shotFlip").onclick = flip;
  sd.returnValue = ""; sd.showModal();
  const how = await new Promise(res => sd.addEventListener("close", () => res(sd.returnValue), { once: true }));
  if (how === "ok") return canvasBlob(cv);
  if (how === "manual") return cropCard(bmp, hint);
  return null;
}
/* put a found card (or the camera frame) exactly into the crop frame */
function applyCard(d) {
  C.det = d; C.rot = (d.portrait ? 1 : 0) + (C.flip ? 2 : 0); C.tilt = Math.max(-15, Math.min(15, -d.tilt));
  const L = d.portrait ? (d.H + d.W * CARD) / 2 : (d.W + d.H * CARD) / 2;
  const a = (C.rot * 90 + C.tilt) * Math.PI / 180, x = d.cx * Math.cos(a) - d.cy * Math.sin(a), y = d.cx * Math.sin(a) + d.cy * Math.cos(a);
  const wr = C.rot ? C.bmp.height : C.bmp.width, hr = C.rot ? C.bmp.width : C.bmp.height;
  C.zoom = Math.max(0.5, Math.min(5, (1 / L) / Math.max(1 / wr, 1 / (CARD * hr)))); C.px = -x / L; C.py = -y / L;
  $("#cropZoom").value = C.zoom; $("#cropTilt").value = C.tilt;
}
function autoCard(hint) {
  if (hint && !([hint.x, hint.y, hint.w, hint.h].every(Number.isFinite) && hint.w > 0 && hint.h > 0)) hint = null;
  const d = detectCard(C.bmp, hint);
  C.flip = false;
  if (d) { applyCard(d); $("#cropAuto").textContent = "✔ تم ضبط البطاقة تلقائياً — تأكد أن حوافها على الإطار، وعدّل إن لزم." + (d.portrait ? " إذا ظهرت مقلوبة اضغط «قلب ١٨٠°»." : ""); }
  else if (hint) { applyCard({ tilt: 0, cx: hint.x + hint.w / 2 - C.bmp.width / 2, cy: hint.y + hint.h / 2 - C.bmp.height / 2, W: hint.w, H: hint.h, portrait: false }); $("#cropAuto").textContent = "تم القص على إطار الكاميرا — اجعل حواف البطاقة على الإطار الأبيض تماماً."; }
  else { C.det = null; $("#cropAuto").textContent = "لم نتعرف على حواف البطاقة تلقائياً — اجعل حوافها على الإطار الأبيض تماماً."; }
  $("#cropRotate").textContent = C.det ? "قلب ١٨٠°" : "تدوير ٩٠°";
  return !!d;
}
$("#cropAutoBtn").addEventListener("click", () => { const ok = autoCard(C.hint); drawCrop(); live(ok ? "تم الضبط التلقائى" : "لم نتعرف على الحواف"); });

/* ---------- live camera with a card-shaped frame (phones). Falls back to the phone's own camera app
   when the browser does not allow live camera here. ---------- */
const camDlg = $("#dlgCam"), camVideo = $("#camVideo");
let camStream = null, camTimer = 0;
function stopCam() { clearInterval(camTimer); camTimer = 0; camStream?.getTracks().forEach(t => t.stop()); camStream = null; camVideo.srcObject = null; }
function camGuide() { // the frame's rectangle in video pixels (the video is shown with object-fit: cover)
  const vr = $("#camView").getBoundingClientRect(), fr = $("#camFrame").getBoundingClientRect(), VW = camVideo.videoWidth, VH = camVideo.videoHeight;
  const k = Math.max(vr.width / VW, vr.height / VH), ox = (vr.width - VW * k) / 2, oy = (vr.height - VH * k) / 2;
  return { x: (fr.left - vr.left - ox) / k, y: (fr.top - vr.top - oy) / k, w: fr.width / k, h: fr.height / k };
}
function camGrab(maxSide) {
  const VW = camVideo.videoWidth, VH = camVideo.videoHeight, s = Math.min(1, maxSide / Math.max(VW, VH)), c = document.createElement("canvas");
  c.width = Math.round(VW * s); c.height = Math.round(VH * s); c.getContext("2d").drawImage(camVideo, 0, 0, c.width, c.height); return { c, s };
}
async function cameraShot(shape = "card") { // shape: card (ID card), portrait (personal photo) or doc (certificate page)
  camStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  camVideo.srcObject = camStream; camDlg.returnValue = ""; camDlg.showModal();
  $("#camFrame").className = "cam-frame" + (shape === "card" ? "" : " " + shape);
  await camVideo.play().catch(() => {});
  // while aiming: the frame turns green when a card fills it
  camTimer = setInterval(() => {
    if (!camVideo.videoWidth) return;
    if (shape !== "card") { $("#camHint").textContent = "ضع الصورة داخل الإطار، بإضاءة جيدة وبدون ظل، ثم اضغط التقاط."; return; }
    const { c, s } = camGrab(360), gd = camGuide(), hint = { x: gd.x * s, y: gd.y * s, w: gd.w * s, h: gd.h * s };
    const d = detectCard(c, hint), ok = !!d && !d.portrait && Math.abs(d.W / hint.w - 1) < 0.25 && Math.hypot(d.cx + c.width / 2 - (hint.x + hint.w / 2), d.cy + c.height / 2 - (hint.y + hint.h / 2)) < hint.w * 0.15;
    $("#camFrame").classList.toggle("ok", ok); $("#camHint").classList.toggle("ok", ok);
    $("#camHint").textContent = ok ? "✔ البطاقة داخل الإطار — اضغط التقاط" : "ضع البطاقة داخل الإطار على سطح داكن، بإضاءة جيدة وبدون انعكاس.";
  }, 700);
  // the picture and the frame position are taken at the tap, while the camera view is still on screen
  let grabbed = null;
  const onShot = () => { if (camVideo.videoWidth) grabbed = { c: camGrab(4096).c, hint: camGuide() }; };
  $("#camShot").addEventListener("click", onShot);
  const shot = await new Promise(res => camDlg.addEventListener("close", () => res(camDlg.returnValue === "shot"), { once: true }));
  $("#camShot").removeEventListener("click", onShot);
  try {
    if (!shot || !grabbed) return null;
    return { bmp: await createImageBitmap(grabbed.c), hint: grabbed.hint };
  } finally { stopCam(); $("#camFrame").classList.remove("ok"); $("#camHint").classList.remove("ok"); }
}
const live = t => { $("#cropLive").textContent = t; setTimeout(() => { if ($("#cropLive").textContent === t) $("#cropLive").textContent = ""; }, 1200); };
function pan(dx, dy) { C.px = Math.max(-2, Math.min(2, C.px + dx)); C.py = Math.max(-2, Math.min(2, C.py + dy)); drawCrop(); }
function setZoom(z) { C.zoom = Math.max(0.5, Math.min(5, z)); $("#cropZoom").value = C.zoom; drawCrop(); }
let drag = null;
box.addEventListener("pointerdown", e => { if (e.button !== 0) return; drag = { x: e.clientX, y: e.clientY, px: C.px, py: C.py }; box.setPointerCapture(e.pointerId); });
box.addEventListener("pointermove", e => {
  if (!drag || !box.hasPointerCapture(e.pointerId)) return;
  box.classList.add("dragging");
  const fwCss = box.clientWidth * 0.86; C.px = drag.px + (e.clientX - drag.x) / fwCss; C.py = drag.py + (e.clientY - drag.y) / fwCss; drawCrop();
});
box.addEventListener("lostpointercapture", () => { box.classList.remove("dragging"); drag = null; });
box.addEventListener("wheel", e => { e.preventDefault(); setZoom(C.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)); }, { passive: false });
box.addEventListener("keydown", e => {
  const st = e.shiftKey ? 0.002 : 0.02, map = { ArrowUp: [0, -st, "لأعلى"], ArrowDown: [0, st, "لأسفل"], ArrowLeft: [-st, 0, "لليسار"], ArrowRight: [st, 0, "لليمين"] };
  if (map[e.key]) { e.preventDefault(); pan(map[e.key][0], map[e.key][1]); live("تحريك " + map[e.key][2]); }
  else if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom(C.zoom * 1.05); live("تكبير"); }
  else if (e.key === "-" || e.key === "_") { e.preventDefault(); setZoom(C.zoom / 1.05); live("تصغير"); }
});
for (const b of document.querySelectorAll("[data-pan]")) b.addEventListener("click", () => { const [x, y] = b.dataset.pan.split(",").map(Number); pan(x * 0.01, y * 0.01); });
$("#cropZoom").addEventListener("input", e => { C.zoom = +e.target.value; drawCrop(); });
$("#cropTilt").addEventListener("input", e => { C.tilt = +e.target.value; drawCrop(); });
$("#cropRotate").addEventListener("click", () => {
  if (C.det) { C.flip = !C.flip; applyCard(C.det); } // fitted automatically: turn the card over, keeping the fit
  else { C.rot = (C.rot + 1) % 4; C.px = C.py = 0; }
  drawCrop(); live("تم التدوير");
});
// moving, zooming or tilting by hand ends the automatic fit, so the rotate button turns by 90° again
for (const id of ["cropZoom", "cropTilt"]) $("#" + id).addEventListener("input", () => { if (C.det) { C.det = null; $("#cropRotate").textContent = "تدوير ٩٠°"; } });
addEventListener("resize", () => { if (dlg.open) drawCrop(); });


/* the part of a camera picture inside the frame, as a JPEG (personal photo, certificate) */
function cropToBlob(bmp, hint, maxSide = 1600) {
  const ok = hint && [hint.x, hint.y, hint.w, hint.h].every(Number.isFinite) && hint.w > 0 && hint.h > 0;
  const x = ok ? Math.max(0, Math.round(hint.x)) : 0, y = ok ? Math.max(0, Math.round(hint.y)) : 0;
  const w = ok ? Math.min(bmp.width - x, Math.round(hint.w)) : bmp.width, h = ok ? Math.min(bmp.height - y, Math.round(hint.h)) : bmp.height;
  const s = Math.min(1, maxSide / Math.max(w, h)), c = document.createElement("canvas");
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(bmp, x, y, w, h, 0, 0, c.width, c.height);
  return canvasBlob(c);
}
window.CardKit = { photoFromFile, cardFrom, cameraShot, canvasBlob, cropToBlob };
})();
