/**
 * Ninja Battle Reveal — two chibi anime ninjas duel across a 2.5D black-and-white canvas,
 * carving the artwork's strokes and dark fills as battle damage, before the smoke clears
 * and the camera cranes up to reveal the finished artwork from top-down.
 *
 * Exposes the same reveal contract as ink-reveals.js and fourier-reveal.js:
 * { width, height, render(ctx, time, duration), reset }
 * where render() is a pure function of time for scrubbing and frame-exact WebM export.
 */

const TAU = Math.PI * 2;
const HALF_PI = Math.PI * 0.5;
const RASTER_MAX_SIDE = 760;
const PAPER = '#ffffff';
const INK = '#141414';
const MID_INK = '#3a3a3a';
const SHADE_LIGHT = '#c4c4c4'; // cel shade on Shiro's white gi
const SHADE_RIM = '#5c5c5c'; // rim light on Kuro's dark gi
const SMOKE_SHADE = '#cdcdcd'; // underside of solid smoke puffs
const FLASH_SEC = 0.034; // impact inversion: 1–2 frames, guaranteed ≥1 at 30fps
const IMPACT_FRAME_SEC = 0.034; // each climax impact stage (invert → silhouette): 4 frames @60, 2 @30
const FRESH_SCAR = 0.012; // action-time window a new cut stays full ink before settling grey

const STYLES = {
  'ninja-duel': { clones: false },
  'ninja-clones': { clones: true }
};

export function isNinjaStyle(style) {
  return Object.prototype.hasOwnProperty.call(STYLES, style);
}

export const NINJA_NATURAL_DURATION = 16;

export const NINJA_DEFAULTS = Object.freeze({
  comboDensity: 1.0, // 0.5..1.6 multiplier on choreographed combat beats
  cameraDrama: 0.75, // 0..1 intensity of low-angle follow-cam & hit shake
  impactFrames: true, // 1–2 frame B&W inverted flashes on major clashes only
  smokeCover: true // billowing manga smoke clouds hiding scars until reveal
});

const options = { ...NINJA_DEFAULTS };

/* ───────────────────────── Utilities ───────────────────────── */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const easeInOutCubic = (t) => {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

/** Cheap deterministic hash → [0, 1) for per-lobe / per-line variation. */
const hash01 = (a, b = 0) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

function mulberry32(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function svgDimensions(svgString) {
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  const svg = doc.documentElement;
  if (doc.querySelector('parsererror') || svg.localName !== 'svg') {
    throw new Error('Could not read the SVG for the ninja duel animation.');
  }
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const width = Number(svg.getAttribute('width')) || (vb.length === 4 ? vb[2] : 1000);
  const height = Number(svg.getAttribute('height')) || (vb.length === 4 ? vb[3] : 1000);
  return { width, height };
}

async function rasterizeArtwork(svgString, width, height) {
  const scale = Math.min(1, RASTER_MAX_SIDE / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale));
  const h = Math.max(2, Math.round(height * scale));
  const url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not rasterize the artwork for the ninja duel.'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const map = new Uint8Array(w * h);
    for (let i = 0; i < map.length; i++) {
      const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      map[i] = lum < 140 ? 0 : 255;
    }
    return { map, w, h, img, url };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/* ───────────────────────── Artwork Decomposition ───────────────────────── */

/**
 * Extracts boundary contour polylines and interior dark scorch hatches from the binary map.
 * Separating contours from interior fills lets slashes carve outlines while slams/craters
 * scorch solid black areas before the final top-down lock.
 */
function extractDamageStrokes(map, w, h) {
  const strokes = [];

  // 1. Boundary contours (spacing = 3 keeps geometry crisp and lightweight)
  const spacing = 3;
  const gw = Math.ceil(w / spacing);
  const gh = Math.ceil(h / spacing);
  const cellPoint = new Int32Array(gw * gh).fill(-1);
  const xs = [];
  const ys = [];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (map[idx] !== 0) continue;
      const isEdge =
        x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
        map[idx - 1] !== 0 || map[idx + 1] !== 0 ||
        map[idx - w] !== 0 || map[idx + w] !== 0;
      if (!isEdge) continue;
      const cell = Math.floor(y / spacing) * gw + Math.floor(x / spacing);
      if (cellPoint[cell] !== -1) continue;
      cellPoint[cell] = xs.length;
      xs.push(x);
      ys.push(y);
    }
  }

  const n = xs.length;
  const used = new Uint8Array(n);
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
          if (d < bestD) {
            bestD = d;
            best = pi;
          }
        }
      }
      if (best < 0) break;
      used[best] = 1;
      pts.push(xs[best], ys[best]);
      cur = best;
    }

    if (pts.length >= 6) {
      // Split overly long contours so individual combat dashes stay punchy
      const MAX_PTS = 56;
      for (let start = 0; start < pts.length; start += (MAX_PTS - 2)) {
        const slice = pts.slice(start, Math.min(pts.length, start + MAX_PTS));
        if (slice.length >= 6) {
          strokes.push(makeStrokeRecord(smoothPolyline(slice), 'contour', 1.8));
        }
        if (start + MAX_PTS >= pts.length) break;
      }
    }
  }

  // 2. Interior dark fill scorches (diagonal slices across solid ink regions)
  const step = 7;
  for (let pass = 0; pass < 2; pass++) {
    const dir = pass === 0 ? 1 : -1;
    for (let k = -h; k < w + h; k += step * 2) {
      let run = null;
      for (let y = 0; y < h; y += 3) {
        const x = Math.round(dir > 0 ? k + y * 0.75 : k - y * 0.75);
        const inside = x >= 2 && x < w - 2 && y >= 2 && y < h - 2 &&
          map[y * w + x] === 0 && map[y * w + (x - 2)] === 0 && map[y * w + (x + 2)] === 0;
        if (inside) {
          if (!run) run = [x, y];
          else run.push(x, y);
        } else if (run) {
          if (run.length >= 6) strokes.push(makeStrokeRecord(run, 'scorch', 3.4));
          run = null;
        }
      }
      if (run && run.length >= 6) strokes.push(makeStrokeRecord(run, 'scorch', 3.4));
    }
  }

  return strokes;
}

function smoothPolyline(pts) {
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

function makeStrokeRecord(pts, kind, baseWidth) {
  const count = pts.length / 2;
  let sx = 0;
  let sy = 0;
  let len = 0;
  for (let i = 0; i < count; i++) {
    sx += pts[i * 2];
    sy += pts[i * 2 + 1];
    if (i > 0) len += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]);
  }
  return {
    pts,
    kind,
    width: baseWidth,
    cx: sx / count,
    cy: sy / count,
    x0: pts[0],
    y0: pts[1],
    x1: pts[pts.length - 2],
    y1: pts[pts.length - 1],
    len
  };
}

/* ───────────────────────── Combat Clustering & Escalation ───────────────────────── */

function pickMove(c, tier, span, rand) {
  const scorchy = c.scorchCount >= c.strokes.length * 0.45;
  const longLine = c.maxStrokeLen > span * 0.1;
  if (tier === 0) return longLine ? 'dash' : rand() < 0.5 ? 'flurry' : 'shuriken';
  if (tier === 1) return scorchy ? 'crater' : longLine ? 'dash' : rand() < 0.5 ? 'shuriken' : 'flurry';
  return longLine && !scorchy && rand() < 0.45 ? 'dash' : 'crater';
}

/**
 * Groups raw strokes into spatial clusters, reserves the most central ones for the
 * climax, and sorts the rest into three escalation tiers by damage weight so the
 * fight opens with light skirmishes and builds to strikes that clear big chunks.
 */
function buildCombatClusters(strokes, w, h, densityScale, rand) {
  if (strokes.length === 0) return { beats: [], climax: [] };
  const span = Math.min(w, h);
  const maxBeats = Math.round(clamp(30 * densityScale, 12, 52));
  const cellSize = Math.max(18, span / Math.sqrt(maxBeats * 1.25));
  const diag = Math.hypot(w * 0.5, h * 0.5);

  const buckets = new Map();
  for (const s of strokes) {
    const key = `${Math.floor(s.cx / cellSize)},${Math.floor(s.cy / cellSize)}`;
    let b = buckets.get(key);
    if (!b) {
      b = { strokes: [], sumX: 0, sumY: 0, totalLen: 0, scorchCount: 0, maxStrokeLen: 0 };
      buckets.set(key, b);
    }
    b.strokes.push(s);
    b.sumX += s.cx;
    b.sumY += s.cy;
    b.totalLen += s.len;
    if (s.kind === 'scorch') b.scorchCount++;
    if (s.len > b.maxStrokeLen) b.maxStrokeLen = s.len;
  }

  const clusters = [...buckets.values()].map((b) => ({
    strokes: b.strokes,
    cx: b.sumX / b.strokes.length,
    cy: b.sumY / b.strokes.length,
    totalLen: b.totalLen,
    scorchCount: b.scorchCount,
    maxStrokeLen: b.maxStrokeLen
  }));

  // Merge smallest clusters into their nearest neighbour until the beat budget fits
  while (clusters.length > maxBeats) {
    clusters.sort((a, b) => a.strokes.length - b.strokes.length || a.totalLen - b.totalLen);
    const small = clusters.shift();
    let bestIdx = 0;
    let bestD = Infinity;
    for (let i = 0; i < clusters.length; i++) {
      const d = Math.hypot(clusters[i].cx - small.cx, clusters[i].cy - small.cy);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    }
    const t = clusters[bestIdx];
    const nA = t.strokes.length;
    const nB = small.strokes.length;
    t.cx = (t.cx * nA + small.cx * nB) / (nA + nB);
    t.cy = (t.cy * nA + small.cy * nB) / (nA + nB);
    t.strokes.push(...small.strokes);
    t.totalLen += small.totalLen;
    t.scorchCount += small.scorchCount;
    t.maxStrokeLen = Math.max(t.maxStrokeLen, small.maxStrokeLen);
  }

  for (const c of clusters) {
    c.centerDist = Math.hypot(c.cx - w * 0.5, c.cy - h * 0.5) / diag;
    let r = 0;
    for (const s of c.strokes) {
      r = Math.max(r, Math.hypot(s.x0 - c.cx, s.y0 - c.cy), Math.hypot(s.x1 - c.cx, s.y1 - c.cy));
    }
    c.radius = r;
  }

  // The most central clusters are carved by the final clash itself
  clusters.sort((a, b) => a.centerDist - b.centerDist);
  const climaxCount = clusters.length > 4 ? Math.max(1, Math.round(clusters.length * 0.12)) : 0;
  const climax = clusters.slice(0, climaxCount);
  const rest = clusters.slice(climaxCount);

  // Escalation tiers by damage weight: light skirmish → exchanges → heavy strikes
  rest.sort((a, b) => a.totalLen - b.totalLen);
  const n = rest.length;
  const cut0 = Math.round(n * 0.4);
  const cut1 = Math.round(n * 0.75);
  const tiers = [rest.slice(0, cut0), rest.slice(cut0, cut1), rest.slice(cut1)];

  const beats = [];
  let cursor = { cx: w * 0.5, cy: h * 0.5 };
  tiers.forEach((pool, tier) => {
    while (pool.length > 0) {
      const wantWarp = rand() < 0.16;
      let pick = 0;
      let bestScore = wantWarp ? -Infinity : Infinity;
      for (let i = 0; i < pool.length; i++) {
        const d = Math.hypot(pool[i].cx - cursor.cx, pool[i].cy - cursor.cy) * (0.8 + rand() * 0.4);
        if (wantWarp ? d > bestScore : d < bestScore) {
          bestScore = d;
          pick = i;
        }
      }
      const c = pool.splice(pick, 1)[0];
      c.tier = tier;
      c.moveType = pickMove(c, tier, span, rand);
      beats.push(c);
      cursor = c;
    }
  });

  // Avoid repeating a move back-to-back (heavy craters may chain in the final tier)
  for (let i = 1; i < beats.length; i++) {
    const prev = beats[i - 1].moveType;
    const c = beats[i];
    if (c.moveType !== prev || (prev === 'crater' && c.tier === 2)) continue;
    const alts = c.tier === 0 ? ['dash', 'flurry', 'shuriken'] : ['dash', 'shuriken', 'flurry', 'crater'];
    c.moveType = alts.find((m) => m !== prev);
  }

  return { beats, climax };
}

/* ───────────────────────── Timeline Choreographer ───────────────────────── */

const holdOf = (sec) => sec / NINJA_NATURAL_DURATION;

