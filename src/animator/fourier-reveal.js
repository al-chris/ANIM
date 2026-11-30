/**
 * Fourier epicycle reveals, ported from the FOURIER project (src/fourier-sketch.js).
 *
 * The artwork is redrawn as ONE continuous line traced by a chain of rotating circles
 * (a truncated complex Fourier series), and the picture is kept a mystery until the reveal:
 *   1. The current SVG (including hand-drawn additions) is rasterized to a binary edge map.
 *   2. Outlines of the dark regions are chained into polylines, then linked into one closed
 *      tour by greedy nearest-neighbour ordering; the links are flagged as "pen-up" travel.
 *   3. The tour is resampled (travel sparser), FFT'd, and the strongest terms drive the epicycles.
 *   4. 2D: the pen uncovers the real SVG line art (its path is a mask over the artwork) while the
 *      drawing happens upside down or spinning, then everything rotates upright on the reveal.
 *      3D: every point is pushed along its camera ray to a varying depth, so the ink thread is a
 *      tangle that only lines up into the artwork from one viewpoint; the camera orbits and
 *      lands on that viewpoint exactly as the line closes, and the SVG fades in over the thread.
 *   5. Mystery effects: a follow-cam zoomed in on the pen, a fading trail and a paper vignette.
 * Like the other reveals it draws on white paper in the studio's ink and red, and ends on the
 * untouched artwork filling the canvas.
 *
 * The reveal object matches the ink reveals ({ width, height, render(ctx, time, duration), reset }),
 * so it plays in the preview and records through recordInkWebM. render() is a pure function of time.
 */

const TAU = Math.PI * 2;
const RASTER_MAX_SIDE = 800;
const PAPER = '#ffffff';

const STYLES = {
  'fourier-2d': { dimension: '2d', orientation: 'upside' },
  'fourier-2d-spin': { dimension: '2d', orientation: 'spin' },
  'fourier-3d-orbit': { dimension: '3d', cameraPath: 'orbit' },
  'fourier-3d-wander': { dimension: '3d', cameraPath: 'wander' }
};

export function isFourierStyle(style) {
  return Object.prototype.hasOwnProperty.call(STYLES, style);
}

/** Natural length: FOURIER's original 14 s drawing + 2.8 s reveal, rounded. */
export const FOURIER_NATURAL_DURATION = 18;

/* ───────────────────────── SVG → edge map ───────────────────────── */

function svgDimensions(svgString) {
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  const svg = doc.documentElement;
  if (doc.querySelector('parsererror') || svg.localName !== 'svg') {
    throw new Error('Could not read the SVG for the Fourier animation.');
  }
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const width = Number(svg.getAttribute('width')) || (vb.length === 4 ? vb[2] : 1000);
  const height = Number(svg.getAttribute('height')) || (vb.length === 4 ? vb[3] : 1000);
  return { width, height };
}

/** Rasterizes the SVG onto white and thresholds it: 0 = line, 255 = paper (the FOURIER binaryMap format). */
async function rasterizeToEdgeMap(svgString, width, height) {
  const scale = Math.min(1, RASTER_MAX_SIDE / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale));
  const h = Math.max(2, Math.round(height * scale));
  const url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
  // The URL stays alive with the image (it is redrawn later as the artwork); the cache revokes it.
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not rasterize the artwork for the Fourier animation.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const map = new Uint8Array(w * h);
    for (let i = 0; i < map.length; i++) {
      const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      map[i] = lum < 128 ? 0 : 255;
    }
    return { map, w, h, img, url };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/* ───────────────────────── Engine ───────────────────────── */

class FourierEngine {
  constructor() {
    this.numCircles = 600;
    this.orientation = 'upside'; // 'upside', 'sideways', 'mirror', 'spin', 'none'
    this.showCircles = true;
    this.showTravel = true;

    this.dimension = '3d';
    this.cameraPath = 'orbit';
    this.cameraSeed = 1234567;
    this.depthSeed = 7654321;
    this.depthSpread = 0.55;

    this.followCam = true;
    this.followZoom = 5;
    this.followLag = 0.015;
    this.fadeTrail = true;
    this.vignette = true;

    this.width = 800;
    this.height = 800;
    this.N = 0;
    this.coeffs = [];
    this.coeffs3d = [];
    this.recon = null;
    this.recon3d = null;
    this.penDown = null;

    // Per-frame viewport (device pixels) and line-width unit
    this.cssW = 1;
    this.cssH = 1;
    this.u = 1;
  }

  // --- Building ---

  buildFromEdgeMap(binaryMap, width, height) {
    return this.buildFromStrokes(FourierEngine.strokesFromEdgeMap(binaryMap, width, height), width, height);
  }

  buildFromStrokes(strokes, width, height) {
    this.width = width;
    this.height = height;
    if (strokes.length === 0) {
      this.N = 0;
      this.coeffs = [];
      this.coeffs3d = [];
      this.recon = null;
      this.recon3d = null;
      return 0;
    }
    const tour = this.buildTour(strokes);
    this.resampleTour(tour);
    this.computeSpectrum();
    this.compute3dSpectrum();
    this.setNumCircles(this.numCircles);
    return strokes.length;
  }

  /**
   * Turns the outlines of dark regions in an edge map into chained polylines.
   * Keeps one boundary pixel per `spacing` x `spacing` cell, then walks to the nearest
   * unvisited point within a few cells; a longer gap starts a new stroke.
   */
  static strokesFromEdgeMap(binaryMap, width, height, spacing = 2) {
    const gw = Math.ceil(width / spacing);
    const gh = Math.ceil(height / spacing);
    const cellPoint = new Int32Array(gw * gh).fill(-1);
    const xs = [];
    const ys = [];

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (binaryMap[idx] !== 0) continue;
        const boundary = x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
          binaryMap[idx - 1] !== 0 || binaryMap[idx + 1] !== 0 ||
          binaryMap[idx - width] !== 0 || binaryMap[idx + width] !== 0;
        if (!boundary) continue;
        const cell = Math.floor(y / spacing) * gw + Math.floor(x / spacing);
        if (cellPoint[cell] !== -1) continue;
        cellPoint[cell] = xs.length;
        xs.push(x);
        ys.push(y);
      }
    }

    const n = xs.length;
    const used = new Uint8Array(n);
    const strokes = [];
    const R = 3;
    let scan = 0;

    while (true) {
      while (scan < n && used[scan]) scan++;
      if (scan >= n) break;

      let cur = scan;
      used[cur] = 1;
      const pts = [xs[cur], ys[cur]];

      while (true) {
        const cx = Math.floor(xs[cur] / spacing);
        const cy = Math.floor(ys[cur] / spacing);
        let best = -1;
        let bestD = Infinity;
        for (let dy = -R; dy <= R; dy++) {
          const gy = cy + dy;
          if (gy < 0 || gy >= gh) continue;
          for (let dx = -R; dx <= R; dx++) {
            const gx = cx + dx;
            if (gx < 0 || gx >= gw) continue;
            const pi = cellPoint[gy * gw + gx];
            if (pi < 0 || used[pi]) continue;
            const d = (xs[pi] - xs[cur]) ** 2 + (ys[pi] - ys[cur]) ** 2;
            if (d < bestD) { bestD = d; best = pi; }
          }
        }
        if (best < 0) break;
        used[best] = 1;
        pts.push(xs[best], ys[best]);
        cur = best;
      }

      if (pts.length >= 8) strokes.push(FourierEngine.smoothPolyline(pts));
    }
    return strokes;
  }

  static smoothPolyline(pts) {
    const count = pts.length / 2;
    const out = new Array(pts.length);
    for (let i = 0; i < count; i++) {
      const a = Math.max(0, i - 1);
      const b = Math.min(count - 1, i + 1);
      out[i * 2] = (pts[a * 2] + pts[i * 2] * 2 + pts[b * 2]) / 4;
      out[i * 2 + 1] = (pts[a * 2 + 1] + pts[i * 2 + 1] * 2 + pts[b * 2 + 1]) / 4;
    }
    return out;
  }

  /** Links strokes into one closed polyline with greedy nearest-neighbour ordering. */
  buildTour(strokes) {
    const n = strokes.length;
    const used = new Uint8Array(n);
    const endOf = (s, atStart) => atStart ? [s[0], s[1]] : [s[s.length - 2], s[s.length - 1]];

    // Start at the top so the sketch builds downward
    const topY = (s) => Math.min(s[1], s[s.length - 1]);
    let current = 0;
    for (let i = 1; i < n; i++) if (topY(strokes[i]) < topY(strokes[current])) current = i;
    const startReversed = strokes[current][strokes[current].length - 1] < strokes[current][1];

    const pts = [];
    const down = [];
    const append = (s, reversed, isFirst) => {
      const count = s.length / 2;
      for (let j = 0; j < count; j++) {
        const k = reversed ? count - 1 - j : j;
        pts.push(s[k * 2], s[k * 2 + 1]);
        down.push(j === 0 && !isFirst ? 0 : 1);
      }
    };

    used[current] = 1;
    append(strokes[current], startReversed, true);

    for (let step = 1; step < n; step++) {
      const lx = pts[pts.length - 2];
      const ly = pts[pts.length - 1];
      let best = -1, bestRev = false, bestD = Infinity;
      for (let i = 0; i < n; i++) {
        if (used[i]) continue;
        const [ax, ay] = endOf(strokes[i], true);
        const [bx, by] = endOf(strokes[i], false);
        const da = (ax - lx) ** 2 + (ay - ly) ** 2;
        const db = (bx - lx) ** 2 + (by - ly) ** 2;
        if (da < bestD) { bestD = da; best = i; bestRev = false; }
        if (db < bestD) { bestD = db; best = i; bestRev = true; }
      }
      used[best] = 1;
      append(strokes[best], bestRev, false);
    }

    pts.push(pts[0], pts[1]);
    down.push(0);
    return { pts, down };
  }

  /** Resamples the tour to N (power of two) points; pen-up travel counts for less length. */
  resampleTour({ pts, down }) {
    const TRAVEL_WEIGHT = 0.35;
    const count = pts.length / 2;
    const cum = new Float64Array(count);
    for (let i = 1; i < count; i++) {
      const d = Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
      cum[i] = cum[i - 1] + d * (down[i] ? 1 : TRAVEL_WEIGHT);
    }
    const total = cum[count - 1] || 1;

    let N = 2048;
    while (N < total / 2 && N < 16384) N *= 2;
    this.N = N;

    this.samples = new Float64Array(N * 2);
    this.penDown = new Uint8Array(N);
    let seg = 1;
    for (let n = 0; n < N; n++) {
      const target = (n / N) * total;
      while (seg < count - 1 && cum[seg] < target) seg++;
      const span = cum[seg] - cum[seg - 1];
      const f = span > 0 ? (target - cum[seg - 1]) / span : 0;
      this.samples[n * 2] = pts[seg * 2 - 2] + (pts[seg * 2] - pts[seg * 2 - 2]) * f;
      this.samples[n * 2 + 1] = pts[seg * 2 - 1] + (pts[seg * 2 + 1] - pts[seg * 2 - 1]) * f;
      this.penDown[n] = down[seg];
    }
  }

  computeSpectrum() {
    const N = this.N;
    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      re[n] = this.samples[n * 2];
      im[n] = this.samples[n * 2 + 1];
    }
    FourierEngine.fft(re, im, false);
    for (let k = 0; k < N; k++) { re[k] /= N; im[k] /= N; }

    const all = [];
    for (let k = 0; k < N; k++) {
      const freq = k <= N / 2 ? k : k - N;
      all.push({ freq, bin: k, re: re[k], im: im[k], amp: Math.hypot(re[k], im[k]) });
    }
    const dc = all[0];
    const rest = all.slice(1).sort((a, b) => b.amp - a.amp);
    this.sortedCoeffs = [dc, ...rest];
  }

  /**
   * 3D: every sample is pushed along its camera ray to a varying depth (an anamorphic sculpture).
   * Each axis gets its own real FFT; frequency k becomes a tilted ellipse:
   *   P_k(t) = U_k cos(2πkt) + V_k sin(2πkt)
   */
  compute3dSpectrum() {
    const N = this.N;
    const cx = this.width / 2, cy = this.height / 2;
    const f = this.focal = Math.max(this.width, this.height) * 1.1;

    let seed = this.depthSeed;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const waves = [[2, 0.45], [3, 0.3], [5, 0.17], [8, 0.08]].map(([k, a]) => ({ k, a, ph: rand() * TAU }));

    const axes = [new Float64Array(N), new Float64Array(N), new Float64Array(N)];
    for (let n = 0; n < N; n++) {
      const s = n / N;
      let noise = 0;
      for (const w of waves) noise += w.a * Math.sin(TAU * w.k * s + w.ph);
      const d = f * (1 + this.depthSpread * noise);
      axes[0][n] = (this.samples[n * 2] - cx) * d / f;
      axes[1][n] = (this.samples[n * 2 + 1] - cy) * d / f;
      axes[2][n] = d;
    }

    const spectra = axes.map(a => {
      const re = Float64Array.from(a);
      const im = new Float64Array(N);
      FourierEngine.fft(re, im, false);
      for (let k = 0; k < N; k++) { re[k] /= N; im[k] /= N; }
      return { re, im };
    });

    const terms = [];
    for (let k = 1; k < N / 2; k++) {
      const U = spectra.map(sp => 2 * sp.re[k]);
      const V = spectra.map(sp => -2 * sp.im[k]);
      const amp = Math.hypot(U[0], U[1], U[2], V[0], V[1], V[2]);
      terms.push({ k, U, V, amp });
    }
    terms.sort((a, b) => b.amp - a.amp);
    this.spectra3d = spectra;
    this.sorted3d = terms;
    this.dc3d = spectra.map(sp => sp.re[0]);
  }

  /** Keeps the K strongest epicycles and recomputes the truncated reconstruction. */
  setNumCircles(k) {
    this.numCircles = k;
    if (!this.N) return;
    const N = this.N;
    const keep = Math.min(k + 1, N);
    this.coeffs = this.sortedCoeffs.slice(0, keep);

    const re = new Float64Array(N);
    const im = new Float64Array(N);
    for (const c of this.coeffs) { re[c.bin] = c.re; im[c.bin] = c.im; }
    FourierEngine.fft(re, im, true);

    this.recon = new Float32Array(N * 2);
    for (let n = 0; n < N; n++) {
      this.recon[n * 2] = re[n];
      this.recon[n * 2 + 1] = im[n];
    }

    if (this.sorted3d) {
      this.coeffs3d = this.sorted3d.slice(0, Math.min(k, this.sorted3d.length));
      this.recon3d = new Float32Array(N * 3);
      for (let axis = 0; axis < 3; axis++) {
        const sp = this.spectra3d[axis];
        const r = new Float64Array(N);
        const i = new Float64Array(N);
        r[0] = sp.re[0];
        for (const c of this.coeffs3d) {
          r[c.k] = sp.re[c.k]; i[c.k] = sp.im[c.k];
          r[N - c.k] = sp.re[N - c.k]; i[N - c.k] = sp.im[N - c.k];
        }
        FourierEngine.fft(r, i, true);
        for (let n = 0; n < N; n++) this.recon3d[n * 3 + axis] = r[n];
      }
    }
  }

  /** In-place iterative radix-2 FFT. inverse=true computes the unscaled inverse. */
  static fft(re, im, inverse) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (inverse ? TAU : -TAU) / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let j = 0; j < len / 2; j++) {
          const a = i + j, b = a + len / 2;
          const xr = re[b] * cr - im[b] * ci;
          const xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi;
          re[a] += xr; im[a] += xi;
          const nr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr;
          cr = nr;
        }
      }
    }
  }

  // --- Playback helpers ---

  ease(x) {
    return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }

  easeOutBack(x) {
    const c1 = 1.25, c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  }

  drawingPose(p) {
    const wobble = 0.05 * Math.sin(p * TAU * 1.3);
    switch (this.orientation) {
      case 'upside': return { angle: Math.PI + wobble, flip: 1 };
      case 'sideways': return { angle: Math.PI / 2 + wobble, flip: 1 };
      case 'mirror': return { angle: wobble, flip: -1 };
      case 'spin': return { angle: p * TAU * 1.25, flip: 1 };
      default: return { angle: 0, flip: 1 };
    }
  }

  /** Upright, the artwork fills the canvas exactly (it shares the artwork's aspect), like the other reveals. */
  fitScale(rotated) {
    const upright = Math.min(this.cssW / this.width, this.cssH / this.height);
    if (!rotated) return upright;
    return Math.min(upright, this.cssW / this.height, this.cssH / this.width) * 0.86;
  }

  /** The SVG artwork rasterized at up to 2x the canvas size (sharper while the follow-cam zooms in). */
  artCanvas() {
    const full = this.fitScale(false);
    const k = Math.min(2, 4096 / (Math.max(this.width, this.height) * full));
    const aw = Math.max(2, Math.round(this.width * full * k));
    const ah = Math.max(2, Math.round(this.height * full * k));
    if (!this.art || this.art.width !== aw || this.art.height !== ah) {
      const canvas = document.createElement('canvas');
      canvas.width = aw;
      canvas.height = ah;
      canvas.getContext('2d').drawImage(this.artImage, 0, 0, aw, ah);
      this.art = canvas;
    }
    return this.art;
  }

  /** Offscreen layer the pen's reveal mask is built in, sized to the output canvas. */
  maskContext() {
    if (!this.mask || this.mask.canvas.width !== this.cssW || this.mask.canvas.height !== this.cssH) {
      const canvas = document.createElement('canvas');
      canvas.width = this.cssW;
      canvas.height = this.cssH;
      this.mask = canvas.getContext('2d');
    }
    return this.mask;
  }

  /** Follow-cam zoom: in on the pen over the first ~12% of the drawing, back out on the reveal. */
  mysteryZoom(drawP, revealP, phase) {
    if (!this.followCam) return { zoom: 1, weight: 0 };
    let weight;
    if (phase === 'drawing') {
      const x = Math.min(1, drawP / 0.12);
      weight = x * x * (3 - 2 * x);
    } else {
      const x = Math.min(1, revealP / 0.4);
      weight = Math.pow(1 - x, 3);
    }
    return { zoom: Math.pow(this.followZoom, weight), weight };
  }

  /** Weighted average of recent pen positions (deterministic, so scrubbing gives the same frame). */
  followPoint(p, dims) {
    const arr = dims === 3 ? this.recon3d : this.recon;
    const N = this.N;
    const out = new Array(dims).fill(0);
    const SAMPLES = 24;
    let wsum = 0;
    for (let i = 0; i < SAMPLES; i++) {
      const n = Math.max(0, Math.min(N - 1, Math.floor((p - this.followLag * i / (SAMPLES - 1)) * N)));
      const w = 1 - i / SAMPLES;
      for (let d = 0; d < dims; d++) out[d] += arr[n * dims + d] * w;
      wsum += w;
    }
    return out.map(v => v / wsum);
  }

  /** Fading trail: old line fades to a ghost until the reveal brightens it all back. */
  trailBuckets(drawP, revealP, phase) {
    const EDGES = [0.008, 0.02, 0.045, 0.09, 0.18];
    const N = this.N;
    const bucketOf = (n) => {
      const age = drawP - n / N;
      let b = 0;
      while (b < EDGES.length && age > EDGES[b]) b++;
      return b;
    };
    if (!this.fadeTrail || phase === 'done') {
      return { bucketOf: () => 0, alphas: [1, 1, 1, 1, 1, 1], count: 1 };
    }
    const floor = phase === 'drawing' ? 0.07 : 0.07 + 0.93 * this.ease(Math.min(1, revealP / 0.55));
    const mids = [0.004, 0.014, 0.032, 0.067, 0.135, 0.3];
    const alphas = mids.map(age => floor + (1 - floor) * Math.exp(-age / 0.05));
    return { bucketOf, alphas, count: alphas.length };
  }

  drawVignette(ctx, strength) {
    if (!this.vignette || strength < 0.01) return;
    const cx = this.cssW / 2, cy = this.cssH / 2;
    const minDim = Math.min(this.cssW, this.cssH);
    const grad = ctx.createRadialGradient(cx, cy, minDim * 0.16, cx, cy, Math.hypot(cx, cy));
    grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
    grad.addColorStop(0.55, `rgba(255, 255, 255, ${0.5 * strength})`);
    grad.addColorStop(1, `rgba(255, 255, 255, ${0.92 * strength})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.cssW, this.cssH);
  }

  // --- Frame rendering ---

  /**
   * Draws the frame at `time` of a reveal lasting `duration` seconds onto `ctx`: the line is
   * drawn over the first 80% and the reveal plays in the last 20%. Later times hold the finished frame.
   */
  render(ctx, time, duration) {
    const canvas = ctx.canvas;
    this.cssW = canvas.width;
    this.cssH = canvas.height;
    // Line widths were tuned in CSS pixels on a ~650px stage; scale them with the canvas.
    this.u = Math.max(1, Math.min(this.cssW, this.cssH) / 650);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.setLineDash([]);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, this.cssW, this.cssH);

    const total = Math.max(duration, 1e-6);
    const D = total * 0.8, R = total - D;
    const t = Math.max(0, time);
    const drawP = Math.min(1, t / D);
    const revealP = Math.min(1, Math.max(0, (t - D) / R));
    const phase = t < D ? 'drawing' : (t < total ? 'reveal' : 'done');

    // Resting state (or nothing to trace): the untouched artwork, filling the canvas
    if (phase === 'done' || !this.N || !this.recon) {
      ctx.drawImage(this.artCanvas(), 0, 0, this.cssW, this.cssH);
      return;
    }

    if (this.dimension === '3d' && this.recon3d) {
      this.render3d(ctx, drawP, revealP, phase);
      return;
    }

    const start = this.drawingPose(drawP);
    let angle = start.angle;
    let flip = start.flip;
    const rotatedStart = this.orientation === 'sideways' || this.orientation === 'spin';
    let scale = this.fitScale(rotatedStart);

    if (phase !== 'drawing') {
      const end = this.drawingPose(1);
      const target = this.orientation === 'spin' ? Math.ceil(end.angle / TAU) * TAU : 0;
      const e = this.easeOutBack(this.ease(revealP) * 0.5 + revealP * 0.5);
      angle = end.angle + (target - end.angle) * e;
      if (end.flip < 0) flip = Math.cos(Math.PI * (1 - this.ease(revealP)));
      const s0 = this.fitScale(rotatedStart), s1 = this.fitScale(false);
      scale = s0 + (s1 - s0) * this.ease(revealP);
    }
    if (Math.abs(flip) < 0.002) flip = flip < 0 ? -0.002 : 0.002;

    const { zoom, weight } = this.mysteryZoom(drawP, revealP, phase);
    const icx = this.width / 2, icy = this.height / 2;
    const follow = this.followPoint(drawP, 2);
    const fx = icx + (follow[0] - icx) * weight;
    const fy = icy + (follow[1] - icy) * weight;
    const dx = (fx - icx) * scale * flip, dy = (fy - icy) * scale;
    const cosA = Math.cos(angle), sinA = Math.sin(angle);

    // Same pose for the main canvas and the reveal mask, in artwork (edge-map) units
    const cx = this.cssW / 2, cy = this.cssH / 2;
    const applyPose = (c) => {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.translate(cx, cy);
      c.scale(zoom, zoom);
      c.translate(-(dx * cosA - dy * sinA), -(dx * sinA + dy * cosA));
      c.rotate(angle);
      c.scale(scale * flip, scale);
      c.translate(-icx, -icy);
    };
    const px = this.u / (scale * zoom); // one stage pixel in image units

    const N = this.N;
    const upto = Math.min(N - 1, Math.floor(drawP * N));
    const machineAlpha = phase === 'drawing' ? 1 : Math.max(0, 1 - revealP * 2.2);
    const artFade = phase === 'drawing' ? 0 : this.ease(revealP);

    const tip = this.evaluate(drawP);
    this.revealTrace(ctx, applyPose, upto, tip, px, machineAlpha, artFade, this.trailBuckets(drawP, revealP, phase));

    if (machineAlpha > 0.01) {
      applyPose(ctx);
      this.drawEpicycles(ctx, drawP, px, machineAlpha);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.drawVignette(ctx, weight);
  }

  /** Camera orbit; every offset is scaled by an envelope that reaches zero as the line closes. */
  cameraPose(p) {
    const env = Math.pow(1 - p, 1.5);
    let yaw, pitch, roll;
    if (this.cameraPath === 'wander') {
      let seed = this.cameraSeed;
      const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      const wave = (amp) => {
        let v = 0;
        for (const k of [0.6, 1.3, 2.1]) v += Math.sin(TAU * k * p + rand() * TAU) * (0.5 + rand()) / k;
        return v * amp;
      };
      yaw = wave(1.9) * env;
      pitch = wave(0.75) * env;
      roll = wave(0.5) * env;
    } else {
      yaw = env * TAU * 1.3;
      pitch = env * (0.65 * Math.sin(p * Math.PI * 1.6 + 0.4));
      roll = env * 0.35 * Math.sin(p * TAU);
    }
    const dolly = 1 + env * 1.2;
    return { yaw, pitch, roll, dolly };
  }

  cameraBasis({ yaw, pitch, roll, dolly }) {
    const cyw = Math.cos(yaw), syw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const rot = ([x, y, z]) => {
      const y1 = y * cp - z * sp;
      const z1 = y * sp + z * cp;
      return [x * cyw + z1 * syw, y1, -x * syw + z1 * cyw];
    };
    const f = this.focal;
    const pivot = [0, 0, f];
    const back = rot([0, 0, -f * dolly]);
    return {
      pos: [pivot[0] + back[0], pivot[1] + back[1], pivot[2] + back[2]],
      right: rot([1, 0, 0]),
      down: rot([0, 1, 0]),
      fwd: rot([0, 0, 1]),
      cr: Math.cos(roll),
      sr: Math.sin(roll)
    };
  }

  render3d(ctx, drawP, revealP, phase) {
    const N = this.N;
    const f = this.focal;
    const u = this.u;
    const cam = this.cameraBasis(this.cameraPose(drawP));
    const scale = this.fitScale(false);
    const ox = this.cssW / 2, oy = this.cssH / 2;
    const near = f * 0.08;
    const { pos, right, down, fwd, cr, sr } = cam;

    const out = [0, 0, 0];
    let zoomK = 1, fX = ox, fY = oy;
    const project = (x, y, z) => {
      const dx = x - pos[0], dy = y - pos[1], dz = z - pos[2];
      const Z = dx * fwd[0] + dy * fwd[1] + dz * fwd[2];
      if (Z < near) return false;
      const X = (dx * right[0] + dy * right[1] + dz * right[2]) * f / Z;
      const Y = (dx * down[0] + dy * down[1] + dz * down[2]) * f / Z;
      out[0] = ox + zoomK * (ox + scale * (X * cr - Y * sr) - fX);
      out[1] = oy + zoomK * (oy + scale * (X * sr + Y * cr) - fY);
      out[2] = Z;
      return true;
    };

    const { zoom, weight } = this.mysteryZoom(drawP, revealP, phase);
    const follow = this.followPoint(drawP, 3);
    if (weight > 0 && project(follow[0] * weight, follow[1] * weight, f + (follow[2] - f) * weight)) {
      fX = out[0];
      fY = out[1];
      zoomK = zoom;
    }
    const trail = this.trailBuckets(drawP, revealP, phase);
    const lineScale = (1 + (zoomK - 1) * 0.35) * u;

    const upto = Math.min(N - 1, Math.floor(drawP * N));
    const machineAlpha = phase === 'drawing' ? 1 : Math.max(0, 1 - revealP * 2.2);
    const r = this.recon3d;
    const pen = this.penDown;

    const sx = new Float32Array(upto + 2);
    const sy = new Float32Array(upto + 2);
    const sz = new Float32Array(upto + 2);
    let zMin = Infinity, zMax = -Infinity;
    for (let n = 0; n <= upto; n++) {
      if (project(r[n * 3], r[n * 3 + 1], r[n * 3 + 2])) {
        sx[n] = out[0]; sy[n] = out[1]; sz[n] = out[2];
        if (out[2] < zMin) zMin = out[2];
        if (out[2] > zMax) zMax = out[2];
      } else {
        sz[n] = -1;
      }
    }
    const tip = this.evaluate3d(drawP);
    if (project(tip[0], tip[1], tip[2])) {
      sx[upto + 1] = out[0]; sy[upto + 1] = out[1]; sz[upto + 1] = out[2];
      if (out[2] < zMin) zMin = out[2];
      if (out[2] > zMax) zMax = out[2];
    } else {
      sz[upto + 1] = -1;
    }

    // Buckets by depth (near thread bright, far thread dim) x trail age (old line fades)
    const BUCKETS = 5;
    const ink = Array.from({ length: BUCKETS * trail.count }, () => new Path2D());
    const travel = new Path2D();
    const zRange = Math.max(1, zMax - zMin);
    const segment = (a, b, isInk) => {
      if (sz[a] < 0 || sz[b] < 0) return;
      if (isInk) {
        const depth = ((sz[a] + sz[b]) / 2 - zMin) / zRange;
        let bucket = Math.floor(depth * BUCKETS);
        bucket = Number.isFinite(bucket) ? Math.max(0, Math.min(BUCKETS - 1, bucket)) : 0;
        const path = ink[bucket * trail.count + Math.min(trail.count - 1, trail.bucketOf(b))];
        path.moveTo(sx[a], sy[a]);
        path.lineTo(sx[b], sy[b]);
      } else {
        travel.moveTo(sx[a], sy[a]);
        travel.lineTo(sx[b], sy[b]);
      }
    };
    for (let n = 1; n <= upto; n++) segment(n - 1, n, pen[n]);
    segment(upto, upto + 1, upto + 1 < N ? pen[upto + 1] : 1);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Faint frame of the picture plane: lines up with the canvas edges at the final view
    const frame = new Path2D();
    const cx = this.width / 2, cy = this.height / 2;
    const corners = [[-cx, -cy], [cx, -cy], [cx, cy], [-cx, cy]];
    let frameOk = true;
    corners.forEach(([x, y], i) => {
      if (!project(x, y, f)) { frameOk = false; return; }
      if (i === 0) frame.moveTo(out[0], out[1]); else frame.lineTo(out[0], out[1]);
    });
    if (frameOk) {
      frame.closePath();
      ctx.strokeStyle = `rgba(20, 20, 20, ${0.16 * machineAlpha})`;
      ctx.lineWidth = u;
      ctx.setLineDash([4 * u, 6 * u]);
      ctx.stroke(frame);
      ctx.setLineDash([]);
    }

    if (this.showTravel) {
      ctx.strokeStyle = `rgba(179, 38, 30, ${0.2 * machineAlpha})`;
      ctx.lineWidth = u;
      ctx.stroke(travel);
    }

    // Ink thread (near bright, far faint); at the final view it lines up with the artwork,
    // which then fades in over it so the frame ends on the exact SVG line art
    const artFade = phase === 'drawing' ? 0 : this.ease(revealP);
    for (let b = BUCKETS - 1; b >= 0; b--) {
      const depthFade = 1 - (b / (BUCKETS - 1)) * 0.75 * machineAlpha;
      for (let a = trail.count - 1; a >= 0; a--) {
        const alpha = depthFade * trail.alphas[a] * (1 - artFade);
        if (alpha < 0.005) continue;
        ctx.strokeStyle = `rgba(20, 20, 20, ${alpha})`;
        ctx.lineWidth = 1.6 * lineScale;
        ctx.stroke(ink[b * trail.count + a]);
      }
    }
    if (artFade > 0) {
      ctx.globalAlpha = artFade;
      ctx.drawImage(this.artCanvas(), ox - cx * scale, oy - cy * scale, this.width * scale, this.height * scale);
      ctx.globalAlpha = 1;
    }

    if (machineAlpha > 0.01) {
      this.drawEpicycles3d(ctx, drawP, machineAlpha, project, out, scale * zoomK);
    }

    this.drawVignette(ctx, weight);
  }

  evaluate3d(p) {
    const v = [this.dc3d[0], this.dc3d[1], this.dc3d[2]];
    for (const c of this.coeffs3d) {
      const a = TAU * c.k * p;
      const cos = Math.cos(a), sin = Math.sin(a);
      v[0] += c.U[0] * cos + c.V[0] * sin;
      v[1] += c.U[1] * cos + c.V[1] * sin;
      v[2] += c.U[2] * cos + c.V[2] * sin;
    }
    return v;
  }

  drawEpicycles3d(ctx, p, alpha, project, out, scale) {
    const MAX_ORBITS_DRAWN = 220;
    const ORBIT_STEPS = 40;
    const u = this.u;
    const orbitsBig = new Path2D();
    const orbitsSmall = new Path2D();
    const arms = new Path2D();
    let c = [this.dc3d[0], this.dc3d[1], this.dc3d[2]];
    let armOpen = false;
    if (project(c[0], c[1], c[2])) { arms.moveTo(out[0], out[1]); armOpen = true; }

    for (let i = 0; i < this.coeffs3d.length; i++) {
      const term = this.coeffs3d[i];
      const { U, V, k } = term;

      if (this.showCircles && i < MAX_ORBITS_DRAWN && project(c[0], c[1], c[2])) {
        const screenSize = term.amp * scale * this.focal / out[2];
        if (screenSize > 1.2 * u) {
          const target = i < 10 ? orbitsBig : orbitsSmall;
          let started = false;
          for (let s = 0; s <= ORBIT_STEPS; s++) {
            const ph = (s / ORBIT_STEPS) * TAU;
            const cos = Math.cos(ph), sin = Math.sin(ph);
            if (project(c[0] + U[0] * cos + V[0] * sin, c[1] + U[1] * cos + V[1] * sin, c[2] + U[2] * cos + V[2] * sin)) {
              if (started) target.lineTo(out[0], out[1]); else target.moveTo(out[0], out[1]);
              started = true;
            } else {
              started = false;
            }
          }
        }
      }

      const a = TAU * k * p;
      const cos = Math.cos(a), sin = Math.sin(a);
      c = [c[0] + U[0] * cos + V[0] * sin, c[1] + U[1] * cos + V[1] * sin, c[2] + U[2] * cos + V[2] * sin];
      if (project(c[0], c[1], c[2])) {
        if (armOpen) arms.lineTo(out[0], out[1]); else arms.moveTo(out[0], out[1]);
        armOpen = true;
      } else {
        armOpen = false;
      }
    }

    ctx.lineWidth = u;
    ctx.strokeStyle = `rgba(20, 20, 20, ${0.18 * alpha})`;
    ctx.stroke(orbitsBig);
    ctx.strokeStyle = `rgba(179, 38, 30, ${0.16 * alpha})`;
    ctx.stroke(orbitsSmall);
    ctx.lineWidth = 1.1 * u;
    ctx.strokeStyle = `rgba(20, 20, 20, ${0.6 * alpha})`;
    ctx.stroke(arms);

    if (project(c[0], c[1], c[2])) {
      ctx.fillStyle = `rgba(179, 38, 30, ${alpha})`;
      ctx.beginPath();
      ctx.arc(out[0], out[1], 3 * u, 0, TAU);
      ctx.fill();
    }
  }

  /**
   * The pen uncovers the real SVG line art: its path is stroked with a broad brush into a mask,
   * the artwork is composited into that mask, and the result is laid on the paper. During the
   * reveal the full artwork fades in over it.
   */
  revealTrace(ctx, applyPose, upto, tip, px, machineAlpha, artFade, trail) {
    const r = this.recon, pen = this.penDown;
    const inks = Array.from({ length: trail.count }, () => new Path2D());
    const travel = new Path2D();
    for (let n = 1; n <= upto; n++) {
      const path = pen[n] ? inks[trail.bucketOf(n)] : travel;
      path.moveTo(r[n * 2 - 2], r[n * 2 - 1]);
      path.lineTo(r[n * 2], r[n * 2 + 1]);
    }
    const tipTarget = (upto + 1 < this.N && !pen[upto + 1]) ? travel : inks[0];
    tipTarget.moveTo(r[upto * 2], r[upto * 2 + 1]);
    tipTarget.lineTo(tip.x, tip.y);

    const art = this.artCanvas();
    const m = this.maskContext();
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.globalCompositeOperation = 'source-over';
    m.globalAlpha = 1;
    m.clearRect(0, 0, this.cssW, this.cssH);
    applyPose(m);
    m.lineCap = 'round';
    m.lineJoin = 'round';
    // Broad enough to cover the traced line on both sides of the pen, plus the truncation error
    m.lineWidth = Math.max(this.width, this.height) / 110;
    m.strokeStyle = '#000';
    for (let b = trail.count - 1; b >= 0; b--) {
      m.globalAlpha = trail.alphas[b];
      m.stroke(inks[b]);
    }
    m.globalAlpha = 1;
    m.globalCompositeOperation = 'source-in';
    m.drawImage(art, 0, 0, this.width, this.height);
    m.globalCompositeOperation = 'source-over';

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1 - artFade;
    ctx.drawImage(m.canvas, 0, 0);
    ctx.globalAlpha = 1;

    applyPose(ctx);
    if (artFade > 0) {
      ctx.globalAlpha = artFade;
      ctx.drawImage(art, 0, 0, this.width, this.height);
      ctx.globalAlpha = 1;
    }
    if (this.showTravel && machineAlpha > 0.01) {
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(179, 38, 30, ${0.2 * machineAlpha})`;
      ctx.lineWidth = px;
      ctx.stroke(travel);
    }
  }


  evaluate(p) {
    let x = 0, y = 0;
    for (const c of this.coeffs) {
      const a = TAU * c.freq * p;
      const cos = Math.cos(a), sin = Math.sin(a);
      x += c.re * cos - c.im * sin;
      y += c.re * sin + c.im * cos;
    }
    return { x, y };
  }

  drawEpicycles(ctx, p, px, alpha) {
    const MAX_CIRCLES_DRAWN = 400;
    const arms = new Path2D();
    const circlesBig = new Path2D();
    const circlesSmall = new Path2D();
    let x = this.coeffs[0].re, y = this.coeffs[0].im;
    arms.moveTo(x, y);

    for (let i = 1; i < this.coeffs.length; i++) {
      const c = this.coeffs[i];
      const a = TAU * c.freq * p;
      const cos = Math.cos(a), sin = Math.sin(a);
      const nx = x + c.re * cos - c.im * sin;
      const ny = y + c.re * sin + c.im * cos;
      if (i <= MAX_CIRCLES_DRAWN && c.amp > 0.8 * px) {
        const target = i < 12 ? circlesBig : circlesSmall;
        target.moveTo(x + c.amp, y);
        target.arc(x, y, c.amp, 0, TAU);
      }
      arms.lineTo(nx, ny);
      x = nx; y = ny;
    }

    if (this.showCircles) {
      ctx.lineWidth = 1 * px;
      ctx.strokeStyle = `rgba(20, 20, 20, ${0.18 * alpha})`;
      ctx.stroke(circlesBig);
      ctx.strokeStyle = `rgba(179, 38, 30, ${0.16 * alpha})`;
      ctx.stroke(circlesSmall);
    }

    ctx.lineWidth = 1.1 * px;
    ctx.strokeStyle = `rgba(20, 20, 20, ${0.6 * alpha})`;
    ctx.stroke(arms);

    ctx.fillStyle = `rgba(179, 38, 30, ${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, 3 * px, 0, TAU);
    ctx.fill();
  }

}

/* ───────────────────────── Public API ───────────────────────── */

/** User-tunable settings (the studio's "Fourier settings" panel). */
export const FOURIER_DEFAULTS = Object.freeze({
  numCircles: 600,   // epicycles kept (more = closer to the artwork, busier machinery)
  followCam: true,   // zoom in on and follow the pen, pull back on the reveal
  fadeTrail: true,   // older line fades to a ghost until the reveal
  vignette: true,    // soften the frame edges while zoomed in
  depthSpread: 0.55  // 3D only: how far the thread leaves the picture plane
});

const options = { ...FOURIER_DEFAULTS };

// The FFT build depends only on the artwork, so it is reused across styles and replays.
let cache = null;

const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Pushes the current options into an engine, recomputing only what a change needs. */
function applyOptions(engine) {
  engine.followCam = options.followCam;
  engine.fadeTrail = options.fadeTrail;
  engine.vignette = options.vignette;
  if (!engine.N) {
    engine.numCircles = options.numCircles;
    engine.depthSpread = options.depthSpread;
    return;
  }
  let recount = engine.numCircles !== options.numCircles;
  if (engine.depthSpread !== options.depthSpread) {
    engine.depthSpread = options.depthSpread;
    engine.compute3dSpectrum();
    recount = true;
  }
  if (recount) engine.setNumCircles(options.numCircles);
}

/** Updates the settings; existing reveals pick them up on their next frame. */
export function setFourierOptions(next) {
  Object.assign(options, next);
  if (cache) applyOptions(cache.engine);
}

/** Runs the build in stages, yielding between them so the progress bar can paint. */
async function buildEngine(svgString, onProgress) {
  const { width, height } = svgDimensions(svgString);
  onProgress('Rasterizing the artwork…', 0.05);
  await yieldToBrowser();
  const { map, w, h, img, url } = await rasterizeToEdgeMap(svgString, width, height);

  const engine = new FourierEngine();
  engine.artImage = img;
  engine.numCircles = options.numCircles;
  engine.depthSpread = options.depthSpread;
  engine.width = w;
  engine.height = h;

  onProgress('Tracing outlines…', 0.2);
  await yieldToBrowser();
  const strokes = FourierEngine.strokesFromEdgeMap(map, w, h);
  if (strokes.length > 0) {
    onProgress(`Linking ${strokes.length} strokes into one line…`, 0.4);
    await yieldToBrowser();
    const tour = engine.buildTour(strokes);
    engine.resampleTour(tour);
    onProgress('Computing the Fourier series…', 0.65);
    await yieldToBrowser();
    engine.computeSpectrum();
    onProgress('Computing the 3D thread…', 0.8);
    await yieldToBrowser();
    engine.compute3dSpectrum();
    engine.setNumCircles(options.numCircles);
  } else {
    engine.buildFromStrokes(strokes, w, h);
  }
  onProgress('Ready', 1);
  return { engine, width, height, url };
}

/**
 * Builds (or reuses) the Fourier engine for this SVG and configures it for `style`.
 * Returns a reveal compatible with the ink reveals: { width, height, render(ctx, time, duration), reset }.
 * `onProgress(label, fraction)` reports the build stages.
 */
export async function createFourierReveal(svgString, style, { onProgress = () => {} } = {}) {
  const cfg = STYLES[style];
  if (!cfg) throw new Error(`Unknown Fourier animation style: ${style}`);

  if (!cache || cache.svg !== svgString) {
    const built = await buildEngine(svgString, onProgress);
    if (cache) URL.revokeObjectURL(cache.url);
    cache = { svg: svgString, ...built };
  }

  const { engine, width, height } = cache;
  applyOptions(engine);
  // Styles share one engine, so each reveal re-applies its own settings before drawing.
  const apply = () => {
    engine.dimension = cfg.dimension;
    if (cfg.orientation) engine.orientation = cfg.orientation;
    if (cfg.cameraPath) engine.cameraPath = cfg.cameraPath;
  };

  return {
    width,
    height,
    render(ctx, time, duration) {
      apply();
      engine.render(ctx, time, duration);
    },
    reset() {}
  };
}