// Hit-stop / camera juice presets. hold = freeze-frame seconds at natural duration.
const HIT_LEVELS = {
  tap: { hold: 0.022, power: 0.26, punch: 0.035, lines: false, star: 0.45 },
  light: { hold: 0.045, power: 0.42, punch: 0.07, lines: false, star: 0.65 },
  medium: { hold: 0.065, power: 0.68, punch: 0.13, lines: true, star: 0.9 },
  heavy: { hold: 0.1, power: 1.0, punch: 0.21, lines: true, star: 1.15 },
  // Climax: a long eerie freeze; its shake/punch/lines start at detonation (end of hold)
  climax: { hold: 0.48, power: 1.6, punch: 0.3, lines: true, star: 1.6 }
};

function sortedBy(list, keyFn) {
  return list.slice().sort((a, b) => keyFn(a) - keyFn(b));
}

function chunk(list, n) {
  const groups = Array.from({ length: n }, () => []);
  list.forEach((item, i) => groups[Math.min(n - 1, Math.floor((i / list.length) * n))].push(item));
  return groups;
}

/**
 * Bakes a deterministic battle timeline in *action time* a ∈ [0, 1]. Hit-stops are
 * recorded as freeze holds and later mapped onto real time, so render() stays a pure
 * function of time.
 *   0.000 - 0.080 : Standoff → opening clash → bounce apart
 *   0.080 - 0.695 : Three escalating acts of beats (anticipation → strike → follow-through),
 *                   separated by short regroup breathers
 *   0.700 - 0.800 : Climax charge, final clash, centre carved, smoke cover
 *   0.800 - 0.860 : Exhausted beat + poof exit
 *   0.860 - 0.960 : Smoke clears + camera cranes top-down
 */
function bakeBattleTimeline(w, h, strokes, useClones, opts, seed) {
  const rand = mulberry32(seed);
  const { beats: rawBeats, climax: climaxClusters } = buildCombatClusters(strokes, w, h, opts.comboDensity, rand);
  const icx = w * 0.5;
  const icy = h * 0.5;
  const span = Math.min(w, h);
  const clampX = (x) => clamp(x, w * 0.07, w * 0.93);
  const clampY = (y) => clamp(y, h * 0.07, h * 0.93);
  const warpDist = span * 0.42;

  const scars = [];
  const shiroKeys = [];
  const kuroKeys = [];
  const cloneActors = [];
  const slashArcs = [];
  const projectiles = [];
  const smokePuffs = [];
  const sparkBursts = [];
  const rings = [];
  const hits = [];
  const camKeys = [];

  const key = (arr, t, x, y, z, facing, pose, expr = 'focus', ease = 'smooth', warp = false) => {
    arr.push({ t, x, y, z, facing, pose, expr, ease, warp });
  };
  const cam = (t, x, y, zoom, pitch, yaw, still = false) => {
    camKeys.push({ t, x, y, zoom, pitch, yaw, still });
  };
  // drift (dx, dy) rolls a puff outward over its life, e.g. carried by a shockwave
  const puff = (x, y, z, t0, dur, maxR, kind, dx = 0, dy = 0) => {
    smokePuffs.push({ x, y, z, t0, dur, maxR, kind, dx, dy, seed: rand() * 1000 });
  };

  let flashCount = 0;
  let lastFlashT = -1;
  const addHit = (t, x, y, dx, dy, level, { flash = false, vertical = false } = {}) => {
    const L = HIT_LEVELS[level];
    const len = Math.hypot(dx, dy) || 1;
    let useFlash = false;
    if (flash && (level === 'climax' || (flashCount < 4 && t - lastFlashT > 0.07))) {
      useFlash = true;
      lastFlashT = t;
      if (level !== 'climax') flashCount++;
    }
    hits.push({
      t, x, y,
      dx: dx / len, dy: dy / len,
      hold: holdOf(L.hold),
      power: L.power,
      punch: L.punch,
      lines: L.lines,
      star: L.star,
      flash: useFlash,
      vertical,
      climax: level === 'climax'
    });
  };

  // Each stroke carves in order of keyFn across [tA, tB] — damage radiates from the blow
  const carve = (list, tA, tB, keyFn) => {
    const arr = keyFn ? sortedBy(list, keyFn) : list;
    const n = arr.length;
    arr.forEach((s, j) => {
      const f0 = n === 1 ? 0 : (j / n) * 0.7;
      const f1 = n === 1 ? 1 : Math.min(1, f0 + 0.3);
      scars.push({ pts: s.pts, width: s.width, kind: s.kind, t0: lerp(tA, tB, f0), t1: lerp(tA, tB, f1) });
    });
  };

  // Moves a ninja into position; wide gaps become a smoke-poof teleport
  const travel = (arr, pos, t, x, y, z, facing, pose, expr) => {
    const far = Math.hypot(x - pos.x, y - pos.y) > warpDist;
    if (far) {
      const prev = arr[arr.length - 1];
      const tPop = prev ? lerp(prev.t, t, 0.45) : t;
      puff(pos.x, pos.y, 10, tPop - 0.004, 0.026, span * 0.05, 'poof');
      puff(x, y, 10, tPop - 0.002, 0.026, span * 0.045, 'poof');
    }
    key(arr, t, x, y, z, facing, pose, expr, 'smooth', far);
  };

  /* ── Act 0: standoff → opening clash ── */
  const startOff = span * 0.2;
  const shiroPos = { x: icx - startOff, y: icy + span * 0.03 };
  const kuroPos = { x: icx + startOff, y: icy - span * 0.03 };
  key(shiroKeys, 0, shiroPos.x, shiroPos.y, 0, 1, 'stance');
  key(kuroKeys, 0, kuroPos.x, kuroPos.y, 0, -1, 'stance');
  key(shiroKeys, 0.034, shiroPos.x, shiroPos.y, 0, 1, 'stance');
  key(kuroKeys, 0.034, kuroPos.x, kuroPos.y, 0, -1, 'stance');
  key(shiroKeys, 0.05, shiroPos.x - 8, shiroPos.y, 0, 1, 'windup', 'strike');
  key(kuroKeys, 0.05, kuroPos.x + 8, kuroPos.y, 0, -1, 'windup', 'strike');
  const openHit = 0.062;
  key(shiroKeys, openHit, icx - 9, icy + 2, 4, 1, 'dash', 'strike', 'snap');
  key(kuroKeys, openHit, icx + 9, icy - 2, 4, -1, 'dash', 'strike', 'snap');
  puff(shiroPos.x - 8, shiroPos.y, 1, 0.05, 0.03, span * 0.028, 'dust');
  puff(kuroPos.x + 8, kuroPos.y, 1, 0.05, 0.03, span * 0.028, 'dust');
  slashArcs.push({ x0: icx - 30, y0: icy + 16, x1: icx + 30, y1: icy - 16, curve: -10, t0: openHit - 0.004, dur: 0.014, light: true });
  addHit(openHit, icx, icy, 1, 0, 'medium');
  sparkBursts.push({ x: icx, y: icy, z: 12, t0: openHit, dur: 0.02, count: 12 });
  rings.push({ x: icx, y: icy, t0: openHit, dur: 0.025, maxR: span * 0.09 });
  shiroPos.x = icx - span * 0.16; shiroPos.y = icy + span * 0.05;
  kuroPos.x = icx + span * 0.16; kuroPos.y = icy - span * 0.05;
  key(shiroKeys, 0.072, shiroPos.x, shiroPos.y, 0, 1, 'skid', 'focus', 'snap');
  key(kuroKeys, 0.072, kuroPos.x, kuroPos.y, 0, -1, 'skid', 'focus', 'snap');
  puff(shiroPos.x, shiroPos.y, 1, 0.068, 0.03, span * 0.03, 'dust');
  puff(kuroPos.x, kuroPos.y, 1, 0.068, 0.03, span * 0.03, 'dust');

  cam(0, icx, icy, 2.05, 0.44, -0.24);
  cam(0.044, icx, icy, 2.4, 0.38, -0.06);
  cam(openHit, icx, icy, 2.75, 0.33, 0.05);
  cam(0.078, icx, icy, 2.1, 0.42, 0.12);

  /* ── Acts I–III: escalating beats ── */
  let mainBeats = rawBeats;
  const cloneQueue = [];
  if (useClones) {
    mainBeats = [];
    rawBeats.forEach((c, i) => {
      if (c.tier >= 1 && i % 3 === 1 && i < rawBeats.length - 2) cloneQueue.push(c);
      else mainBeats.push(c);
    });
  }
  if (mainBeats.length === 0) {
    // Empty canvas: a shadow-boxing routine so the duel still plays
    const moves = ['dash', 'flurry', 'shuriken', 'dash', 'crater', 'flurry', 'crater', 'dash'];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      mainBeats.push({
        strokes: [], radius: 0, tier: Math.min(2, Math.floor(i / 3)), moveType: moves[i],
        cx: icx + Math.cos(a) * span * 0.22, cy: icy + Math.sin(a) * span * 0.18
      });
    }
  }

  const duelStart = 0.082;
  const duelEnd = 0.695;
  const TIER_W = [1, 1.3, 1.75];
  const GAP_W = 1.1;
  let units = 0;
  mainBeats.forEach((c, i) => {
    units += TIER_W[c.tier];
    if (i > 0 && c.tier !== mainBeats[i - 1].tier) units += GAP_W;
  });
  const unit = (duelEnd - duelStart) / units;
  const eligible = mainBeats.filter((c) => c.tier >= 1).length;
  const clonesPerBeat = eligible > 0 ? Math.ceil(cloneQueue.length / eligible) : 0;

  let t = duelStart;
  for (let i = 0; i < mainBeats.length; i++) {
    const c = mainBeats[i];

    // Regroup breather between acts: both land, square up, camera pulls wide
    if (i > 0 && c.tier !== mainBeats[i - 1].tier) {
      const g0 = t;
      const g1 = t + GAP_W * unit;
      const sFace = shiroPos.x <= kuroPos.x ? 1 : -1;
      key(shiroKeys, lerp(g0, g1, 0.4), shiroPos.x, shiroPos.y, 0, sFace, 'stance', 'focus');
      key(kuroKeys, lerp(g0, g1, 0.4), kuroPos.x, kuroPos.y, 0, -sFace, 'stance', 'focus');
      key(shiroKeys, g1, shiroPos.x, shiroPos.y, 0, sFace, 'crouch', 'strike');
      key(kuroKeys, g1, kuroPos.x, kuroPos.y, 0, -sFace, 'crouch', 'strike');
      cam(lerp(g0, g1, 0.55), (shiroPos.x + kuroPos.x) * 0.5, (shiroPos.y + kuroPos.y) * 0.5,
        1.5 + 0.12 * c.tier, 0.56, (i % 2 ? 1 : -1) * 0.28);
      t = g1;
    }

    const b = TIER_W[c.tier] * unit;
    const t0 = t;
    const t1 = t + b;
    t = t1;

    const shiroAttacks = i % 2 === 0;
    const atkKeys = shiroAttacks ? shiroKeys : kuroKeys;
    const defKeys = shiroAttacks ? kuroKeys : shiroKeys;
    const atkPos = shiroAttacks ? shiroPos : kuroPos;
    const defPos = shiroAttacks ? kuroPos : shiroPos;
    const atkStart = { x: atkPos.x, y: atkPos.y };

    let ddx = c.cx - atkPos.x;
    let ddy = c.cy - atkPos.y;
    const dl = Math.hypot(ddx, ddy);
    if (dl < 1) { ddx = 1; ddy = 0; } else { ddx /= dl; ddy /= dl; }
    const dir = { x: ddx, y: ddy };
    const perp = { x: -dir.y, y: dir.x };
    const heavyTier = c.tier === 2;
    let beatHit = { t: t0 + b * 0.4, x: c.cx, y: c.cy };

    if (c.moveType === 'dash') {
      const reach = Math.max(span * 0.08, c.radius * 1.1);
      const pre = { x: clampX(c.cx - dir.x * reach), y: clampY(c.cy - dir.y * reach) };
      const post = { x: clampX(c.cx + dir.x * reach), y: clampY(c.cy + dir.y * reach) };
      const facing = dir.x >= 0 ? 1 : -1;
      const tA = t0 + b * 0.3;
      const tHit = t0 + b * 0.37;
      const tS = t0 + b * 0.42;
      const pull = span * 0.02;

      travel(atkKeys, atkPos, t0 + b * 0.2, pre.x - dir.x * pull * 0.6, pre.y - dir.y * pull * 0.6, 0, facing, 'windup', 'strike');
      key(atkKeys, tA, pre.x - dir.x * pull, pre.y - dir.y * pull, 0, facing, 'crouch', 'strike');
      key(atkKeys, tS, post.x, post.y, 3, facing, 'dash', 'strike', 'snap');
      const slide = { x: clampX(post.x + dir.x * span * 0.035), y: clampY(post.y + dir.y * span * 0.035) };
      key(atkKeys, t0 + b * 0.62, slide.x, slide.y, 0, facing, 'skid', 'strike');
      key(atkKeys, t1, slide.x, slide.y, 0, -facing, 'stance', 'focus');

      const parried = c.tier === 0 || rand() < 0.35;
      const side = rand() < 0.5 ? -1 : 1;
      const guard = { x: clampX(c.cx + perp.x * side * span * 0.02), y: clampY(c.cy + perp.y * side * span * 0.02) };
      const knock = {
        x: clampX(c.cx + dir.x * span * 0.05 + perp.x * side * span * 0.13),
        y: clampY(c.cy + dir.y * span * 0.05 + perp.y * side * span * 0.13)
      };
      travel(defKeys, defPos, t0 + b * 0.24, guard.x, guard.y, 0, -facing, 'parry', 'focus');
      key(defKeys, tHit, guard.x, guard.y, 0, -facing, parried ? 'parry' : 'hit', parried ? 'strike' : 'hit');
      key(defKeys, t0 + b * 0.56, knock.x, knock.y, span * 0.05, -facing, parried ? 'flip' : 'hit', parried ? 'focus' : 'hit', 'snap');
      key(defKeys, t0 + b * 0.72, knock.x, knock.y, 0, -facing, 'skid', 'focus');
      key(defKeys, t1, knock.x, knock.y, 0, -facing, 'stance', 'focus');

      slashArcs.push({
        x0: pre.x, y0: pre.y, x1: post.x, y1: post.y,
        curve: (rand() - 0.5) * span * 0.08, t0: tA + b * 0.02, dur: b * 0.2, light: shiroAttacks
      });
      puff(pre.x, pre.y, 1, tA, b * 0.5, span * 0.03, 'dust');
      puff(slide.x, slide.y, 1, tS, b * 0.55, span * 0.032, 'dust');
      sparkBursts.push({ x: c.cx, y: c.cy, z: 10, t0: tHit, dur: b * 0.3, count: parried ? 10 : 7 });
      addHit(tHit, c.cx, c.cy, dir.x, dir.y, heavyTier ? 'heavy' : c.tier === 1 ? 'medium' : 'light', { flash: heavyTier && !parried });
      carve(c.strokes, tA + b * 0.02, tS + b * 0.06, (s) => (s.cx - pre.x) * dir.x + (s.cy - pre.y) * dir.y);

      Object.assign(atkPos, slide);
      Object.assign(defPos, knock);
      beatHit = { t: tHit, x: c.cx, y: c.cy };
    } else if (c.moveType === 'shuriken') {
      const throwPt = {
        x: clampX(c.cx - dir.x * span * 0.2 + perp.x * (rand() - 0.5) * span * 0.1),
        y: clampY(c.cy - dir.y * span * 0.2 + perp.y * (rand() - 0.5) * span * 0.1)
      };
      const fac = c.cx >= throwPt.x ? 1 : -1;
      const zAir = span * 0.12;
      travel(atkKeys, atkPos, t0 + b * 0.18, throwPt.x, throwPt.y, 0, fac, 'crouch', 'strike');
      key(atkKeys, t0 + b * 0.3, throwPt.x, throwPt.y, zAir, fac, 'leap', 'strike', 'snap');
      key(atkKeys, t0 + b * 0.36, throwPt.x, throwPt.y, zAir * 1.08, fac, 'windup', 'strike');
      key(atkKeys, t0 + b * 0.42, throwPt.x, throwPt.y, zAir, fac, 'throw', 'strike', 'snap');
      key(atkKeys, t0 + b * 0.7, throwPt.x, throwPt.y, 0, fac, 'crouch', 'focus', 'in');
      key(atkKeys, t1, throwPt.x, throwPt.y, 0, fac, 'stance', 'focus');

      const shots = clamp(c.strokes.length, 3, 6);
      const groups = chunk(sortedBy(c.strokes, (s) => (s.cx - c.cx) * perp.x + (s.cy - c.cy) * perp.y), shots);
      let firstImpact = Infinity;
      let lastImpact = 0;
      for (let k = 0; k < shots; k++) {
        const g = groups[k];
        let tx = c.cx + (rand() - 0.5) * 28;
        let ty = c.cy + (rand() - 0.5) * 28;
        if (g.length > 0) {
          tx = g.reduce((acc, s) => acc + s.cx, 0) / g.length;
          ty = g.reduce((acc, s) => acc + s.cy, 0) / g.length;
        }
        const tL = t0 + b * (0.4 + k * 0.045);
        const tI = tL + b * 0.1;
        firstImpact = Math.min(firstImpact, tI);
        lastImpact = Math.max(lastImpact, tI);
        projectiles.push({ x0: throwPt.x, y0: throwPt.y, z0: zAir, x1: tx, y1: ty, z1: 2, t0: tL, t1: tI, spinDir: k % 2 ? -1 : 1 });
        sparkBursts.push({ x: tx, y: ty, z: 4, t0: tI, dur: b * 0.25, count: 5 });
        puff(tx, ty, 1, tI, b * 0.45, span * 0.022, 'dust');
        carve(g, tI, tI + b * 0.08);
        if (k === shots - 1) addHit(tI, tx, ty, tx - throwPt.x, ty - throwPt.y, c.tier >= 1 ? 'medium' : 'light');
      }

      const evade = {
        x: clampX(c.cx + perp.x * span * 0.13 + dir.x * span * 0.04),
        y: clampY(c.cy + perp.y * span * 0.13 + dir.y * span * 0.04)
      };
      travel(defKeys, defPos, t0 + b * 0.26, c.cx, c.cy, 0, -fac, 'crouch', 'focus');
      key(defKeys, firstImpact - b * 0.03, c.cx, c.cy, 0, -fac, 'crouch', 'strike');
      key(defKeys, firstImpact + b * 0.08, evade.x, evade.y, span * 0.07, -fac, 'flip', 'focus', 'snap');
      key(defKeys, t0 + b * 0.82, evade.x, evade.y, 0, -fac, 'skid', 'focus', 'in');
      key(defKeys, t1, evade.x, evade.y, 0, -fac, 'stance', 'focus');

      Object.assign(atkPos, throwPt);
      Object.assign(defPos, evade);
      beatHit = { t: lastImpact, x: c.cx, y: c.cy };
    } else if (c.moveType === 'flurry') {
      const facing = atkPos.x <= c.cx ? 1 : -1;
      travel(atkKeys, atkPos, t0 + b * 0.22, c.cx - facing * 14, c.cy, 0, facing, 'dash', 'strike');
      travel(defKeys, defPos, t0 + b * 0.22, c.cx + facing * 14, c.cy, 0, -facing, 'parry', 'strike');
      puff(c.cx, c.cy, 1, t0 + b * 0.24, b * 0.7, span * 0.05, 'dust');

      const ex = c.tier === 0 ? 3 : 4;
      const groups = chunk(sortedBy(c.strokes, (s) => Math.atan2(s.cy - c.cy, s.cx - c.cx)), ex);
      for (let k = 0; k < ex; k++) {
        const te = t0 + b * (0.3 + k * 0.13);
        const jy = (rand() - 0.5) * 16;
        key(atkKeys, te - b * 0.04, c.cx - facing * 16, c.cy + jy, 4, facing, 'windup', 'strike');
        key(atkKeys, te, c.cx - facing * 7, c.cy + jy, 6, facing, 'dash', 'strike', 'snap');
        key(defKeys, te - b * 0.04, c.cx + facing * 16, c.cy + jy, 4, -facing, 'parry', 'strike');
        key(defKeys, te, c.cx + facing * 8, c.cy + jy, 6, -facing, k % 2 ? 'dash' : 'parry', 'strike', 'snap');
        const ang = rand() * TAU;
        const r = span * 0.05;
        slashArcs.push({
          x0: c.cx - Math.cos(ang) * r, y0: c.cy + jy - Math.sin(ang) * r,
          x1: c.cx + Math.cos(ang) * r, y1: c.cy + jy + Math.sin(ang) * r,
          curve: (rand() - 0.5) * 18, t0: te - b * 0.02, dur: b * 0.12, light: k % 2 === 0
        });
        sparkBursts.push({ x: c.cx, y: c.cy + jy, z: 12, t0: te, dur: b * 0.18, count: 8 });
        const last = k === ex - 1;
        addHit(te, c.cx, c.cy + jy, facing, 0, last ? (c.tier >= 1 ? 'medium' : 'light') : 'tap');
        carve(groups[k], te - b * 0.01, te + b * 0.07);
      }
      const atkOut = { x: clampX(c.cx - facing * span * 0.1), y: clampY(c.cy + 8) };
      const defOut = { x: clampX(c.cx + facing * span * 0.1), y: clampY(c.cy - 8) };
      key(atkKeys, t0 + b * 0.9, atkOut.x, atkOut.y, 0, facing, 'skid', 'focus', 'snap');
      key(defKeys, t0 + b * 0.9, defOut.x, defOut.y, 0, -facing, 'skid', 'focus', 'snap');
      key(atkKeys, t1, atkOut.x, atkOut.y, 0, facing, 'stance', 'focus');
      key(defKeys, t1, defOut.x, defOut.y, 0, -facing, 'stance', 'focus');
      Object.assign(atkPos, atkOut);
      Object.assign(defPos, defOut);
      beatHit = { t: t0 + b * (0.3 + (ex - 1) * 0.13), x: c.cx, y: c.cy };
    } else {
      // Crater slam: squat → leap → hang → plunge → shockwave
      const facing = c.cx >= atkPos.x ? 1 : -1;
      const launch = { x: clampX(c.cx - facing * span * 0.07), y: c.cy };
      const tHit = t0 + b * 0.46;
      travel(atkKeys, atkPos, t0 + b * 0.16, launch.x, launch.y, 0, facing, 'crouch', 'strike');
      key(atkKeys, t0 + b * 0.25, launch.x - facing * 3, launch.y, 0, facing, 'windup', 'strike');
      key(atkKeys, t0 + b * 0.34, c.cx, c.cy, span * 0.24, facing, 'leap', 'strike', 'snap');
      key(atkKeys, t0 + b * 0.4, c.cx, c.cy, span * 0.26, facing, 'flip', 'strike');
      key(atkKeys, tHit, c.cx, c.cy, 0, facing, 'slam', 'strike', 'in');
      key(atkKeys, t0 + b * 0.66, c.cx, c.cy, 0, facing, 'slam', 'strike');
      const rest = { x: clampX(c.cx - facing * span * 0.06), y: c.cy };
      key(atkKeys, t1, rest.x, rest.y, 0, facing, 'stance', 'focus');

      const guard = { x: clampX(c.cx + facing * span * 0.06), y: clampY(c.cy + (rand() - 0.5) * span * 0.05) };
      const knock = { x: clampX(c.cx + facing * span * 0.2), y: clampY(c.cy + (rand() - 0.5) * span * 0.12) };
      travel(defKeys, defPos, t0 + b * 0.28, guard.x, guard.y, 0, -facing, 'parry', 'focus');
      key(defKeys, tHit, guard.x, guard.y, 0, -facing, 'parry', 'hit');
      key(defKeys, t0 + b * 0.6, knock.x, knock.y, span * 0.06, -facing, 'hit', 'hit', 'snap');
      const skidTo = { x: clampX(knock.x + facing * span * 0.03), y: knock.y };
      key(defKeys, t0 + b * 0.76, skidTo.x, skidTo.y, 0, -facing, 'skid', 'hit', 'in');
      key(defKeys, t1, skidTo.x, skidTo.y, 0, -facing, 'stance', 'focus');

      addHit(tHit, c.cx, c.cy, 0, 1, heavyTier ? 'heavy' : 'medium', { flash: heavyTier, vertical: true });
      rings.push({ x: c.cx, y: c.cy, t0: tHit, dur: b * 0.45, maxR: span * (0.09 + 0.04 * c.tier) });
      rings.push({ x: c.cx, y: c.cy, t0: tHit + b * 0.06, dur: b * 0.4, maxR: span * (0.06 + 0.03 * c.tier) });
      sparkBursts.push({ x: c.cx, y: c.cy, z: 6, t0: tHit, dur: b * 0.4, count: 14 });
      if (heavyTier) puff(c.cx, c.cy, 6, tHit + b * 0.02, 0.05, span * 0.075, 'cloud');
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * TAU + rand() * 0.6;
        const d = span * (0.05 + 0.02 * c.tier);
        puff(c.cx + Math.cos(a) * d, c.cy + Math.sin(a) * d, 1, tHit + b * 0.03, b * 0.8, span * 0.03, 'dust');
      }
      carve(c.strokes, tHit, tHit + b * 0.16, (s) => Math.hypot(s.cx - c.cx, s.cy - c.cy));

      Object.assign(atkPos, rest);
      Object.assign(defPos, skidTo);
      beatHit = { t: tHit, x: c.cx, y: c.cy };
    }

    // Shadow clones strike in sync with this beat's main blow
    if (cloneQueue.length > 0 && c.tier >= 1) {
      for (let k = 0; k < clonesPerBeat && cloneQueue.length > 0; k++) {
        const cc = cloneQueue.shift();
        const a = rand() * TAU;
        const d = { x: Math.cos(a), y: Math.sin(a) };
        const reach = Math.max(span * 0.07, cc.radius * 1.1);
        const x0 = clampX(cc.cx - d.x * reach);
        const y0 = clampY(cc.cy - d.y * reach);
        const x1 = clampX(cc.cx + d.x * reach);
        const y1 = clampY(cc.cy + d.y * reach);
        const tStrike = beatHit.t - b * 0.04;
        const tEnd = beatHit.t + b * 0.04;
        const ct0 = t0 + b * 0.12;
        const ct1 = t0 + b * 0.78;
        cloneActors.push({ t0: ct0, tStrike, tEnd, t1: ct1, isShiro: shiroAttacks, x0, y0, x1, y1 });
        puff(x0, y0, 10, ct0, 0.024, span * 0.04, 'poof');
        puff(x1, y1, 10, ct1 - 0.012, 0.024, span * 0.04, 'poof');
        slashArcs.push({ x0, y0, x1, y1, curve: (rand() - 0.5) * 20, t0: tStrike, dur: b * 0.18, light: shiroAttacks });
        sparkBursts.push({ x: cc.cx, y: cc.cy, z: 10, t0: tEnd - b * 0.02, dur: b * 0.25, count: 7 });
        carve(cc.strokes, tStrike, tEnd + b * 0.05, (s) => (s.cx - x0) * d.x + (s.cy - y0) * d.y);
      }
    }

    // Camera: frame the approach, then push in on the blow
    const zBase = [2.05, 2.25, 2.4][c.tier];
    const side = i % 2 ? 1 : -1;
    const yaw = side * (0.16 + 0.1 * c.tier) + Math.sin(i * 0.7) * 0.08;
    cam(t0 + b * 0.22, lerp(atkStart.x, c.cx, 0.6), lerp(atkStart.y, c.cy, 0.6), zBase - 0.3, 0.43 - 0.03 * c.tier, yaw);
    cam(beatHit.t, beatHit.x, beatHit.y, zBase + 0.1, 0.36 - 0.03 * c.tier, yaw * 1.15);
  }

  /* ── Climax: charge → final clash → centre carved → smoke cover ── */
  const climaxStrokes = [];
  for (const c of climaxClusters) climaxStrokes.push(...c.strokes);
  for (const c of cloneQueue) climaxStrokes.push(...c.strokes); // safety: leftover clone damage

  const cT0 = 0.702;
  const charge0 = 0.714;
  const dashT = 0.748;
  const cHit = 0.762;
  const cEnd = 0.8;
  const sL = { x: icx - span * 0.24, y: icy + 10 };
  const sR = { x: icx + span * 0.24, y: icy - 10 };
  travel(shiroKeys, shiroPos, cT0, sL.x, sL.y, 0, 1, 'stance', 'focus');
  travel(kuroKeys, kuroPos, cT0, sR.x, sR.y, 0, -1, 'stance', 'focus');
  key(shiroKeys, charge0, sL.x, sL.y, 0, 1, 'crouch', 'strike');
  key(kuroKeys, charge0, sR.x, sR.y, 0, -1, 'crouch', 'strike');
  key(shiroKeys, dashT, sL.x - 6, sL.y, 0, 1, 'windup', 'strike');
  key(kuroKeys, dashT, sR.x + 6, sR.y, 0, -1, 'windup', 'strike');
  key(shiroKeys, cHit, icx - 10, icy, 10, 1, 'dash', 'strike', 'snap');
  key(kuroKeys, cHit, icx + 10, icy, 10, -1, 'dash', 'strike', 'snap');
  const restL = { x: icx - span * 0.28, y: icy + span * 0.06 };
  const restR = { x: icx + span * 0.28, y: icy - span * 0.06 };
  key(shiroKeys, cHit + 0.016, restL.x, restL.y, span * 0.04, 1, 'hit', 'hit', 'snap');
  key(kuroKeys, cHit + 0.016, restR.x, restR.y, span * 0.04, -1, 'hit', 'hit', 'snap');
  key(shiroKeys, cEnd, restL.x, restL.y, 0, 1, 'skid', 'dizzy', 'in');
  key(kuroKeys, cEnd, restR.x, restR.y, 0, -1, 'skid', 'dizzy', 'in');

  puff(sL.x, sL.y, 1, dashT, 0.03, span * 0.035, 'dust');
  puff(sR.x, sR.y, 1, dashT, 0.03, span * 0.035, 'dust');
  slashArcs.push({ x0: sL.x, y0: sL.y, x1: icx + span * 0.14, y1: icy - 12, curve: -26, t0: dashT + 0.004, dur: 0.02, light: true });
  slashArcs.push({ x0: sR.x, y0: sR.y, x1: icx - span * 0.14, y1: icy + 12, curve: 26, t0: dashT + 0.005, dur: 0.02, light: false });
  // Impact frames are handled by the climax sequence itself, not the generic flash
  addHit(cHit, icx, icy, 1, 0.25, 'climax');
  sparkBursts.push({ x: icx, y: icy, z: 16, t0: cHit, dur: 0.04, count: 24 });
  rings.push({ x: icx, y: icy, t0: cHit, dur: 0.05, maxR: span * 0.48 });
  rings.push({ x: icx, y: icy, t0: cHit + 0.006, dur: 0.05, maxR: span * 0.34 });
  rings.push({ x: icx, y: icy, t0: cHit + 0.012, dur: 0.045, maxR: span * 0.2 });
  carve(climaxStrokes, cHit, cHit + 0.032, (s) => Math.hypot(s.cx - icx, s.cy - icy));

  // Solid smoke cover: a dense core, a ring rolled outward by the shockwave, and an
  // outer bank — together they blanket most of the arena, then clear during the crane.
  const ax = w * 0.5;
  const ay = h * 0.5;
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * TAU + rand() * 0.5;
    const d = rand() * 0.14;
    puff(icx + Math.cos(a) * ax * d, icy + Math.sin(a) * ay * d, 8 + rand() * 16,
      cHit + 0.002 + rand() * 0.006, 0.12 + rand() * 0.035, span * (0.13 + rand() * 0.05), 'cloud',
      Math.cos(a) * span * 0.08, Math.sin(a) * span * 0.08);
  }
  for (let k = 0; k < 16; k++) {
    const a = (k / 16) * TAU + rand() * 0.3;
    const reach = 0.42 + rand() * 0.28;
    puff(icx + Math.cos(a) * ax * 0.12, icy + Math.sin(a) * ay * 0.12, 4 + rand() * 10,
      cHit + 0.003 + rand() * 0.006, 0.12 + rand() * 0.04, span * (0.1 + rand() * 0.05), 'cloud',
      Math.cos(a) * ax * reach, Math.sin(a) * ay * reach);
  }
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * TAU + rand() * 0.6;
    const d = 0.6 + rand() * 0.3;
    puff(icx + Math.cos(a) * ax * d, icy + Math.sin(a) * ay * d, 2 + rand() * 8,
      cHit + 0.01 + rand() * 0.01, 0.1 + rand() * 0.035, span * (0.11 + rand() * 0.06), 'cloud',
      Math.cos(a) * span * 0.06, Math.sin(a) * span * 0.06);
  }

  // Shockwave debris: hard-edged cubes flung out of the crater (simulated in real seconds)
  const debris = [];
  for (let k = 0; k < 30; k++) {
    debris.push({
      a: rand() * TAU,
      speed: span * (0.35 + rand() * 0.75),
      vz: span * (0.35 + rand() * 0.7),
      size: 3.5 + rand() * 6.5,
      rot: rand() * TAU,
      spin: (rand() - 0.5) * 22
    });
  }

  const poofT = 0.845;
  key(shiroKeys, poofT, restL.x, restL.y, 0, 1, 'dizzy', 'dizzy');
  key(kuroKeys, poofT, restR.x, restR.y, 0, -1, 'dizzy', 'dizzy');
  puff(restL.x, restL.y, 12, poofT - 0.004, 0.03, span * 0.06, 'poof');
  puff(restR.x, restR.y, 12, poofT - 0.004, 0.03, span * 0.06, 'poof');

  cam(cT0, icx, icy, 1.65, 0.5, 0.0);
  cam(charge0, icx, icy, 1.95, 0.36, 0.28);
  cam(dashT, icx, icy, 2.45, 0.28, 0.36);
  cam(cHit, icx, icy, 2.7, 0.3, 0.32, true);
  cam(cEnd, icx, icy, 1.9, 0.38, 0.2);
  cam(0.835, icx, icy, 1.45, 0.5, 0.1);
  cam(0.96, icx, icy, 1.0, HALF_PI, 0, true);
  cam(1.0, icx, icy, 1.0, HALF_PI, 0, true);

  /* ── Finalise ── */
  const byT = (a, b) => a.t - b.t;
  shiroKeys.sort(byT);
  kuroKeys.sort(byT);
  camKeys.sort(byT);
  scars.sort((a, b) => a.t0 - b.t0);
  hits.sort(byT);

  // Hit-stop time warp: each hold freezes action time while real time runs on
  let cum = 0;
  for (const hh of hits) {
    hh.cumBefore = cum;
    cum += hh.hold;
  }
  const H = cum;
  for (const hh of hits) hh.r = (hh.t + hh.cumBefore) / (1 + H);

  return {
    w, h, scars, shiroKeys, kuroKeys, cloneActors, slashArcs, projectiles, smokePuffs,
    sparkBursts, rings, hits, camKeys, poofT,
    warp: { H },
    charge: { t0: charge0, t1: cHit, x: icx, y: icy },
    climaxFx: { implodeT0: 0.735, hit: hits.find((hh) => hh.climax), x: icx, y: icy, span, debris }
  };
}

/* ───────────────────────── Timeline Sampling ───────────────────────── */

/** Real time r ∈ [0,1] → action time, holding still during each hit-stop. */
function realToAction(plan, r) {
  const R = r * (1 + plan.warp.H);
  let cum = 0;
  for (const hh of plan.hits) {
    if (R < hh.t + cum) break;
    if (R < hh.t + cum + hh.hold) return { a: hh.t, frozen: true };
    cum += hh.hold;
  }
  return { a: Math.min(1, R - cum), frozen: false };
}

const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 4);

function sampleNinjaTrack(keys, t) {
  if (keys.length === 0) return null;
  if (t <= keys[0].t) return { ...keys[0], vx: 0, vy: 0, f: 0 };
  const last = keys[keys.length - 1];
  if (t >= last.t) return { ...last, vx: 0, vy: 0, f: 1 };

  let lo = 0;
  let hi = keys.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  const span = Math.max(1e-5, b.t - a.t);
  const f = clamp((t - a.t) / span, 0, 1);

  if (b.warp) {
    if (f < 0.45) return { ...a, vx: 0, vy: 0, f };
    return { ...b, z: lerp(b.z, 0, (f - 0.45) / 0.55), vx: 0, vy: 0, f };
  }

  const ease = b.ease;
  const ef = ease === 'snap' ? easeOutQuart(f) : ease === 'in' ? f * f * f : smoothstep(0, 1, f);
  const switchAt = ease === 'snap' || ease === 'in' ? 0.04 : 0.5;
  const arc = b.pose === 'flip' && ease === 'smooth' ? Math.sin(f * Math.PI) * 14 : 0;
  const k = f < switchAt ? a : b;
  return {
    x: lerp(a.x, b.x, ef),
    y: lerp(a.y, b.y, ef),
    z: lerp(a.z, b.z, ef) + arc,
    vx: (b.x - a.x) / span,
    vy: (b.y - a.y) / span,
    pose: k.pose,
    expr: k.expr,
    facing: k.facing,
    f
  };
}

/** C1-continuous Hermite camera spline — no stop-and-go easing at every key. */
function sampleCamera(camKeys, t, drama) {
  const n = camKeys.length;
  let raw;
  if (t <= camKeys[0].t) raw = camKeys[0];
  else if (t >= camKeys[n - 1].t) raw = camKeys[n - 1];
  else {
    let lo = 0;
    let hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (camKeys[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const a = camKeys[lo];
    const b = camKeys[hi];
    const dt = Math.max(1e-5, b.t - a.t);
    const f = clamp((t - a.t) / dt, 0, 1);
    const tangent = (i, prop) => {
      const k = camKeys[i];
      if (k.still || i === 0 || i === n - 1) return 0;
      const p0 = camKeys[i - 1];
      const p1 = camKeys[i + 1];
      return (p1[prop] - p0[prop]) / Math.max(1e-5, p1.t - p0.t);
    };
    const f2 = f * f;
    const f3 = f2 * f;
    const h00 = 2 * f3 - 3 * f2 + 1;
    const h10 = f3 - 2 * f2 + f;
    const h01 = -2 * f3 + 3 * f2;
    const h11 = f3 - f2;
    const herm = (prop) => h00 * a[prop] + h10 * dt * tangent(lo, prop) + h01 * b[prop] + h11 * dt * tangent(hi, prop);
    raw = { x: herm('x'), y: herm('y'), zoom: herm('zoom'), pitch: herm('pitch'), yaw: herm('yaw') };
  }

  const rawPitch = clamp(raw.pitch, 0.2, HALF_PI);
  const rawZoom = Math.max(0.9, raw.zoom);
  return {
    x: raw.x,
    y: raw.y,
    pitch: lerp(HALF_PI - (HALF_PI - rawPitch) * 0.45, rawPitch, drama),
    yaw: raw.yaw * (0.25 + 0.75 * drama),
    zoom: lerp(1 + (rawZoom - 1) * 0.4, rawZoom, drama)
  };
}

/* ───────────────────────── Engine & Renderer ───────────────────────── */

const SQUASH = {
  crouch: [1.12, 0.86],
  windup: [1.16, 0.82],
  dash: [1.16, 0.9],
  slam: [1.24, 0.78],
  leap: [0.88, 1.14],
  flip: [0.94, 1.06],
  skid: [1.08, 0.92],
  hit: [0.9, 1.08]
};
const LEAN = { dash: 0.36, crouch: 0.2, windup: -0.14, skid: -0.28, hit: -0.35, slam: 0.25, throw: 0.15 };
const SWING = { dash: -0.45, slam: -0.6, parry: -1.15, windup: 2.1, throw: -0.25, crouch: 0.9 };
const LEG_SPREAD = { dash: 8, crouch: 7, windup: 8, skid: 9, slam: 9 };

class NinjaBattleEngine {
  constructor() {
    this.width = 800;
    this.height = 800;
    this.artImage = null;
    this._artCanvas = null;
    this.plan = null;
    this.clones = false;
  }

  artCanvas() {
    if (!this._artCanvas && this.artImage) {
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = this.height;
      const g = c.getContext('2d');
      g.fillStyle = PAPER;
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(this.artImage, 0, 0, c.width, c.height);
      this._artCanvas = c;
    }
    return this._artCanvas;
  }

  render(ctx, time, duration) {
    const canvas = ctx.canvas;
    const cssW = canvas.width;
    const cssH = canvas.height;
    const u = Math.max(1, Math.min(cssW, cssH) / 650);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.setLineDash([]);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, cssW, cssH);

    const total = Math.max(duration, 1e-6);
    const r = clamp(time / total, 0, 1);

    if (r >= 1 || !this.plan) {
      const art = this.artCanvas();
      if (art) ctx.drawImage(art, 0, 0, cssW, cssH);
      return;
    }

    const plan = this.plan;
    const { a: p, frozen } = realToAction(plan, r);
    const tSec = r * total;
    const aSec = p * total;
    const stretch = 1 + plan.warp.H;
    const drama = options.cameraDrama;
    const cam = sampleCamera(plan.camKeys, p, drama);
    const cfx = this.climaxState(plan, p, tSec, total, stretch);

    // ── Hit juice (all in real time so it keeps moving during hit-stop) ──
    let punch = 0;
    let fx = 0;
    let fy = 0;
    let fw = 0;
    let flash = false;
    const shakes = [];
    const lineHits = [];
    const stars = [];
    for (const hh of plan.hits) {
      let dtS = tSec - hh.r * total;
      if (dtS < 0) break;
      let holdS = (hh.hold / stretch) * total;
      if (hh.climax) {
        // Dead-still freeze first; the hit's shake/punch/lines fire at detonation
        dtS -= holdS;
        holdS = 0;
        if (dtS < 0) continue;
      }
      if (dtS > 1.6) continue;
      const after = Math.max(0, dtS - holdS);
      const env = (1 - Math.exp(-dtS * 40)) * Math.exp(-after * 3.2);
      if (env > 0.002) {
        punch += hh.punch * env;
        fx += hh.x * hh.punch * env;
        fy += hh.y * hh.punch * env;
        fw += hh.punch * env;
      }
      if (after < 0.45) shakes.push({ hh, dtS, amp: hh.power * Math.exp(-after * 9) });
      if (hh.flash && dtS < FLASH_SEC) flash = true;
      if (hh.lines && after < 0.14) lineHits.push({ hh, k: after / 0.14 });
      if (after < 0.05 && !hh.climax) stars.push({ hh, dtS, holdS, after });
    }
    if (fw > 0) {
      const pull = clamp(fw * 1.6, 0, 0.45);
      cam.x = lerp(cam.x, fx / fw, pull);
      cam.y = lerp(cam.y, fy / fw, pull);
    }
    cam.zoom *= 1 + clamp(punch, 0, 0.6) * (0.35 + 0.65 * drama);
    // Implosion: the frame pinches in on the collision point
    if (cfx) {
      cam.zoom *= 1 + 0.32 * cfx.dolly * (0.4 + 0.6 * drama);
      cam.x = lerp(cam.x, cfx.x, cfx.dolly * 0.6);
      cam.y = lerp(cam.y, cfx.y, cfx.dolly * 0.6);
    }

    const inverted = options.impactFrames && (flash || cfx?.impact === 'invert');
    const bgColor = inverted ? INK : PAPER;
    const fgColor = inverted ? PAPER : INK;
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, cssW, cssH);

    const fitScale = Math.min(cssW / this.width, cssH / this.height);
    // Dolly-zoom: camera distance collapses while zoom holds the subject → fisheye warp
    const D = Math.max(this.width, this.height) * 1.55 * (1 - (cfx ? cfx.dolly * 0.55 * (0.4 + 0.6 * drama) : 0));
    const near = D * 0.1;
    const cosY = Math.cos(cam.yaw);
    const sinY = Math.sin(cam.yaw);
    const cosP = Math.cos(cam.pitch);
    const sinP = Math.sin(cam.pitch);

    // Directional shake: oscillates along the blow's screen direction
    let shakeX = 0;
    let shakeY = 0;
    const shakeGain = Math.max(0.2, drama) * 15 * u;
    for (const s of shakes) {
      let sdx = 0;
      let sdy = 1;
      if (!s.hh.vertical) {
        sdx = s.hh.dx * cosY - s.hh.dy * sinY;
        sdy = (s.hh.dx * sinY + s.hh.dy * cosY) * sinP;
        const l = Math.hypot(sdx, sdy);
        if (l < 0.2) { sdx = 1; sdy = 0; } else { sdx /= l; sdy /= l; }
      }
      const amp = s.amp * shakeGain;
      const main = Math.sin(s.dtS * TAU * 23 + s.hh.t * 91) * amp;
      const cross = Math.sin(s.dtS * TAU * 37 + s.hh.t * 53) * amp * 0.28;
      shakeX += sdx * main - sdy * cross;
      shakeY += sdy * main + sdx * cross;
    }

    const cx = cssW * 0.5 + shakeX;
    const cy = cssH * 0.5 + shakeY;
    const project = (wx, wy, wz = 0) => {
      const dx = wx - cam.x;
      const dy = wy - cam.y;
      const rx = dx * cosY - dy * sinY;
      const ry = dx * sinY + dy * cosY;
      const Z = D - ry * cosP - wz * sinP;
      if (Z < near) return null;
      const persp = D / Z;
      return {
        x: cx + rx * persp * fitScale * cam.zoom,
        y: cy + (ry * sinP - wz * cosP) * persp * fitScale * cam.zoom,
        s: persp * fitScale * cam.zoom
      };
    };

    // Climax impact frame: no shading, no terrain — stark ink silhouettes only
    if (cfx?.impact === 'silhouette') {
      this.drawSilhouetteFrame(ctx, project, plan, p, aSec, tSec, cosP, cssW, cssH, u, cfx);
      return;
    }

    const gridAlpha = (1 - smoothstep(0.76, 0.92, p)) * 0.06 * (1 - sinP * 0.7);
    if (gridAlpha > 0.005) this.drawGroundGrid(ctx, project, u, fgColor, gridAlpha);

    // 1. Ground scars — settled scars sit back in grey so the fighters read on top;
    //    fresh cuts flash full ink, and everything darkens as the camera cranes up.
    const artFade = smoothstep(0.935, 0.995, p);
    const settled = lerp(0.4, 1, smoothstep(0.8, 0.93, p));
    const scarAlpha = 1 - artFade * 0.65;
    if (scarAlpha > 0.01) {
      this.drawGroundScars(ctx, project, plan.scars, p, fitScale, cam.zoom, fgColor, settled * scarAlpha, scarAlpha);
    }
    if (artFade > 0.005) {
      const art = this.artCanvas();
      if (art) {
        ctx.save();
        ctx.globalAlpha = artFade;
        ctx.drawImage(art, 0, 0, cssW, cssH);
        ctx.restore();
      }
    }

    // 2. Ground-level effects: shockwaves & kicked-up dust
    this.drawRings(ctx, project, plan.rings, p, u, fgColor);
    this.drawSmoke(ctx, project, plan.smokePuffs, p, u, bgColor, fgColor, inverted, (k) => k === 'dust');

    // 3. Slashes & shuriken
    this.drawSlashArcs(ctx, project, plan.slashArcs, p, u, bgColor, fgColor);
    this.drawProjectiles(ctx, project, plan.projectiles, p, u, bgColor, fgColor);

    // 4. Fighters
    const actors = [];
    if (p < plan.poofT) {
      for (const [keys, isShiro] of [[plan.shiroKeys, true], [plan.kuroKeys, false]]) {
        const s = sampleNinjaTrack(keys, p);
        if (!s) continue;
        const ghosts = [];
        if (s.pose === 'dash' && Math.hypot(s.vx, s.vy) > 1200) {
          for (let k = 1; k <= 3; k++) {
            const g = sampleNinjaTrack(keys, p - k * 0.0016);
            if (g) ghosts.push({ ...g, pose: 'dash', facing: s.facing, isShiro, alpha: 0.26 - k * 0.07 });
          }
        }
        actors.push({ ...s, isShiro, isClone: false, ghosts, shaking: frozen && s.expr === 'hit' });
      }
    }
    for (const cl of plan.cloneActors) {
      if (p < cl.t0 || p > cl.t1) continue;
      const facing = cl.x1 >= cl.x0 ? 1 : -1;
      let x = cl.x0;
      let y = cl.y0;
      let pose = 'windup';
      let vx = 0;
      let vy = 0;
      if (p >= cl.tEnd) {
        x = cl.x1; y = cl.y1; pose = 'skid';
      } else if (p >= cl.tStrike) {
        const f = easeOutQuart((p - cl.tStrike) / (cl.tEnd - cl.tStrike));
        x = lerp(cl.x0, cl.x1, f);
        y = lerp(cl.y0, cl.y1, f);
        pose = 'dash';
        vx = (cl.x1 - cl.x0) / Math.max(1e-4, cl.tEnd - cl.tStrike);
        vy = (cl.y1 - cl.y0) / Math.max(1e-4, cl.tEnd - cl.tStrike);
      }
      actors.push({ x, y, z: 0, vx, vy, pose, expr: 'strike', facing, isShiro: cl.isShiro, isClone: true, ghosts: [] });
    }

    const uprightScale = clamp(Math.max(0.55, cosP * 1.15), 0.55, 1);
    actors
      .map((a) => ({ a, shadow: project(a.x, a.y, 0), body: project(a.x, a.y, a.z) }))
      .filter((item) => item.body !== null)
      .sort((A, B) => A.body.y - B.body.y)
      .forEach(({ a, shadow, body }) => {
        if (shadow) this.drawShadow(ctx, shadow, a.z, fgColor, a.isClone ? 0.16 : 0.25);
        for (const g of a.ghosts) {
          const gp = project(g.x, g.y, g.z);
          if (!gp) continue;
          ctx.save();
          ctx.globalAlpha = g.alpha;
          this.drawNinja(ctx, gp, g, aSec, tSec, uprightScale, bgColor, fgColor, 'body');
          ctx.restore();
        }
        ctx.save();
        if (a.isClone) ctx.globalAlpha = 0.82;
        this.drawNinja(ctx, body, a, aSec, tSec, uprightScale, bgColor, fgColor, 'halo');
        this.drawNinja(ctx, body, a, aSec, tSec, uprightScale, bgColor, fgColor, 'body');
        ctx.restore();
      });

    // 5. Sparks, then solid smoke clouds & poofs over the action
    this.drawSparkBursts(ctx, project, plan.sparkBursts, p, u, fgColor);
    this.drawSmoke(ctx, project, plan.smokePuffs, p, u, bgColor, fgColor, inverted, (k) => k !== 'dust');

    // 6. Focus lines: climax charge converges on centre; major hits snap to the impact
    const ch = plan.charge;
    if (p >= ch.t0 && p < ch.t1) {
      const prog = smoothstep(ch.t0, ch.t1, p);
      const cpt = project(ch.x, ch.y, 10);
      if (cpt) {
        const minSide = Math.min(cssW, cssH);
        this.drawFocusLines(ctx, cpt.x, cpt.y, cssW, cssH, u, 0.25 + 0.55 * prog,
          minSide * lerp(0.5, 0.2, prog), Math.floor(tSec * 20), fgColor);
      }
    }
    for (const { hh, k } of lineHits) {
      const ipt = project(hh.x, hh.y, 10);
      if (!ipt) continue;
      const minSide = Math.min(cssW, cssH);
      this.drawFocusLines(ctx, ipt.x, ipt.y, cssW, cssH, u, (1 - k) * Math.min(1, hh.power),
        minSide * (0.13 + 0.12 * k) * (0.8 + 0.3 * hh.star), Math.floor(tSec * 24) + Math.floor(hh.t * 1e4), fgColor);
    }
    for (const st of stars) {
      const ipt = project(st.hh.x, st.hh.y, 10);
      if (!ipt) continue;
      const grow = st.dtS < st.holdS ? lerp(0.7, 1, smoothstep(0, Math.max(0.01, st.holdS), st.dtS)) : 1 - st.after / 0.05;
      this.drawImpactStar(ctx, ipt.x, ipt.y, st.hh.star * 22 * ipt.s * grow, st.hh.t * 40, u, bgColor, fgColor);
    }

    // Climax: implosion streaks → (freeze) → jagged ink on impact frames → detonation
    let cpt = null;
    if (cfx) {
      cpt = project(cfx.x, cfx.y, 10);
      if (cpt && cfx.dtC < 0 && cfx.implode > 0.01) {
        this.drawImplosion(ctx, project, cpt, cfx, tSec, cssW, cssH, u, fgColor);
      }
      if (cpt && cfx.impact === 'invert') {
        this.drawJaggedRays(ctx, cpt.x, cpt.y, cssW, cssH, u, Math.floor(cfx.dtC * 60), fgColor);
      }
      if (cfx.det >= 0 && cfx.det < 1.6) {
        this.drawDebris(ctx, project, cfx, u, bgColor, fgColor);
        if (cpt && cfx.det < 0.42) this.drawScreenShockwave(ctx, cpt.x, cpt.y, cfx.det / 0.42, cssW, cssH, u, bgColor, fgColor);
      }
    }

    // 7. Soft manga vignette during tight duel framing
    const vigAlpha = (1 - smoothstep(0.78, 0.93, p)) * 0.3 * drama;
    if (vigAlpha > 0.01 && !inverted) {
      const grad = ctx.createRadialGradient(
        cssW * 0.5, cssH * 0.5, Math.min(cssW, cssH) * 0.3,
        cssW * 0.5, cssH * 0.5, Math.hypot(cssW * 0.5, cssH * 0.5)
      );
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(1, `rgba(255,255,255,${vigAlpha})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, cssW, cssH);
    }

    if (cfx) {
      // Contrast drain: the frame washes toward flat grey as energy compresses,
      // so the stark detonation snaps back twice as hard.
      if (cfx.wash > 0.005 && !inverted) {
        ctx.save();
        ctx.globalAlpha = cfx.wash;
        ctx.fillStyle = '#8f8f8f';
        ctx.fillRect(0, 0, cssW, cssH);
        ctx.restore();
      }
      // Shockwave slams the lens: radial zoom blur + RGB split growing toward the edges
      if (cpt && cfx.det >= 0 && cfx.det < 0.5) {
        const k = Math.pow(1 - cfx.det / 0.5, 2) * (0.45 + 0.55 * drama);
        this.applyLensFx(ctx, cssW, cssH, cpt.x, cpt.y, k);
      }
    }
  }

  /**
   * Climax phase from real time. Returns null outside the climax.
   *   dtC < 0         : implosion (action time pulls toward the hit)
   *   0 ≤ dtC < hold  : dead-still freeze; impact frames flash at the tail of the hold
   *   det ≥ 0         : detonation, seconds since the freeze released
   */
  climaxState(plan, p, tSec, total, stretch) {
    const fx = plan.climaxFx;
    const hh = fx?.hit;
    if (!hh || p < fx.implodeT0) return null;
    const holdS = (hh.hold / stretch) * total;
    const dtC = tSec - hh.r * total;
    if (dtC > 2) return null;
    const state = { x: fx.x, y: fx.y, span: fx.span, debris: fx.debris, dtC, holdS, implode: 1, impact: null, det: -1, dolly: 0, wash: 0 };
    if (dtC < 0) {
      state.implode = smoothstep(fx.implodeT0, hh.t, p);
      state.dolly = state.implode * state.implode;
      state.wash = 0.42 * state.implode * state.implode;
    } else if (dtC < holdS) {
      state.dolly = 1;
      state.wash = 0.42;
      const ifStart = Math.max(0, holdS - 2 * IMPACT_FRAME_SEC);
      if (options.impactFrames && dtC >= ifStart) {
        state.impact = ['invert', 'silhouette'][Math.min(1, Math.floor((dtC - ifStart) / IMPACT_FRAME_SEC))];
      }
    } else {
      state.det = dtC - holdS;
      state.dolly = 1 - easeOutCubic(Math.min(1, state.det / 0.3));
    }
    return state;
  }

  drawSilhouetteFrame(ctx, project, plan, p, aSec, tSec, cosP, W, H, u, cfx) {
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, W, H);
    const cpt = project(cfx.x, cfx.y, 10);
    if (cpt) this.drawJaggedRays(ctx, cpt.x, cpt.y, W, H, u, 7, INK);
    const uprightScale = clamp(Math.max(0.55, cosP * 1.15), 0.55, 1);
    for (const [keys, isShiro] of [[plan.shiroKeys, true], [plan.kuroKeys, false]]) {
      const s = sampleNinjaTrack(keys, p);
      const pt = s && project(s.x, s.y, s.z);
      // 'halo' mode with ink for both colours = a solid black silhouette
      if (pt) this.drawNinja(ctx, pt, { ...s, isShiro }, aSec, tSec, uprightScale, INK, INK, 'halo');
    }
    if (cpt) this.drawImpactStar(ctx, cpt.x, cpt.y, 60 * cpt.s, 1.3, u, INK, INK);
  }

  drawImplosion(ctx, project, cpt, cfx, tSec, W, H, u, color) {
    const k = cfx.implode;
    const maxR = Math.hypot(W, H) * 0.62;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    // Particles & light streaks sucked toward the collision point
    for (let i = 0; i < 46; i++) {
      const h1 = hash01(i, 3.1);
      const h2 = hash01(i, 7.7);
      const phase = (tSec * (1.4 + h2 * 1.6) + h1) % 1;
      const r0 = maxR * Math.pow(1 - phase, 1.6) * (0.35 + 0.65 * (1 - k * 0.5));
      if (r0 < 8 * u) continue;
      const len = (10 + 50 * phase * k) * u;
      const a = h1 * TAU + h2 * 0.3;
      ctx.globalAlpha = Math.min(1, phase * 2.5) * (0.3 + 0.7 * k);
      ctx.lineWidth = (0.8 + h2 * 2.2) * u;
      ctx.beginPath();
      ctx.moveTo(cpt.x + Math.cos(a) * r0, cpt.y + Math.sin(a) * r0);
      ctx.lineTo(cpt.x + Math.cos(a) * (r0 + len), cpt.y + Math.sin(a) * (r0 + len));
      ctx.stroke();
    }
    // Ground ring contracting into the impact
    const R = cfx.span * 0.55 * (1 - k);
    if (R > 2) {
      ctx.globalAlpha = 0.35 + 0.5 * k;
      ctx.lineWidth = (1 + 3 * k) * u;
      ctx.beginPath();
      for (let i = 0; i <= 40; i++) {
        const a = (i / 40) * TAU;
        const q = project(cfx.x + Math.cos(a) * R, cfx.y + Math.sin(a) * R, 0);
        if (!q) continue;
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Jagged ink lightning radiating from the impact (impact frames only). */
  drawJaggedRays(ctx, fx, fy, W, H, u, seed, color) {
    const rMax = Math.hypot(W, H);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
    for (let i = 0; i < 16; i++) {
      const base = ((i + hash01(i, seed) * 0.6) / 16) * TAU;
      ctx.lineWidth = (2 + hash01(i + 5, seed) * 6) * u;
      ctx.beginPath();
      let r = 18 * u + hash01(i + 9, seed) * 30 * u;
      ctx.moveTo(fx + Math.cos(base) * r, fy + Math.sin(base) * r);
      let k = 0;
      while (r < rMax) {
        r += (24 + hash01(i * 7 + k, seed) * 46) * u;
        const a = base + (hash01(i * 13 + k, seed + 1) - 0.5) * 0.22;
        ctx.lineTo(fx + Math.cos(a) * r, fy + Math.sin(a) * r);
        k++;
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Double-line manga shockwave sweeping past the frame edge. */
  drawScreenShockwave(ctx, fx, fy, k, W, H, u, bgColor, fgColor) {
    const R = easeOutCubic(k) * Math.hypot(W, H) * 1.15;
    const th = (1 - k) * 26 * u + 2 * u;
    ctx.save();
    ctx.globalAlpha = 1 - k * k;
    ctx.beginPath();
    ctx.arc(fx, fy, Math.max(1, R), 0, TAU);
    ctx.lineWidth = th;
    ctx.strokeStyle = fgColor;
    ctx.stroke();
    ctx.lineWidth = th * 0.38;
    ctx.strokeStyle = bgColor;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(fx, fy, Math.max(1, R * 0.82), 0, TAU);
    ctx.lineWidth = th * 0.3;
    ctx.strokeStyle = fgColor;
    ctx.stroke();
    ctx.restore();
  }

  /** Hard-edged three-tone debris cubes on ballistic arcs out of the crater. */
  drawDebris(ctx, project, cfx, u, bgColor, fgColor) {
    const g = cfx.span * 2.6;
    const tt = cfx.det;
    ctx.save();
    ctx.lineJoin = 'round';
    for (const d of cfx.debris) {
      const tl = (2 * d.vz) / g;
      let z = 0;
      let dist;
      if (tt < tl) {
        z = d.vz * tt - 0.5 * g * tt * tt;
        dist = d.speed * tt;
      } else {
        dist = d.speed * (tl + 0.12 * (1 - Math.exp(-(tt - tl) * 8)));
      }
      const alpha = 1 - smoothstep(tl + 0.2, tl + 0.55, tt);
      if (alpha <= 0.01) continue;
      const pt = project(cfx.x + Math.cos(d.a) * dist, cfx.y + Math.sin(d.a) * dist, z + 8);
      if (!pt) continue;
      const sz = d.size * pt.s;
      if (sz < 1) continue;
      const rot = d.rot + d.spin * Math.min(tt, tl);
      const v = [];
      for (let i = 0; i < 6; i++) {
        const a = rot + (i / 6) * TAU;
        v.push(pt.x + Math.cos(a) * sz, pt.y + Math.sin(a) * sz);
      }
      const face = (i0, i1, i2, fill) => {
        ctx.beginPath();
        ctx.moveTo(pt.x, pt.y);
        ctx.lineTo(v[i0 * 2], v[i0 * 2 + 1]);
        ctx.lineTo(v[i1 * 2], v[i1 * 2 + 1]);
        ctx.lineTo(v[i2 * 2], v[i2 * 2 + 1]);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.stroke();
      };
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = fgColor;
      ctx.lineWidth = Math.max(0.8, 1.3 * u);
      face(0, 1, 2, bgColor);
      face(2, 3, 4, SHADE_LIGHT);
      face(4, 5, 0, fgColor);
    }
    ctx.restore();
  }

  buffer(name, W, H) {
    if (typeof document === 'undefined') return null;
    this._buffers ??= {};
    let c = this._buffers[name];
    if (!c) {
      c = document.createElement('canvas');
      this._buffers[name] = c;
    }
    if (c.width !== W || c.height !== H) {
      c.width = W;
      c.height = H;
    }
    return c;
  }

  /**
   * Post-process on the finished frame: radial zoom blur centred on the impact, then
   * RGB chromatic aberration — each channel rebuilt from a copy scaled about the impact
   * (red out, blue in), so the split is zero at the centre and strongest at the edges.
   */
  applyLensFx(ctx, W, H, fx, fy, k) {
    if (k <= 0.01) return;
    const snap = this.buffer('snap', W, H);
    const chan = this.buffer('chan', W, H);
    const out = this.buffer('out', W, H);
    if (!snap || !chan || !out) return;
    const s = snap.getContext('2d');
    const c = chan.getContext('2d');
    const o = out.getContext('2d');
    const scaleAbout = (g, sc) => g.setTransform(sc, 0, 0, sc, fx * (1 - sc), fy * (1 - sc));
    const grab = () => {
      s.setTransform(1, 0, 0, 1, 0, 0);
      s.globalCompositeOperation = 'source-over';
      s.globalAlpha = 1;
      s.drawImage(ctx.canvas, 0, 0);
    };

    grab();
    ctx.save();
    for (let i = 1; i <= 6; i++) {
      scaleAbout(ctx, 1 + k * 0.05 * i);
      ctx.globalAlpha = (0.55 * k) / (i + 1);
      ctx.drawImage(snap, 0, 0);
    }
    ctx.restore();

    const ab = k * 0.024;
    if (ab < 0.002) return;
    grab();
    o.setTransform(1, 0, 0, 1, 0, 0);
    o.globalCompositeOperation = 'source-over';
    o.fillStyle = '#ffffff';
    o.fillRect(0, 0, W, H);
    for (const [mask, sc] of [['#00ffff', 1 + ab], ['#ff00ff', 1], ['#ffff00', 1 - ab]]) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = '#ffffff';
      c.fillRect(0, 0, W, H);
      scaleAbout(c, sc);
      c.drawImage(snap, 0, 0);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'screen';
      c.fillStyle = mask;
      c.fillRect(0, 0, W, H);
      o.globalCompositeOperation = 'multiply';
      o.drawImage(chan, 0, 0);
    }
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(out, 0, 0);
    ctx.restore();
  }

  drawGroundGrid(ctx, project, u, color, alpha) {
    const step = Math.max(this.width, this.height) / 10;
    const pad = step * 2;
    const path = new Path2D();
    for (let x = -pad; x <= this.width + pad; x += step) {
      const a = project(x, -pad, 0);
      const b = project(x, this.height + pad, 0);
      if (a && b) {
        path.moveTo(a.x, a.y);
        path.lineTo(b.x, b.y);
      }
    }
    for (let y = -pad; y <= this.height + pad; y += step) {
      const a = project(-pad, y, 0);
      const b = project(this.width + pad, y, 0);
      if (a && b) {
        path.moveTo(a.x, a.y);
        path.lineTo(b.x, b.y);
      }
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = u;
    ctx.stroke(path);
    ctx.restore();
  }

  drawGroundScars(ctx, project, scars, p, fitScale, zoom, color, settledAlpha, freshAlpha) {
    const paths = { thinOld: new Path2D(), boldOld: new Path2D(), thinNew: new Path2D(), boldNew: new Path2D() };
    for (let i = 0; i < scars.length; i++) {
      const s = scars[i];
      if (p < s.t0) break;
      const frac = s.t1 <= s.t0 ? 1 : clamp((p - s.t0) / (s.t1 - s.t0), 0, 1);
      const pts = s.pts;
      const count = pts.length / 2;
      const limit = Math.min(count, Math.max(2, Math.ceil(count * frac)));
      const fresh = p < s.t1 + FRESH_SCAR;
      const bold = s.kind === 'scorch';
      const target = paths[(bold ? 'bold' : 'thin') + (fresh ? 'New' : 'Old')];
      const p0 = project(pts[0], pts[1], 0);
      if (!p0) continue;
      target.moveTo(p0.x, p0.y);
      for (let k = 1; k < limit; k++) {
        const pk = project(pts[k * 2], pts[k * 2 + 1], 0);
        if (pk) target.lineTo(pk.x, pk.y);
      }
    }
    const zw = fitScale * Math.pow(zoom, 0.72);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = settledAlpha;
    ctx.lineWidth = Math.max(1, 1.5 * zw);
    ctx.stroke(paths.thinOld);
    ctx.lineWidth = Math.max(1.8, 3.0 * zw);
    ctx.stroke(paths.boldOld);
    ctx.globalAlpha = freshAlpha;
    ctx.lineWidth = Math.max(1.4, 2.1 * zw);
    ctx.stroke(paths.thinNew);
    ctx.lineWidth = Math.max(2.2, 3.6 * zw);
    ctx.stroke(paths.boldNew);
    ctx.restore();
  }

  drawShadow(ctx, shadow, wz, color, baseAlpha) {
    const rx = Math.max(4, (14 - wz * 0.08) * shadow.s);
    ctx.save();
    ctx.globalAlpha = baseAlpha * clamp(1 - wz * 0.005, 0.25, 1);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(shadow.x, shadow.y, rx, rx * 0.38, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /**
   * Draws one chibi. mode 'halo' paints a fat paper-coloured silhouette (a sticker
   * outline that separates the fighter from busy terrain); 'body' paints the character.
   */
  drawNinja(ctx, pt, actor, aSec, tSec, uprightScale, bgColor, fgColor, mode) {
    const halo = mode === 'halo';
    const s = pt.s * uprightScale;
    const lineW = Math.max(1.8, 2.7 * s);
    const haloW = Math.max(2.4, 2.4 * s);
    const ink = halo ? bgColor : fgColor;
    const main = halo ? bgColor : actor.isShiro ? bgColor : fgColor;
    const trim = halo ? bgColor : actor.isShiro ? fgColor : bgColor;
    const shade = actor.isShiro ? SHADE_LIGHT : SHADE_RIM;
    const pose = actor.pose;
    const bob = pose === 'stance'
      ? Math.sin(aSec * 7.5 + (actor.isShiro ? 0 : 2)) * 1.3
      : pose === 'dizzy' ? Math.sin(aSec * 5) * 1.5 : 0;
    const lean = LEAN[pose] ?? 0.05;
    const spin = pose === 'flip' ? (actor.f || 0) * TAU * 2 : 0;
    const [sqx, sqy] = SQUASH[pose] || [1, 1];
    const jitter = actor.shaking ? Math.sin(tSec * 95) * 1.6 * s : 0;
    const lw = (halo ? lineW + haloW * 2 : lineW) / s;

    ctx.save();
    ctx.translate(pt.x + jitter, pt.y);
    ctx.scale(actor.facing * s * sqx, s * sqy);
    ctx.translate(0, -14 + bob);
    ctx.rotate(lean + spin);
    ctx.lineWidth = lw;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = ink;

    // Headband tails flutter against motion
    const speedMag = clamp(Math.hypot(actor.vx || 0, actor.vy || 0) * 0.002, 0.3, 1.8);
    const flutter = Math.sin(aSec * 11 + (actor.isShiro ? 0 : 1.7)) * 4.5 * speedMag;
    ctx.beginPath();
    ctx.moveTo(-7, -14);
    ctx.quadraticCurveTo(-18 - speedMag * 6, -18 + flutter, -26 - speedMag * 8, -11 - flutter * 0.6);
    ctx.quadraticCurveTo(-17 - speedMag * 4, -12 + flutter * 0.4, -7, -10);
    ctx.closePath();
    ctx.fillStyle = trim;
    ctx.fill();
    ctx.stroke();

    // Legs
    const legSpread = LEG_SPREAD[pose] ?? 4;
    ctx.beginPath();
    ctx.moveTo(-3, 7);
    ctx.lineTo(-legSpread - 2, 14);
    ctx.moveTo(3, 7);
    ctx.lineTo(legSpread + 2, 14);
    ctx.lineWidth = halo ? 3.8 + (haloW * 2) / s : 3.8;
    ctx.stroke();
    ctx.lineWidth = lw;

    // Torso with cel shade on the back half
    ctx.beginPath();
    ctx.roundRect(-7.5, -4, 15, 13, 5);
    ctx.fillStyle = main;
    ctx.fill();
    if (!halo) {
      ctx.save();
      ctx.clip();
      ctx.fillStyle = shade;
      ctx.fillRect(-7.5, -4, 5, 13);
      ctx.restore();
      ctx.fillStyle = trim;
      ctx.fillRect(-7, 2, 14, 3);
      ctx.beginPath();
      ctx.roundRect(-7.5, -4, 15, 13, 5);
    }
    ctx.stroke();

    // Weapon arm: katana (Shiro) or kunai (Kuro)
    ctx.save();
    ctx.translate(5, 1);
    ctx.rotate(SWING[pose] ?? 0.35);
    if (actor.isShiro) {
      ctx.beginPath();
      ctx.moveTo(2, 0);
      ctx.quadraticCurveTo(16, -3, 27, -7);
      ctx.lineTo(24, -2);
      ctx.quadraticCurveTo(14, 1, 2, 2);
      ctx.closePath();
      ctx.fillStyle = bgColor;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.fillRect(0, -3, 3, 6);
    } else {
      ctx.beginPath();
      ctx.moveTo(4, -2.2);
      ctx.lineTo(19, 0);
      ctx.lineTo(4, 2.2);
      ctx.closePath();
      ctx.fillStyle = ink;
      ctx.fill();
      if (halo) ctx.stroke();
      ctx.beginPath();
      ctx.arc(-1, 0, 2.3, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    // Head with crescent cel shade
    ctx.beginPath();
    ctx.arc(0, -11, 10.5, 0, TAU);
    ctx.fillStyle = main;
    ctx.fill();
    if (halo) {
      ctx.stroke();
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.clip();
    ctx.fillStyle = shade;
    ctx.fillRect(-12, -23, 24, 24);
    ctx.fillStyle = main;
    ctx.beginPath();
    ctx.arc(2.4, -13.2, 10, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(0, -11, 10.5, 0, TAU);
    ctx.stroke();

    // Headband + forehead plate
    ctx.fillStyle = trim;
    ctx.beginPath();
    ctx.roundRect(-10.2, -16, 20.4, 4.2, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = bgColor;
    ctx.fillRect(-3.5, -15.6, 7, 3.4);
    ctx.strokeRect(-3.5, -15.6, 7, 3.4);

    // Face mask
    ctx.fillStyle = actor.isShiro ? '#e8e8e8' : MID_INK;
    ctx.beginPath();
    ctx.arc(0, -10.5, 9.6, 0.15, Math.PI - 0.15);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Eyes
    const eyeColor = actor.isShiro ? fgColor : bgColor;
    ctx.strokeStyle = eyeColor;
    ctx.fillStyle = eyeColor;
    ctx.lineWidth = 1.7;
    if (actor.expr === 'hit') {
      ctx.beginPath();
      ctx.moveTo(-5, -12.5); ctx.lineTo(-2, -11); ctx.lineTo(-5, -9.5);
      ctx.moveTo(6, -12.5); ctx.lineTo(3, -11); ctx.lineTo(6, -9.5);
      ctx.stroke();
    } else if (actor.expr === 'dizzy') {
      ctx.beginPath();
      ctx.moveTo(-5, -12.2); ctx.lineTo(-2, -9.8);
      ctx.moveTo(-2, -12.2); ctx.lineTo(-5, -9.8);
      ctx.moveTo(2.5, -12.2); ctx.lineTo(5.5, -9.8);
      ctx.moveTo(5.5, -12.2); ctx.lineTo(2.5, -9.8);
      ctx.stroke();
    } else {
      const slant = actor.expr === 'strike' ? 0.35 : 0.12;
      for (const ex of [-2.8, 4.2]) {
        ctx.save();
        ctx.translate(ex, -11);
        ctx.rotate(ex < 0 ? slant : -slant);
        ctx.beginPath();
        ctx.ellipse(0, 0, 1.5, 2.0, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = actor.isShiro ? bgColor : fgColor;
        ctx.fillRect(-0.5, -1.2, 0.9, 0.9);
        ctx.fillStyle = eyeColor;
        ctx.restore();
      }
    }

    ctx.restore();
  }

  drawSlashArcs(ctx, project, slashArcs, p, u, bgColor, fgColor) {
    for (const s of slashArcs) {
      if (p < s.t0 || p > s.t0 + s.dur) continue;
      const f = (p - s.t0) / s.dur;
      // Snap in, then thin out and fade — reads as a fast blade trail
      const alpha = f < 0.12 ? f / 0.12 : 1 - (f - 0.12) / 0.88;
      const thick = f < 0.12 ? 1 : 1 - (f - 0.12) * 0.7;
      const mx = (s.x0 + s.x1) * 0.5;
      const my = (s.y0 + s.y1) * 0.5;
      const dx = s.x1 - s.x0;
      const dy = s.y1 - s.y0;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = (-dy / len) * s.curve;
      const ny = (dx / len) * s.curve;

      const a = project(s.x0, s.y0, 8);
      const b = project(s.x1, s.y1, 8);
      const c1 = project(mx + nx * 1.4, my + ny * 1.4, 14);
      const c2 = project(mx + nx * (1.4 - thick), my + ny * (1.4 - thick), 8);
      if (!a || !b || !c1 || !c2) continue;

      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.fillStyle = s.light ? bgColor : fgColor;
      ctx.strokeStyle = s.light ? fgColor : bgColor;
      ctx.lineWidth = 1.8 * u;
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(c1.x, c1.y, b.x, b.y);
      ctx.quadraticCurveTo(c2.x, c2.y, a.x, a.y);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  drawProjectiles(ctx, project, projectiles, p, u, bgColor, fgColor) {
    for (const pr of projectiles) {
      if (p < pr.t0 || p > pr.t1) continue;
      const f = (p - pr.t0) / (pr.t1 - pr.t0);
      const pt = project(lerp(pr.x0, pr.x1, f), lerp(pr.y0, pr.y1, f), lerp(pr.z0, pr.z1, f) + Math.sin(f * Math.PI) * 14);
      if (!pt) continue;
      const r = Math.max(4, 7.5 * pt.s);
      ctx.save();
      ctx.translate(pt.x, pt.y);
      ctx.rotate(f * TAU * 4 * pr.spinDir);
      ctx.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = i * HALF_PI;
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        ctx.lineTo(Math.cos(a + Math.PI * 0.25) * r * 0.28, Math.sin(a + Math.PI * 0.25) * r * 0.28);
      }
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = bgColor;
      ctx.lineWidth = 3 * u;
      ctx.stroke();
      ctx.fillStyle = fgColor;
      ctx.fill();
      ctx.restore();
    }
  }

  drawSparkBursts(ctx, project, bursts, p, u, fgColor) {
    ctx.save();
    ctx.strokeStyle = fgColor;
    ctx.lineCap = 'round';
    for (const b of bursts) {
      if (p < b.t0 || p > b.t0 + b.dur) continue;
      const f = (p - b.t0) / b.dur;
      const pt = project(b.x, b.y, b.z);
      if (!pt) continue;
      const ef = easeOutCubic(f);
      ctx.globalAlpha = 1 - f * f;
      ctx.lineWidth = Math.max(1, (1 - f) * 2.4 * u);
      ctx.beginPath();
      for (let i = 0; i < b.count; i++) {
        const a = (i / b.count) * TAU + b.t0 * 31 + hash01(i, b.t0) * 0.5;
        const len = 0.7 + hash01(i + 9, b.t0) * 0.6;
        const r0 = (5 + ef * 22 * len) * pt.s;
        const r1 = (12 + ef * 36 * len) * pt.s;
        ctx.moveTo(pt.x + Math.cos(a) * r0, pt.y + Math.sin(a) * r0);
        ctx.lineTo(pt.x + Math.cos(a) * r1, pt.y + Math.sin(a) * r1);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  drawRings(ctx, project, rings, p, u, fgColor) {
    ctx.save();
    ctx.strokeStyle = fgColor;
    for (const rg of rings) {
      if (p < rg.t0 || p > rg.t0 + rg.dur) continue;
      const f = (p - rg.t0) / rg.dur;
      const R = rg.maxR * easeOutCubic(f);
      ctx.globalAlpha = 1 - f;
      ctx.lineWidth = Math.max(0.6, (1 - f) * 4.2 * u);
      ctx.beginPath();
      const segs = 40;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * TAU;
        const q = project(rg.x + Math.cos(a) * R, rg.y + Math.sin(a) * R, 0);
        if (!q) continue;
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Solid cartoon smoke. All active lobes are merged into one silhouette:
   *   1. ink disks (radius + outline) → outer outline only, no internal web
   *   2. grey disks → shaded underside
   *   3. paper disks offset up-left → lit body
   * Clouds dissipate by lobes shrinking away at staggered times, never by transparency.
   */
  drawSmoke(ctx, project, puffs, p, u, bgColor, fgColor, inverted, kindFilter) {
    const circles = [];
    for (const sm of puffs) {
      if (!kindFilter(sm.kind)) continue;
      if (!options.smokeCover && sm.kind === 'cloud') continue;
      if (p < sm.t0 || p > sm.t0 + sm.dur) continue;
      const f = (p - sm.t0) / sm.dur;
      const grow = sm.kind === 'poof' ? easeOutCubic(Math.min(1, f * 2.5)) : easeOutCubic(Math.min(1, f * 3.2));
      const rise = sm.kind === 'dust' ? f * 6 : f * 22;
      const roll = sm.dx || sm.dy ? easeOutCubic(Math.min(1, f * 1.8)) : 0;
      const pt = project(sm.x + sm.dx * roll, sm.y + sm.dy * roll, sm.z + rise);
      if (!pt) continue;
      const R = sm.maxR * pt.s * (0.55 + 0.45 * grow);
      const squashY = sm.kind === 'dust' ? 0.55 : 0.8;
      const lobes = sm.kind === 'cloud' ? 7 : 5;
      for (let i = 0; i <= lobes; i++) {
        const h1 = hash01(i, sm.seed);
        const h2 = hash01(i + 17, sm.seed);
        const life = 1 - smoothstep(0.4 + 0.42 * h1, 1, f);
        if (life <= 0.02) continue;
        let lx = pt.x;
        let ly = pt.y;
        let lr = R * 0.62 * life;
        if (i < lobes) {
          const a = (i / lobes) * TAU + h2 * 0.6 + sm.seed;
          const d = R * (0.42 + 0.25 * grow + 0.22 * f);
          lx += Math.cos(a) * d;
          ly += Math.sin(a) * d * squashY;
          lr = R * (0.4 + 0.2 * h1) * life;
        }
        if (lr >= 1) circles.push(lx, ly, lr);
      }
    }
    if (circles.length === 0) return;

    const ol = Math.max(1.5, 2.1 * u);
    const fillCircles = (color, offX, offY, scale, extra) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      for (let i = 0; i < circles.length; i += 3) {
        const r = circles[i + 2];
        const x = circles[i] + offX * r;
        const y = circles[i + 1] + offY * r;
        const rr = r * scale + extra;
        ctx.moveTo(x + rr, y);
        ctx.arc(x, y, rr, 0, TAU);
      }
      ctx.fill();
    };
    ctx.save();
    ctx.globalAlpha = 1;
    fillCircles(fgColor, 0, 0, 1, ol);
    fillCircles(inverted ? '#3a3a3a' : SMOKE_SHADE, 0, 0, 1, 0);
    fillCircles(bgColor, -0.12, -0.14, 0.8, 0);
    ctx.restore();
  }

  drawImpactStar(ctx, x, y, R, rot, u, bgColor, fgColor) {
    if (R < 2) return;
    const spikes = 12;
    const star = (radius, inner) => {
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const a = rot + (i / (spikes * 2)) * TAU;
        const rr = i % 2 === 0 ? radius * (0.75 + 0.35 * hash01(i, rot)) : radius * inner;
        if (i === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
    };
    ctx.save();
    ctx.lineJoin = 'miter';
    star(R, 0.42);
    ctx.fillStyle = bgColor;
    ctx.fill();
    ctx.strokeStyle = fgColor;
    ctx.lineWidth = Math.max(1.6, 2.4 * u);
    ctx.stroke();
    star(R * 0.42, 0.45);
    ctx.fillStyle = fgColor;
    ctx.fill();
    ctx.restore();
  }

  /** Manga focus lines: tapered wedges from the frame edge toward (fx, fy). */
  drawFocusLines(ctx, fx, fy, W, H, u, strength, innerR, seed, color) {
    if (strength <= 0.02) return;
    const count = 72;
    const rMax = Math.hypot(W, H) * 1.1;
    ctx.save();
    ctx.globalAlpha = clamp(strength, 0, 1);
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const h1 = hash01(i, seed);
      const h2 = hash01(i + 31, seed);
      const h3 = hash01(i + 67, seed);
      if (h3 < 0.18) continue;
      const a = ((i + h1 * 0.8) / count) * TAU;
      const r0 = innerR * (0.9 + h2 * 0.75);
      const ow = (1 + h3 * 4.5) * u;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      ctx.moveTo(fx + ca * r0, fy + sa * r0);
      ctx.lineTo(fx + ca * rMax - sa * ow * 3, fy + sa * rMax + ca * ow * 3);
      ctx.lineTo(fx + ca * rMax + sa * ow * 3, fy + sa * rMax - ca * ow * 3);
      ctx.closePath();
    }
    ctx.fill();
    ctx.restore();
  }
}

/* ───────────────────────── Public API & Cache ───────────────────────── */

let cache = null;
const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));

export function setNinjaOptions(next) {
  Object.assign(options, next);
  // Rebaking is fast when density changes so scrubbing reflects it immediately
  if (cache && next.comboDensity !== undefined && cache.lastDensity !== options.comboDensity) {
    cache.lastDensity = options.comboDensity;
    for (const styleKey of Object.keys(STYLES)) {
      if (cache.plans[styleKey]) {
        const cfg = STYLES[styleKey];
        cache.plans[styleKey] = bakeBattleTimeline(
          cache.w, cache.h, cache.strokes, cfg.clones, options, cache.seed ^ (cfg.clones ? 0x99 : 0)
        );
      }
    }
  }
}

async function prepareSourceData(svgString, onProgress) {
  const { width, height } = svgDimensions(svgString);
  onProgress('Scouting the arena…', 0.1);
  await yieldToBrowser();
  const { map, w, h, img, url } = await rasterizeArtwork(svgString, width, height);

  onProgress('Mapping battle scars…', 0.45);
  await yieldToBrowser();
  const strokes = extractDamageStrokes(map, w, h);

  onProgress('Choreographing duel…', 0.8);
  await yieldToBrowser();
  const seed = (0x4e141a ^ strokes.length ^ (w << 8) ^ h) >>> 0;
  return { width, height, w, h, img, url, strokes, seed, plans: {}, lastDensity: options.comboDensity };
}

/**
 * Builds (or reuses) a ninja-duel reveal compatible with Lineart Studio's canvas reveal runner.
 */
export async function createNinjaReveal(svgString, style, { onProgress = () => {} } = {}) {
  const cfg = STYLES[style];
  if (!cfg) throw new Error(`Unknown ninja battle style: ${style}`);

  if (!cache || cache.svg !== svgString) {
    const built = await prepareSourceData(svgString, onProgress);
    if (cache) URL.revokeObjectURL(cache.url);
    cache = { svg: svgString, ...built };
  }

  if (!cache.plans[style]) {
    cache.plans[style] = bakeBattleTimeline(
      cache.w, cache.h, cache.strokes, cfg.clones, options, cache.seed ^ (cfg.clones ? 0x99 : 0)
    );
  }
  onProgress('Ready', 1);

  const engine = new NinjaBattleEngine();
  engine.width = cache.w;
  engine.height = cache.h;
  engine.artImage = cache.img;
  engine.clones = cfg.clones;

  return {
    width: cache.width,
    height: cache.height,
    render(ctx, time, duration) {
      engine.plan = cache.plans[style];
      engine.render(ctx, time, duration);
    },
    reset() {}
  };
}

// Exposed for headless choreography checks
export const __test = { bakeBattleTimeline, realToAction, sampleCamera, sampleNinjaTrack, NinjaBattleEngine };
