/**
 * Earthbender Reveal — a fully 3D (three.js) anime earthbending kata that raises the artwork.
 *
 * The artwork's ink is skeletonised into centre-lines and turned into jagged, faceted stone
 * segments buried under a vast open-air arena on a plateau of mesas and distant peaks. A small,
 * cel-shaded, ink-outlined earthbender (articulated rig with two-bone leg IK; flips and corkscrews
 * rotate the real 3D body about the pelvis) salutes and bows, lifts pebbles in an opening form,
 * leaps and stomps a seismic shockwave that rolls across the whole artwork, then tours the arena —
 * earth-surfing on slabs, catapulted by erupting pillars, flipping — performing bending forms
 * (rising uppercut, double-palm lift, seismic spike wave, boulder punch, horse-stance sweep,
 * whirlwind kick, rock shield) that each heave a district of the artwork out of the ground and lock
 * it into place. A giant pillar hurls the bender into a slow-motion finale flight; the super-stomp
 * landing locks everything. They salute and bow before the towering stone, and a long crane
 * rises into a top-down view that resolves into the finished artwork.
 *
 * Reveal contract (same as ink-reveals.js / fourier-reveal.js / ninja-battle.js):
 *   { width, height, render(ctx, time, duration), reset }
 * render() is a pure function of time: scrubbing and frame-exact WebM export both work.
 */

// Act timeline (action seconds, before hit-stops). Massive effort, massive payoff: nothing is rushed.
const T_ESTABLISH = 6.2; // aerial establishing swoop across the empty arena ends on the bender
const T_FORM = 11.0; // opening form: pebbles lift around the bender, then are pressed down
const T_PRESS = 14.3;
const T_JUMP = 15.6; // gathering leap
const T_STOMP = 17.0; // seismic stomp: every line breaks the surface
const T_WIDE = 18.1; // cut to the wide shot of the shockwave rolling across the arena
const T_ACT3 = 21.8; // the bending tour across the artwork
// The bending tour that follows is paced from the routes through the maze; the climax, salute,
// crane and fade are timed relative to its end (see ACT_TAIL). Typical total ≈ 83 s.
const NATURAL_ESTIMATE = 85;

const U = 2.5; // world scale: the arena is ~2.5× larger than the bender's original stage
const SPAN = 22 * U; // world units across the artwork's longer side (the bender is ~2.3 tall)
const RASTER_MAX_SIDE = 560;
const MAX_PIECES = 1700;
const WALL_H = 1.75 * U * 0.85; // stone walls tower over the bender
const PARTIAL = 0.2; // fraction of height the opening stomp raises every line to
const SHOCK_SPEED = 13; // world units / s for the stomp shockwave front
const LOCK_SPEED = 30; // world units / s for the finale's locking wave
const RAISE_SPEED = 22; // world units / s for a bending form's ripple through its district
const IMPACT_SEC = 0.04; // one impact-frame stage
const FOG_DENSITY = 0.0032;

const STYLES = {
  'earth-kata': {
    beats: 6,
    travel: ['run', 'run', 'surf', 'run', 'run', 'surf', 'run', 'launch'],
    arrive: ['slide', 'stop', 'stop', 'roll', 'slide', 'stop', 'aerial', 'slide'],
    flights: ['frontflip', 'aerial', 'corkscrew', 'backflip', 'double', 'twist'],
    techniques: ['uppercut', 'raise', 'sweep', 'boulder', 'spin', 'wave', 'wall'],
    finaleTurns: 0,
    seedMix: 0x1e
  },
  'earth-avalanche': {
    beats: 7,
    travel: ['run', 'launch', 'run', 'surf', 'run', 'run', 'launch', 'run'],
    arrive: ['aerial', 'slide', 'roll', 'stop', 'slide', 'aerial', 'roll', 'stop'],
    flights: ['corkscrew', 'double', 'aerial', 'twist', 'backflip', 'corkscrew', 'frontflip'],
    techniques: ['boulder', 'spin', 'wave', 'uppercut', 'sweep', 'raise', 'wall'],
    finaleTurns: 1,
    seedMix: 0xa7
  }
};

export function isEarthStyle(style) {
  return Object.prototype.hasOwnProperty.call(STYLES, style);
}

export const EARTH_NATURAL_DURATION = NATURAL_ESTIMATE;

export const EARTH_DEFAULTS = Object.freeze({
  beatDensity: 1.0, // 0.5..1.6 multiplier on bending forms (one per artwork district)
  cameraDrama: 0.75, // 0..1 shake and FOV punch
  wallHeight: 1.0, // 0.4..1.8 extrusion height of the stone line-art
  impactFrames: true, // inverted / radial manga flashes on heavy strikes
  debris: true // flying rock chunks and dust clouds
});

const options = { ...EARTH_DEFAULTS };

/* ───────────────────────── Small math helpers ───────────────────────── */

const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (v) => {
  const x = clamp01(v);
  return x * x * (3 - 2 * x);
};
const span = (t, a, b) => clamp01((t - a) / (b - a));
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeOutBack = (t) => {
  const x = clamp01(t);
  const c1 = 1.9;
  return 1 + (c1 + 1) * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};
const lerpAngle = (a, b, k) => {
  const d = (((b - a) % TAU) + TAU * 1.5) % TAU - Math.PI;
  return a + d * k;
};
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

let THREE = null;
let threePromise = null;
function loadThree() {
  threePromise ||= import('../../node_modules/three/build/three.module.js').then((m) => {
    THREE = m;
    return m;
  });
  return threePromise;
}

/* ───────────────────────── Artwork → stone line segments ───────────────────────── */

function svgDimensions(svgString) {
  const doc = new DOMParser().parseFromString(svgString, 'image/svg+xml');
  const svg = doc.documentElement;
  if (doc.querySelector('parsererror') || svg.localName !== 'svg') {
    throw new Error('Could not read the SVG for the earthbending animation.');
  }
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const width = Number(svg.getAttribute('width')) || (vb.length === 4 ? vb[2] : 1000);
  const height = Number(svg.getAttribute('height')) || (vb.length === 4 ? vb[3] : 1000);
  return { width, height };
}

async function rasterizeArtwork(svgString, width, height) {
  const scale = Math.min(1, RASTER_MAX_SIDE / Math.max(width, height));
  const w = Math.max(8, Math.round(width * scale));
  const h = Math.max(8, Math.round(height * scale));
  const url = URL.createObjectURL(new Blob([svgString], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('Could not rasterize the artwork for the earthbending reveal.'));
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
    const ink = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const lum = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
        ink[i] = lum < 150 ? 1 : 0;
      }
    }
    return { ink, w, h, img, url };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/** Chamfer distance (px) from each ink pixel to the nearest paper pixel. */
function distanceTransform(ink, w, h) {
  const INF = 1e9;
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = ink[i] ? INF : 0;
  const D2 = 1.4142;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], d[i - 1] + 1, d[i - w] + 1, d[i - w - 1] + D2, d[i - w + 1] + D2);
    }
  }
  for (let y = h - 2; y > 0; y--) {
    for (let x = w - 2; x > 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], d[i + 1] + 1, d[i + w] + 1, d[i + w + 1] + D2, d[i + w - 1] + D2);
    }
  }
  return d;
}

/** Zhang–Suen thinning → one-pixel centre-lines. */
function thin(ink, w, h) {
  const img = ink.slice();
  let pts = [];
  for (let i = 0; i < img.length; i++) if (img[i]) pts.push(i);
  const del = [];
  let changed = true;
  while (changed) {
    changed = false;
    for (let step = 0; step < 2; step++) {
      del.length = 0;
      for (const i of pts) {
        if (!img[i]) continue;
        const p2 = img[i - w], p3 = img[i - w + 1], p4 = img[i + 1], p5 = img[i + w + 1];
        const p6 = img[i + w], p7 = img[i + w - 1], p8 = img[i - 1], p9 = img[i - w - 1];
        const B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
        if (B < 2 || B > 6) continue;
        const A = (!p2 && p3 ? 1 : 0) + (!p3 && p4 ? 1 : 0) + (!p4 && p5 ? 1 : 0) + (!p5 && p6 ? 1 : 0) +
          (!p6 && p7 ? 1 : 0) + (!p7 && p8 ? 1 : 0) + (!p8 && p9 ? 1 : 0) + (!p9 && p2 ? 1 : 0);
        if (A !== 1) continue;
        if (step === 0 ? (p2 && p4 && p6) || (p4 && p6 && p8) : (p2 && p4 && p8) || (p2 && p6 && p8)) continue;
        del.push(i);
      }
      for (const i of del) img[i] = 0;
      if (del.length) changed = true;
    }
    pts = pts.filter((i) => img[i]);
  }
  return img;
}

function traceSkeleton(sk, w) {
  const order = [-w, 1, w, -1, -w - 1, -w + 1, w - 1, w + 1];
  const visited = new Uint8Array(sk.length);
  const lines = [];
  const degree = (i) => {
    let n = 0;
    for (const o of order) if (sk[i + o]) n++;
    return n;
  };
  const walk = (start) => {
    const pts = [start % w, (start / w) | 0];
    visited[start] = 1;
    let cur = start;
    for (;;) {
      let next = -1;
      for (const o of order) {
        const j = cur + o;
        if (sk[j] && !visited[j]) { next = j; break; }
      }
      if (next < 0) break;
      visited[next] = 1;
      pts.push(next % w, (next / w) | 0);
      cur = next;
    }
    return pts;
  };
  for (let i = 0; i < sk.length; i++) if (sk[i] && !visited[i] && degree(i) === 1) lines.push(walk(i));
  for (let i = 0; i < sk.length; i++) if (sk[i] && !visited[i]) lines.push(walk(i));
  return lines;
}

/**
 * Stone pieces: thin strokes become oriented slabs along their centre-lines (width from the
 * distance transform); solid ink areas become a cobbled plateau of square columns.
 */
function buildPieces(ink, w, h) {
  const dt = distanceTransform(ink, w, h);
  const lines = traceSkeleton(thin(ink, w, h), w);
  const s = SPAN / Math.max(w, h);
  const toX = (x) => (x - w / 2) * s;
  const toZ = (y) => (y - h / 2) * s;
  const thickPx = Math.max(4.5, (0.42 * U) / s);
  let segPx = (0.78 * U) / s;
  let tilePx = (0.72 * U) / s;
  for (let attempt = 0; attempt < 8; attempt++) {
    const pieces = [];
    for (let y = tilePx / 2; y < h; y += tilePx) {
      for (let x = tilePx / 2; x < w; x += tilePx) {
        if (dt[(y | 0) * w + (x | 0)] >= thickPx) {
          pieces.push({ x: toX(x), z: toZ(y), len: tilePx * s * 1.04, wid: tilePx * s * 1.04, yaw: 0, tile: true });
        }
      }
    }
    const emitRun = (r) => {
      let ax = r[0];
      let ay = r[1];
      let acc = 0;
      let dsum = dt[ay * w + ax];
      let dn = 1;
      let emitted = 0;
      const emit = (bx, by) => {
        const lenPx = Math.max(Math.hypot(bx - ax, by - ay), 1);
        const widPx = clamp(2 * (dsum / Math.max(1, dn)), 2, thickPx * 2);
        pieces.push({
          x: toX((ax + bx) / 2), z: toZ((ay + by) / 2),
          len: Math.max(lenPx * s * 1.15, 0.36 * U), wid: Math.max(widPx * s, 0.36 * U),
          yaw: Math.atan2(by - ay, bx - ax), tile: false
        });
        emitted++;
      };
      for (let k = 2; k < r.length; k += 2) {
        acc += Math.hypot(r[k] - r[k - 2], r[k + 1] - r[k - 1]);
        dsum += dt[r[k + 1] * w + r[k]];
        dn++;
        if (acc >= segPx) {
          emit(r[k], r[k + 1]);
          ax = r[k];
          ay = r[k + 1];
          acc = 0;
          dsum = 0;
          dn = 0;
        }
      }
      if (acc > segPx * 0.35 || !emitted) emit(r[r.length - 2], r[r.length - 1]);
    };
    for (const pts of lines) {
      let run = [];
      for (let k = 0; k < pts.length; k += 2) {
        if (dt[pts[k + 1] * w + pts[k]] >= thickPx) {
          if (run.length >= 2) emitRun(run);
          run = [];
        } else run.push(pts[k], pts[k + 1]);
      }
      if (run.length >= 2) emitRun(run);
    }
    if (pieces.length <= MAX_PIECES || attempt === 7) {
      const rand = mulberry32(pieces.length * 9973 + w);
      for (const p of pieces) {
        p.rnd = rand();
        p.h = WALL_H * (p.tile ? 0.82 : 1) * (0.82 + 0.36 * rand());
        p.tiltX = (rand() - 0.5) * 0.36;
        p.tiltZ = (rand() - 0.5) * 0.36;
        p.offX = (rand() - 0.5) * 0.5 * U;
        p.offZ = (rand() - 0.5) * 0.5 * U;
        p.spin = (rand() - 0.5) * 0.5;
      }
      return { pieces, scale: s, boardW: w * s, boardD: h * s };
    }
    segPx *= 1.3;
    tilePx *= 1.22;
  }
  return null;
}

/* ───────────────────────── Pose library (3D rig) ───────────────────────── */
// A pose is a set of joint targets in the character's local space (+Z = facing).
//   hip [x, height, z] pelvis offset; hipR / chest / head [pitch, yaw, roll]
//   lArm / rArm [raiseFwd, abduct, swingFwd, elbowBend]; lFoot / rFoot [out, lift, fwd, toeOut] (leg IK)
const BODY_PIVOT = 1.0;
const ANKLE_H = 0.115;
const POSE_KEYS = ['hip', 'hipR', 'chest', 'head', 'lArm', 'rArm', 'lFoot', 'rFoot'];
const NEUTRAL_POSE = {
  hip: [0, 1.12, 0], hipR: [0, 0, 0], chest: [0, 0, 0], head: [0, 0, 0],
  lArm: [0.05, 0.12, 0, 0.15], rArm: [0.05, 0.12, 0, 0.15],
  lFoot: [0.2, 0, 0, 0.12], rFoot: [0.2, 0, 0, 0.12]
};
function mkPose(o) {
  const p = {};
  if (o.arms) { o.lArm = o.lArm || o.arms; o.rArm = o.rArm || o.arms; }
  if (o.feet) { o.lFoot = o.lFoot || o.feet; o.rFoot = o.rFoot || o.feet; }
  for (const k of POSE_KEYS) p[k] = (o[k] || NEUTRAL_POSE[k]).slice();
  return p;
}
function clonePose(p) {
  const c = {};
  for (const k of POSE_KEYS) c[k] = p[k].slice();
  return c;
}
function lerpPose(a, b, k) {
  const o = {};
  for (const key of POSE_KEYS) {
    const x = a[key];
    const y = b[key];
    const r = new Array(x.length);
    for (let i = 0; i < x.length; i++) r[i] = x[i] + (y[i] - x[i]) * k;
    o[key] = r;
  }
  return o;
}

const POSES = {
  ATTENTION: mkPose({ hip: [0, 1.13, 0], arms: [0.02, 0.1, 0, 0.12], feet: [0.13, 0, 0, 0.25] }),
  SALUTE: mkPose({ hip: [0, 1.12, 0], chest: [0.04, 0, 0], arms: [0.72, -1.0, 0, 1.3], feet: [0.13, 0, 0, 0.25] }),
  SALUTE_BOW: mkPose({ hip: [0, 1.08, -0.06], hipR: [0.3, 0, 0], chest: [0.32, 0, 0], head: [0.08, 0, 0],
    arms: [0.72, -1.0, 0, 1.3], feet: [0.13, 0, 0, 0.25] }),
  OPEN_RAISE: mkPose({ hip: [0, 1.04, 0], chest: [-0.12, 0, 0], head: [-0.3, 0, 0],
    arms: [2.75, 0.4, 0, 0.3], feet: [0.42, 0, 0, 0.4] }),
  PRESS: mkPose({ hip: [0, 0.86, 0], chest: [0.12, 0, 0], head: [-0.1, 0, 0],
    arms: [0.55, 0.55, 0.15, 0.55], feet: [0.55, 0, 0, 0.45] }),
  READY: mkPose({ hip: [0, 0.9, 0], hipR: [0.06, -0.2, 0], chest: [0.1, -0.15, 0], head: [-0.06, 0.32, 0],
    lArm: [1.15, 0.3, 0.1, 1.0], rArm: [-0.35, 0.28, 0, 1.95],
    lFoot: [0.58, 0, 0.26, 0.35], rFoot: [0.56, 0, -0.26, 0.6] }),
  STOMP_LIFT: mkPose({ hip: [-0.07, 1.06, 0], hipR: [-0.05, 0, 0.05], chest: [-0.12, 0.08, 0.04], head: [-0.12, 0, 0],
    arms: [2.6, 0.45, 0, 0.55], lFoot: [0.24, 0, 0, 0.3], rFoot: [0.3, 0.6, 0.22, 0.3] }),
  STOMP: mkPose({ hip: [0, 0.78, 0], hipR: [0.1, 0, 0], chest: [0.32, 0, 0], head: [-0.35, 0, 0],
    arms: [0.42, 0.55, 0, 0.12], feet: [0.6, 0, 0.02, 0.45] }),
  CROUCH: mkPose({ hip: [0, 0.72, -0.1], hipR: [0.25, 0, 0], chest: [0.35, 0, 0], head: [-0.5, 0, 0],
    arms: [-0.95, 0.22, 0, 0.35], feet: [0.24, 0, 0.06, 0.2] }),
  TUCK: mkPose({ hip: [0, 1.0, 0], chest: [0.5, 0, 0], head: [0.25, 0, 0],
    arms: [1.35, 0.05, 0, 1.55], feet: [0.18, 0.45, 0.28, 0.1] }),
  LAYOUT: mkPose({ hip: [0, 1.14, 0], chest: [-0.05, 0, 0], head: [-0.05, 0, 0],
    arms: [1.2, -0.45, 0, 1.9], feet: [0.11, 0.0, -0.04, 0.0] }),
  SPREAD: mkPose({ hip: [0, 1.1, 0], chest: [-0.1, 0, 0], head: [-0.1, 0, 0],
    arms: [1.55, 1.25, 0, 0.15], feet: [0.62, 0.15, 0, 0.1] }),
  LAND_PREP: mkPose({ hip: [0, 1.08, 0], chest: [0.15, 0, 0], head: [-0.1, 0, 0],
    arms: [1.0, 0.9, 0, 0.4], feet: [0.3, 0.0, 0.08, 0.25] }),
  LAND: mkPose({ hip: [0, 0.6, -0.08], hipR: [0.25, 0, 0], chest: [0.45, 0.12, 0], head: [-0.65, -0.1, 0],
    rArm: [1.0, 0.25, 0, 0.05], lArm: [-0.5, 1.05, 0, 0.35],
    lFoot: [0.34, 0, 0.36, 0.25], rFoot: [0.3, 0, -0.42, 0.35] }),
  UPPERCUT: mkPose({ hip: [0, 0.98, 0.05], hipR: [-0.04, -0.4, 0], chest: [-0.15, -0.3, 0], head: [-0.3, 0.6, 0],
    rArm: [2.45, 0.12, 0, 0.3], lArm: [-0.45, 0.32, 0, 1.85],
    lFoot: [0.3, 0, 0.45, 0.15], rFoot: [0.34, 0, -0.45, 0.55] }),
  PUNCH: mkPose({ hip: [0, 0.88, 0.08], hipR: [0.06, -0.42, 0], chest: [0.1, -0.38, 0], head: [-0.08, 0.75, 0],
    rArm: [1.55, 0.04, 0, 0.04], lArm: [-0.45, 0.33, 0, 1.9],
    lFoot: [0.32, 0, 0.5, 0.15], rFoot: [0.36, 0, -0.5, 0.55] }),
  GATHER: mkPose({ hip: [0, 0.76, -0.05], hipR: [0.15, 0, 0], chest: [0.3, 0, 0], head: [-0.35, 0, 0],
    arms: [0.3, 0.55, 0, 0.7], feet: [0.52, 0, 0, 0.42] }),
  RAISE: mkPose({ hip: [0, 0.98, 0], chest: [-0.15, 0, 0], head: [-0.25, 0, 0],
    arms: [2.25, 0.32, 0, 0.28], feet: [0.5, 0, 0, 0.42] }),
  WALL: mkPose({ hip: [0, 0.8, 0], hipR: [0.05, 0, 0], chest: [0.06, 0, 0], head: [-0.05, 0, 0],
    arms: [1.35, 0.22, 0, 1.45], feet: [0.6, 0, 0, 0.45] }),
  WAVE_SWEEP: mkPose({ hip: [0, 0.72, 0.05], hipR: [0.15, -0.3, 0], chest: [0.35, -0.3, 0], head: [-0.4, 0.55, 0],
    rArm: [0.95, 0.15, 0, 0.08], lArm: [-0.35, 1.1, 0, 0.4],
    lFoot: [0.4, 0, 0.58, 0.2], rFoot: [0.42, 0, -0.55, 0.6] }),
  SWEEP: mkPose({ hip: [0, 0.8, 0], hipR: [0.08, 0, 0], chest: [0.2, 0, 0], head: [-0.15, 0, 0],
    arms: [1.3, 0, 0, 0.2], feet: [0.6, 0, 0, 0.45] }),
  // earth-surfing: deep, sideways-loaded stance riding a slab, arms driving the ground backwards
  SURF: mkPose({ hip: [0, 0.82, 0], hipR: [0.18, -0.55, 0], chest: [0.28, 0.4, 0], head: [-0.28, 0.2, 0],
    lArm: [-0.55, 0.75, 0, 0.35], rArm: [0.85, 0.55, 0, 0.3],
    lFoot: [0.34, 0, 0.5, 0.45], rFoot: [0.3, 0, -0.5, 0.75] }),
  // pillar launch: arms thrown skyward as the column erupts underfoot
  LAUNCH: mkPose({ hip: [0, 1.1, 0], chest: [-0.2, 0, 0], head: [-0.4, 0, 0],
    arms: [2.95, 0.25, 0, 0.1], feet: [0.16, 0, 0, 0.2] }),
  // low whirlwind kick: one leg sweeps wide while the body spins
  SPIN_KICK: mkPose({ hip: [0, 0.74, 0], hipR: [0.12, 0, 0.18], chest: [0.3, 0, -0.12], head: [-0.3, 0, 0],
    arms: [1.45, 1.15, 0, 0.12], lFoot: [0.26, 0, 0.1, 0.3], rFoot: [0.92, 0.08, 0, 0.3] }),
  // Sprint base (legs & arms are cycled procedurally on top) — from the Earth Rumble project
  RUN: mkPose({ hip: [0, 1.0, 0], hipR: [0.22, 0, 0], chest: [0.2, 0, 0], head: [-0.32, 0, 0],
    arms: [0.3, 0.15, 0, 1.55], feet: [0.17, 0, 0, 0.05] }),
  // Feet-first ground slide: lead leg extended, rear leg folded, leaning back
  SLIDE: mkPose({ hip: [0, 0.52, -0.2], hipR: [-0.45, 0, 0], chest: [-0.1, 0.15, 0], head: [0.4, -0.1, 0],
    lArm: [1.25, 0.45, 0, 0.7], rArm: [-0.35, 0.7, 0, 0.1],
    lFoot: [0.16, 0.1, 0.78, 0.0], rFoot: [0.3, 0, -0.02, 0.65] }),
  BREATHE: mkPose({ hip: [0, 1.0, 0], chest: [-0.05, 0, 0], head: [-0.05, 0, 0],
    arms: [1.0, 0.55, 0, 1.2], feet: [0.42, 0, 0, 0.4] }),
  HERO: mkPose({ hip: [0, 1.08, 0], hipR: [0, -0.1, 0], chest: [-0.06, -0.12, 0], head: [-0.15, 0.15, 0],
    rArm: [3.0, 0.15, 0, 0.12], lArm: [-0.2, 0.7, -0.5, 1.9],
    lFoot: [0.32, 0, 0.1, 0.35], rFoot: [0.3, 0, -0.1, 0.4] })
};

function sweepPose(s) {
  const p = clonePose(POSES.SWEEP);
  const l = 1 - 2 * s;
  p.chest[1] = l * 0.55;
  p.hipR[1] = l * 0.28;
  p.head[1] = l * 0.25;
  p.rArm[1] = 0.5 * l + 0.05;
  p.lArm[1] = -0.5 * l + 0.05;
  p.hip[1] = 0.8 - Math.sin(s * Math.PI) * 0.06;
  return p;
}

// keys: [[t, poseName | pose | fn(t)], ...] → smoothstep-blended pose at t
function seqPose(keys, t) {
  const get = (p) => (typeof p === 'string' ? POSES[p] : typeof p === 'function' ? p(t) : p);
  if (t <= keys[0][0]) return get(keys[0][1]);
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, p0] = keys[i];
    const [t1, p1] = keys[i + 1];
    if (t < t1) return lerpPose(get(p0), get(p1), smooth((t - t0) / Math.max(1e-4, t1 - t0)));
  }
  return get(keys[keys.length - 1][1]);
}

/** Running footwork layered onto READY: a pure function of distance travelled. */
function runPose(phase, m) {
  const pose = clonePose(POSES.READY);
  for (const side of [-1, 1]) {
    const f = side < 0 ? pose.lFoot : pose.rFoot;
    const ph = phase + (side < 0 ? 0 : Math.PI);
    f[0] += (0.3 - f[0]) * m * 0.6;
    f[2] += (0 - f[2]) * m * 0.6 + 0.42 * m * Math.sin(ph);
    f[1] += Math.max(0, Math.cos(ph)) * 0.3 * m;
  }
  pose.hip[1] += (Math.abs(Math.cos(phase)) * 0.06 - 0.03) * m;
  pose.hipR[0] += 0.22 * m;
  pose.chest[0] += 0.18 * m;
  pose.chest[1] += Math.sin(phase) * 0.12 * m;
  pose.lArm[0] = lerp(pose.lArm[0], 0.4 - Math.sin(phase) * 0.9, m);
  pose.rArm[0] = lerp(pose.rArm[0], 0.4 + Math.sin(phase) * 0.9, m);
  pose.lArm[3] = lerp(pose.lArm[3], 1.5, m);
  pose.rArm[3] = lerp(pose.rArm[3], 1.5, m);
  return pose;
}

/* ───────────────────────── Choreography (pure data) ───────────────────────── */

const SLAB_TOP = 0.42; // earth-surf slab height under the bender's feet
const sweepAt = (t) => sweepPose(span(t, 0.3, 0.85));
// Technique timelines (normalised within the technique window that follows the landing)
const TECHNIQUES = {
  uppercut: { keys: [[0, 'LAND'], [0.2, 'LAND'], [0.32, 'UPPERCUT'], [0.8, 'UPPERCUT'], [1, 'READY']], main: 0.32, impact: 'emerald', heavy: true },
  raise: { keys: [[0, 'LAND'], [0.15, 'GATHER'], [0.32, 'GATHER'], [0.44, 'RAISE'], [0.85, 'RAISE'], [1, 'READY']], main: 0.44, impact: 'invert', heavy: true },
  sweep: { keys: [[0, 'LAND'], [0.3, sweepAt], [0.85, sweepAt], [1, 'READY']], main: 0.3, impact: 'emerald', heavy: false },
  wave: { keys: [[0, 'LAND'], [0.18, 'STOMP_LIFT'], [0.3, 'WAVE_SWEEP'], [0.8, 'WAVE_SWEEP'], [1, 'READY']], main: 0.3, impact: null, heavy: false },
  boulder: { keys: [[0, 'LAND'], [0.15, 'STOMP_LIFT'], [0.25, 'STOMP'], [0.36, 'PUNCH'], [0.8, 'PUNCH'], [1, 'READY']], main: 0.36, pop: 0.25, impact: 'invert', heavy: true },
  wall: { keys: [[0, 'LAND'], [0.15, 'GATHER'], [0.32, 'WALL'], [0.8, 'WALL'], [1, 'READY']], main: 0.32, impact: 'emerald', heavy: true },
  spin: { keys: [[0, 'LAND'], [0.14, 'CROUCH'], [0.24, 'SPIN_KICK'], [0.6, 'SPIN_KICK'], [0.7, 'STOMP'], [0.86, 'STOMP'], [1, 'READY']],
    main: 0.24, spin: [0.24, 0.6, 2], impact: 'emerald', heavy: true }
};

function kmeans(pieces, K, start, rand) {
  const n = pieces.length;
  if (!n) return { centers: [{ x: 0, z: 0 }], assign: new Int16Array(0) };
  K = Math.max(1, Math.min(K, n));
  const centers = [];
  let first = 0;
  let best = Infinity;
  for (let i = 0; i < n; i++) {
    const d = (pieces[i].x - start.x) ** 2 + (pieces[i].z - start.z) ** 2;
    if (d < best) { best = d; first = i; }
  }
  centers.push({ x: pieces[first].x, z: pieces[first].z });
  const minD = new Float32Array(n).fill(Infinity);
  while (centers.length < K) {
    const last = centers[centers.length - 1];
    let far = 0;
    let farD = -1;
    for (let i = 0; i < n; i++) {
      const d = (pieces[i].x - last.x) ** 2 + (pieces[i].z - last.z) ** 2;
      if (d < minD[i]) minD[i] = d;
      const sc = minD[i] * (0.85 + 0.3 * rand());
      if (sc > farD) { farD = sc; far = i; }
    }
    centers.push({ x: pieces[far].x, z: pieces[far].z });
  }
  const assign = new Int16Array(n);
  for (let iter = 0; iter < 10; iter++) {
    const sx = new Float64Array(K);
    const sz = new Float64Array(K);
    const cnt = new Float64Array(K);
    for (let i = 0; i < n; i++) {
      let bk = 0;
      let bd = Infinity;
      for (let k = 0; k < K; k++) {
        const d = (pieces[i].x - centers[k].x) ** 2 + (pieces[i].z - centers[k].z) ** 2;
        if (d < bd) { bd = d; bk = k; }
      }
      assign[i] = bk;
      sx[bk] += pieces[i].x;
      sz[bk] += pieces[i].z;
      cnt[bk]++;
    }
    for (let k = 0; k < K; k++) if (cnt[k]) centers[k] = { x: sx[k] / cnt[k], z: sz[k] / cnt[k] };
  }
  return { centers, assign };
}

/** Slow-motion time warp for a flight: fast take-off and landing, lingering at the apex. */
const warpFlight = (k, w) => (w ? k + (w / TAU) * Math.sin(TAU * k) : k);
function invertMonotone(fn, target) {
  let lo = 0;
  let hi = 1;
  for (let it = 0; it < 24; it++) {
    const mid = (lo + hi) / 2;
    if (fn(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/* ───────────────── Grounded movement: clearance, A* through the stone maze, track simulation ───────────────── */
// Ported from the Earth Rumble project's locomotion (procedural footwork with jog→sprint blend,
// feet-first slide, shoulder roll, pillar vault), re-expressed as pure functions of time.

const TRACK_HZ = 60;
const NAV_CELL = 0.8;
const NAV_CLEAR = 1.4; // body + swing clearance from a raised stone (box distance)
const L_CLEAR = 2.0; // clearance for a bending stance (wide feet, spin kicks)
const RUN_ACC = 9;
const RUN_DECEL = 12;
const VAULT_RIDE = 2.4;
const ACT3_WINDOW = 42; // seconds of bending tour (paced to fit)
const TECH_T = 2.7;
const WIND_T = 0.45;
const ACT_TAIL = { climax: 3.8, salute: 6.0, crane: [10.0, 16.0], shimmer: [16.4, 18.0], fade: [17.3, 19.6], end: 20.2 };

function prepPieces(pieces) {
  for (const p of pieces) {
    if (p.c !== undefined) continue;
    p.c = Math.cos(p.yaw);
    p.s = Math.sin(p.yaw);
    p.rad = Math.hypot(p.len, p.wid) / 2;
  }
}

/** Distance from (x, z) to a stone's footprint (oriented rectangle). */
function boxDist(p, x, z) {
  const dx = x - p.x;
  const dz = z - p.z;
  const lx = dx * p.c + dz * p.s;
  const lz = -dx * p.s + dz * p.c;
  return Math.hypot(Math.max(Math.abs(lx) - p.len / 2, 0), Math.max(Math.abs(lz) - p.wid / 2, 0));
}

class PieceIndex {
  constructor(pieces, cell = 4) {
    this.pieces = pieces;
    this.cell = cell;
    this.map = new Map();
    this.maxRad = 0;
    pieces.forEach((p, i) => {
      const key = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
      if (!this.map.has(key)) this.map.set(key, []);
      this.map.get(key).push(i);
      this.maxRad = Math.max(this.maxRad, p.rad);
    });
  }
  /** Calls fn(index, boxDistance) for stones whose footprint lies within r of (x, z). */
  near(x, z, r, fn) {
    const c = this.cell;
    const reach = r + this.maxRad;
    const i0 = Math.floor((x - reach) / c);
    const i1 = Math.floor((x + reach) / c);
    const j0 = Math.floor((z - reach) / c);
    const j1 = Math.floor((z + reach) / c);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const list = this.map.get(`${i},${j}`);
        if (!list) continue;
        for (const k of list) {
          const d = boxDist(this.pieces[k], x, z);
          if (d < r) fn(k, d);
        }
      }
    }
  }
  clearance(x, z, r = 6) {
    let best = r;
    this.near(x, z, r, (k, d) => { if (d < best) best = d; });
    return best;
  }
}

class NavGrid {
  constructor(boardW, boardD) {
    const m = 7;
    this.x0 = -boardW / 2 - m;
    this.z0 = -boardD / 2 - m;
    this.nx = Math.ceil((boardW + 2 * m) / NAV_CELL);
    this.nz = Math.ceil((boardD + 2 * m) / NAV_CELL);
    this.block = new Uint8Array(this.nx * this.nz);
  }
  ci(x) { return clamp(Math.floor((x - this.x0) / NAV_CELL), 0, this.nx - 1); }
  cj(z) { return clamp(Math.floor((z - this.z0) / NAV_CELL), 0, this.nz - 1); }
  cx(i) { return this.x0 + (i + 0.5) * NAV_CELL; }
  cz(j) { return this.z0 + (j + 0.5) * NAV_CELL; }
  addPiece(p) {
    const r = p.rad + NAV_CLEAR;
    for (let i = this.ci(p.x - r); i <= this.ci(p.x + r); i++) {
      for (let j = this.cj(p.z - r); j <= this.cj(p.z + r); j++) {
        if (boxDist(p, this.cx(i), this.cz(j)) < NAV_CLEAR) this.block[j * this.nx + i] = 1;
      }
    }
  }
  blockedAt(x, z) { return this.block[this.cj(z) * this.nx + this.ci(x)] === 1; }
  los(a, b) {
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    const n = Math.max(1, Math.ceil(d / 0.3));
    for (let s = 1; s < n; s++) {
      if (this.blockedAt(lerp(a.x, b.x, s / n), lerp(a.z, b.z, s / n))) return false;
    }
    return true;
  }
  /** A* over the grid; crossing a wall is allowed but very expensive (it becomes a vault). */
  route(a, b) {
    const { nx, nz, block } = this;
    const N = nx * nz;
    const start = this.cj(a.z) * nx + this.ci(a.x);
    const goal = this.cj(b.z) * nx + this.ci(b.x);
    const g = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const heapI = [];
    const heapF = [];
    const push = (i, f) => {
      let k = heapI.length;
      heapI.push(i);
      heapF.push(f);
      while (k > 0) {
        const p = (k - 1) >> 1;
        if (heapF[p] <= heapF[k]) break;
        [heapI[p], heapI[k]] = [heapI[k], heapI[p]];
        [heapF[p], heapF[k]] = [heapF[k], heapF[p]];
        k = p;
      }
    };
    const pop = () => {
      const top = heapI[0];
      const li = heapI.pop();
      const lf = heapF.pop();
      if (heapI.length) {
        heapI[0] = li;
        heapF[0] = lf;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1;
          const r = l + 1;
          let m = k;
          if (l < heapI.length && heapF[l] < heapF[m]) m = l;
          if (r < heapI.length && heapF[r] < heapF[m]) m = r;
          if (m === k) break;
          [heapI[m], heapI[k]] = [heapI[k], heapI[m]];
          [heapF[m], heapF[k]] = [heapF[k], heapF[m]];
          k = m;
        }
      }
      return top;
    };
    const gx = goal % nx;
    const gz = Math.floor(goal / nx);
    const h = (i) => Math.hypot((i % nx) - gx, Math.floor(i / nx) - gz);
    g[start] = 0;
    push(start, h(start));
    const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (heapI.length) {
      const cur = pop();
      if (cur === goal) break;
      if (closed[cur]) continue;
      closed[cur] = 1;
      const ci = cur % nx;
      const cj = Math.floor(cur / nx);
      for (const [di, dj, len] of DIRS) {
        const ni = ci + di;
        const nj = cj + dj;
        if (ni < 0 || nj < 0 || ni >= nx || nj >= nz) continue;
        const nIdx = nj * nx + ni;
        if (closed[nIdx]) continue;
        const cost = g[cur] + len * (block[nIdx] && nIdx !== goal ? 45 : 1);
        if (cost < g[nIdx]) {
          g[nIdx] = cost;
          came[nIdx] = cur;
          push(nIdx, cost + h(nIdx));
        }
      }
    }
    if (start !== goal && came[goal] < 0) return null;
    const cells = [];
    for (let c = goal; c >= 0; c = c === start ? -1 : came[c]) {
      cells.push({ x: this.cx(c % nx), z: this.cz(Math.floor(c / nx)), blocked: block[c] === 1 && c !== goal && c !== start });
    }
    return cells.reverse();
  }
}

/** String-pull a free run of cell centres, then round its corners (Chaikin) where sight-lines allow. */
function smoothRun(nav, pts) {
  if (pts.length <= 2) return pts.slice();
  const out = [pts[0]];
  let anchor = 0;
  for (let i = 2; i < pts.length; i++) {
    if (!nav.los(pts[anchor], pts[i])) {
      out.push(pts[i - 1]);
      anchor = i - 1;
    }
  }
  out.push(pts[pts.length - 1]);
  let cur = out;
  for (let it = 0; it < 2 && cur.length > 2; it++) {
    const next = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const a = cur[i];
      const b = cur[i + 1];
      if (i > 0) next.push({ x: a.x * 0.75 + b.x * 0.25, z: a.z * 0.75 + b.z * 0.25 });
      if (i < cur.length - 2) next.push({ x: a.x * 0.25 + b.x * 0.75, z: a.z * 0.25 + b.z * 0.75 });
    }
    next.push(cur[cur.length - 1]);
    let ok = true;
    for (let i = 0; i < next.length - 1 && ok; i++) ok = nav.los(next[i], next[i + 1]);
    if (!ok) break;
    cur = next;
  }
  return cur;
}

const polyLen = (pts) => {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  return L;
};

/** Route a to b through the maze: legs of running, with pillar vaults where a wall must be crossed. */
function planRoute(nav, a, b) {
  const cells = nav.route(a, b);
  if (!cells) return null;
  const legs = [];
  let free = [{ x: a.x, z: a.z }];
  let i = 1;
  while (i < cells.length) {
    if (!cells[i].blocked) { free.push(cells[i]); i++; continue; }
    let j = i;
    while (j < cells.length && cells[j].blocked) j++;
    const after = j < cells.length - 1 ? cells[j] : { x: b.x, z: b.z };
    legs.push({ type: 'run', pts: smoothRun(nav, free) });
    legs.push({ type: 'vault', a: free[free.length - 1], b: after });
    free = [after];
    i = j + 1;
  }
  free[free.length - 1] = free.length > 1 ? { x: b.x, z: b.z } : free[0];
  if (free.length === 1 && Math.hypot(free[0].x - b.x, free[0].z - b.z) > 0.05) free.push({ x: b.x, z: b.z });
  legs.push({ type: 'run', pts: smoothRun(nav, free) });
  const runLen = legs.reduce((s, l) => s + (l.type === 'run' ? polyLen(l.pts) : 0), 0);
  const vaults = legs.filter((l) => l.type === 'vault');
  return { legs, runLen, vaults: vaults.length, maxVault: Math.max(0, ...vaults.map((v) => Math.hypot(v.b.x - v.a.x, v.b.z - v.a.z))) };
}

/** Chain two routes into one, so the run flows through the waypoint without stopping. */
function joinRoutes(r1, r2) {
  const legs = r1.legs.slice(0, -1);
  const a = r1.legs[r1.legs.length - 1];
  const b = r2.legs[0];
  legs.push({ type: 'run', pts: a.pts.concat(b.pts.slice(1)) }, ...r2.legs.slice(1));
  const vaults = legs.filter((l) => l.type === 'vault');
  return {
    legs,
    runLen: r1.runLen + r2.runLen,
    vaults: vaults.length,
    maxVault: Math.max(0, ...vaults.map((v) => Math.hypot(v.b.x - v.a.x, v.b.z - v.a.z)))
  };
}

/**
 * Simulate a grounded traversal at TRACK_HZ: sprint with acceleration & braking, corners taken with a
 * lean, optional mid-run shoulder roll, pillar vaults over walls, and a slide / cartwheel / stop arrival.
 * Every sample is stored so sampling at any time is pure and cheap.
 */
function simulateTrack(t0, legs, o) {
  const S = [];
  const dt = 1 / TRACK_HZ;
  const ev = { pillars: [], hits: [], bursts: [], rings: [], wake: [] };
  const first = legs[0].type === 'run' ? legs[0].pts[0] : legs[0].a;
  let x = first.x;
  let z = first.z;
  let y = 0;
  let yaw = o.yaw0;
  let v = 0;
  let phase = 0;
  let lean = 0;
  let body = null;
  let drop = 0;
  const now = () => t0 + S.length * dt;
  const emit = (kind, k, extra = {}) => {
    const part = kind === 'run' || kind === 'surf' ? o.partNear(x, z) : 0;
    S.push({ x, y, z, yaw, v, phase, kind, k, lean, part, body, drop, ...extra });
  };
  const turnTo = (target, rate) => {
    const prev = yaw;
    yaw = lerpAngle(yaw, target, 1 - Math.exp(-rate * dt));
    const rateY = (yaw - prev) / dt;
    lean += (clamp(-rateY * 0.07, -0.32, 0.32) * clamp01(v / 6) - lean) * (1 - Math.exp(-10 * dt));
  };
  const stepPhase = () => {
    phase += (dt * Math.min(v, 12)) / (0.62 + clamp01((v - 5.8) / 2.5) * 0.78) * Math.PI;
  };
  emit('run', 0);

  legs.forEach((leg, li) => {
    if (leg.type === 'vault') {
      // stomp a column up underfoot, ride it, front-flip over the wall, three-point landing
      const ax = leg.a.x;
      const az = leg.a.z;
      const dist = Math.hypot(leg.b.x - ax, leg.b.z - az);
      const vYaw = Math.atan2(leg.b.x - ax, leg.b.z - az);
      v = 0;
      lean = 0;
      const n0 = Math.round(0.22 * TRACK_HZ);
      for (let i = 1; i <= n0; i++) { turnTo(vYaw, 18); emit('vstomp', i / n0); }
      ev.pillars.push({ t: now(), x: ax, z: az, h: VAULT_RIDE, rise: 0.2, hold: 1.5, sink: 0.8, r: 1.0 });
      ev.hits.push([now(), ax, az, 0.5, null, 0.03]);
      ev.bursts.push([now(), ax, az, 10, 0.32, 1.1]);
      ev.rings.push([now(), ax, az, 12, 0.45]);
      const n1 = Math.round(0.26 * TRACK_HZ);
      for (let i = 1; i <= n1; i++) { y = VAULT_RIDE * easeOutCubic(i / TRACK_HZ / 0.2); emit('vride', i / n1); }
      const air = clamp(0.8 + dist * 0.05, 0.9, 1.25);
      const n2 = Math.round(air * TRACK_HZ);
      for (let i = 1; i <= n2; i++) {
        const k = i / n2;
        x = lerp(ax, leg.b.x, k);
        z = lerp(az, leg.b.z, k);
        y = VAULT_RIDE * (1 - k) + 4 * o.vaultApex * k * (1 - k);
        body = [smooth(span(k, 0.08, 0.85)) * TAU, 0, 0];
        emit('vair', k);
      }
      body = null;
      y = 0;
      ev.hits.push([now(), x, z, 0.55, null, 0.04]);
      ev.bursts.push([now(), x, z, 9, 0.3]);
      ev.rings.push([now(), x, z, 11, 0.45]);
      const n3 = Math.round(0.34 * TRACK_HZ);
      for (let i = 1; i <= n3; i++) emit('vland', i / n3);
      return;
    }
    const pts = leg.pts;
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    const Ltot = cum[cum.length - 1];
    if (Ltot < 0.05) return;
    const at = (s) => {
      s = clamp(s, 0, Ltot);
      let j = 1;
      while (j < cum.length - 1 && cum[j] < s) j++;
      const u = (s - cum[j - 1]) / Math.max(1e-6, cum[j] - cum[j - 1]);
      return [lerp(pts[j - 1].x, pts[j].x, u), lerp(pts[j - 1].z, pts[j].z, u)];
    };
    const dirAt = (s) => {
      const [ax, az] = at(s);
      const [bx, bz] = at(s + 1.2);
      return Math.hypot(bx - ax, bz - az) > 0.05 ? Math.atan2(bx - ax, bz - az) : yaw;
    };
    const straight = (s, d) => {
      const a = dirAt(s);
      const b = dirAt(s + d * 0.5);
      const c = dirAt(s + d - 1.2);
      return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a))) < 0.25 && Math.abs(Math.atan2(Math.sin(c - a), Math.cos(c - a))) < 0.3;
    };
    const last = li === legs.length - 1;
    const surf = o.surf;
    const arrive = surf ? 'stop' : o.arrive;
    const stopEnd = !last || arrive === 'stop' || arrive === 'roll';
    const vmax = surf ? o.v * 0.9 : o.v;
    let s = 0;
    let rolled = !(last && arrive === 'roll');
    let tl = 0;
    let nextWake = 1.3;
    while (s < Ltot - 0.03) {
      const rem = Ltot - s;
      if (last && arrive === 'slide' && rem <= 0.32 * v && v > 3) {
        // feet-first slide into the stance, dust spraying ahead
        const Ts = Math.max(0.5, (3 * rem) / v);
        const n = Math.round(Ts * TRACK_HZ);
        const s0 = s;
        const v0 = v;
        for (let i = 1; i <= n; i++) {
          const u = i / n;
          s = s0 + rem * (1 - Math.pow(1 - u, 3));
          [x, z] = at(s);
          v = v0 * (1 - u) * (1 - u);
          lean *= 0.9;
          if (i % 5 === 0 && u < 0.75) ev.bursts.push([now(), x + Math.sin(yaw) * 0.8, z + Math.cos(yaw) * 0.8, 2, 0.2]);
          emit('slide', u, { v0 });
        }
        v = 0;
        break;
      }
      if (last && arrive === 'aerial' && rem <= 3.4 && v > 3) {
        // a cartwheel aerial into a three-point landing
        const n = Math.round(0.72 * TRACK_HZ);
        const s0 = s;
        for (let i = 1; i <= n; i++) {
          const k = i / n;
          s = s0 + rem * k;
          [x, z] = at(s);
          y = 4 * 1.3 * k * (1 - k);
          body = [0, 0, -smooth(span(k, 0.06, 0.86)) * TAU];
          emit('aerial', k);
        }
        body = null;
        y = 0;
        v = 0;
        ev.bursts.push([now(), x, z, 6, 0.26]);
        ev.rings.push([now(), x, z, 10, 0.4]);
        const m = Math.round(0.25 * TRACK_HZ);
        for (let i = 1; i <= m; i++) emit('aland', i / m);
        break;
      }
      if (!rolled && s > Ltot * 0.25 && rem > 7 && v > 5 && straight(s, 4.4)) {
        // shoulder roll straight through, popping back up into the sprint
        rolled = true;
        const n = Math.round(0.56 * TRACK_HZ);
        const s0 = s;
        for (let i = 1; i <= n; i++) {
          const k = i / n;
          s = s0 + 4.4 * (1 - (1 - k) * (1 - k));
          [x, z] = at(s);
          body = [smooth(span(k, 0.06, 0.88)) * TAU, 0, 0];
          drop = Math.sin(k * Math.PI) * 0.38;
          emit('roll', k);
        }
        body = null;
        drop = 0;
        ev.bursts.push([now(), x, z, 3, 0.16]);
        v = Math.max(5, v * 0.85);
        continue;
      }
      let vt = vmax;
      if (stopEnd) vt = Math.min(vt, Math.sqrt(2 * RUN_DECEL * rem) + 0.3);
      v = v < vt ? Math.min(vt, v + (surf ? RUN_ACC * 0.6 : RUN_ACC) * dt) : vt;
      s = Math.min(Ltot, s + v * dt);
      [x, z] = at(s);
      turnTo(dirAt(s), 9);
      stepPhase();
      tl += dt;
      if (surf) {
        y = SLAB_TOP * smooth(tl / 0.3) * smooth(rem / 1.4);
        if (s >= nextWake) { ev.wake.push({ x, z, yaw, tp: now(), d: s }); nextWake += 1.25; }
        if (Math.floor(tl * 10) !== Math.floor((tl - dt) * 10) && Math.floor(tl * 10) % 3 === 0) ev.bursts.push([now(), x, z, 2, 0.2]);
      }
      emit(surf ? 'surf' : 'run', surf ? y / SLAB_TOP : 0);
    }
    // brake out the last strides
    if (stopEnd && !(last && (arrive === 'slide' || arrive === 'aerial'))) {
      y = 0;
      const n = Math.round((surf ? 0.3 : 0.22) * TRACK_HZ);
      const v0 = v;
      for (let i = 1; i <= n; i++) { v = v0 * (1 - i / n); lean *= 0.85; stepPhase(); emit(surf ? 'surfoff' : 'run', i / n); }
      v = 0;
    }
  });
  const endKind = S[S.length - 1].kind;
  return { S, t1: t0 + (S.length - 1) * dt, ev, endKind, endYaw: yaw };
}

/** Breathing guard stance (reference idlePose), deterministic in t. */
function idlePose(t) {
  const p = clonePose(POSES.READY);
  const b = Math.sin(t * 2.2);
  const b2 = Math.sin(t * 1.1);
  p.hip[1] += b * 0.018;
  p.hip[0] += b2 * 0.03;
  p.chest[0] += b * 0.025;
  p.chest[1] += b2 * 0.04;
  p.lArm[3] += b * 0.06;
  p.rArm[0] += b * 0.04;
  return p;
}

/** Reference applyFootwork as a pure function of speed & step phase (forward travel). */
function footworkPose(base, v, phase) {
  const pose = clonePose(base);
  const m = clamp01((v - 0.3) / 3.0);
  if (m <= 0.001) return pose;
  const run = clamp01((v - 5.8) / 2.5);
  const stride = 0.34 * m;
  for (const side of [-1, 1]) {
    const f = side < 0 ? pose.lFoot : pose.rFoot;
    const sn = Math.sin(phase + (side < 0 ? 0 : Math.PI));
    const cs = Math.cos(phase + (side < 0 ? 0 : Math.PI));
    f[0] += (0.34 - f[0]) * m * 0.55;
    f[2] += (0 - f[2]) * m * 0.5 + stride * sn;
    f[1] += Math.max(0, cs) * 0.24 * m;
  }
  pose.hip[1] += (Math.abs(Math.cos(phase)) * 0.05 - 0.04) * m;
  pose.hipR[0] += 0.12 * m;
  pose.chest[1] += Math.sin(phase) * 0.08 * m;
  if (run > 0.001) {
    const sn = Math.sin(phase);
    const rp = clonePose(POSES.RUN);
    for (const side of [-1, 1]) {
      const f = side < 0 ? rp.lFoot : rp.rFoot;
      const q = phase + (side < 0 ? 0 : Math.PI);
      f[0] = 0.17;
      f[2] = 0.58 * Math.sin(q);
      f[1] = Math.max(0, Math.cos(q)) * 0.5;
    }
    rp.lArm[0] = 0.3 - 0.95 * sn;
    rp.rArm[0] = 0.3 + 0.95 * sn;
    rp.chest[1] = 0.2 * sn;
    rp.hip[1] = 0.97 + 0.08 * Math.abs(Math.cos(phase));
    return lerpPose(pose, rp, run);
  }
  return pose;
}

const PART_ARMS = { lArm: [0.85, 1.2, 0, 0.3], rArm: [0.85, 1.2, 0, 0.3] };

/** Pose for a track sample (kinds: run, surf, surfoff, slide, roll, vstomp, vride, vair, vland, aerial, aland). */
function trackPose(A, B, u, t) {
  const v = lerp(A.v, B.kind === A.kind ? B.v : A.v, u);
  const phase = lerp(A.phase, B.kind === A.kind ? B.phase : A.phase, u);
  const k = B.kind === A.kind ? lerp(A.k, B.k, u) : A.k;
  const lean = lerp(A.lean, B.lean, u);
  const running = () => {
    const p = footworkPose(idlePose(t), v, phase);
    p.hipR[2] += lean;
    p.chest[2] += lean * 0.6;
    const part = lerp(A.part, B.part, u) * 0.7;
    if (part > 0.01) {
      // the runner's arms sweep outward, parting the half-risen ridges ahead
      for (const key of ['lArm', 'rArm']) for (let i = 0; i < 4; i++) p[key][i] = lerp(p[key][i], PART_ARMS[key][i], part);
    }
    return p;
  };
  switch (A.kind) {
    case 'surf': {
      const sp = clonePose(POSES.SURF);
      const flow = Math.sin(t * 5.5);
      sp.lArm[0] += flow * 0.35;
      sp.rArm[0] -= flow * 0.3;
      sp.chest[1] += flow * 0.08;
      sp.hip[1] += Math.sin(t * 3.1) * 0.03;
      sp.hipR[2] += lean * 0.6;
      return lerpPose(POSES.READY, sp, smooth(k * 2));
    }
    case 'surfoff': return lerpPose(POSES.SURF, POSES.LAND, smooth(k));
    case 'slide': {
      const seq = seqPose([[0, 'CROUCH'], [0.12, 'SLIDE'], [0.62, 'SLIDE'], [0.85, 'CROUCH'], [1, 'CROUCH']], k);
      return k < 0.12 ? lerpPose(footworkPose(POSES.READY, A.v0 || v, phase), seq, smooth(k / 0.12)) : seq;
    }
    case 'roll': {
      const seq = seqPose([[0, 'CROUCH'], [0.16, 'TUCK'], [0.78, 'TUCK'], [1, 'CROUCH']], k);
      if (k < 0.1) return lerpPose(running(), seq, smooth(k / 0.1));
      if (k > 0.88) return lerpPose(seq, running(), smooth((k - 0.88) / 0.12));
      return seq;
    }
    case 'vstomp': return seqPose([[0, 'READY'], [0.5, 'STOMP_LIFT'], [1, 'STOMP']], k);
    case 'vride': return seqPose([[0, 'STOMP'], [0.4, 'RAISE'], [1, 'CROUCH']], k);
    case 'vair': return seqPose([[0, 'CROUCH'], [0.12, 'TUCK'], [0.72, 'TUCK'], [0.9, 'LAND_PREP'], [1, 'LAND']], k);
    case 'vland': return seqPose([[0, 'LAND'], [0.55, 'LAND'], [1, 'READY']], k);
    case 'aerial': return seqPose([[0, 'CROUCH'], [0.14, 'SPREAD'], [0.72, 'SPREAD'], [0.9, 'LAND_PREP'], [1, 'LAND']], k);
    case 'aland': return POSES.LAND;
    default: return running();
  }
}

function bakeKata(src, cfg, opts, seed) {
  const { pieces, boardW, boardD } = src;
  const rand = mulberry32(seed);
  const n = pieces.length;
  const START = { x: 0, z: boardD / 2 + 3.2 };
  const segs = [];
  const hits = [];
  const holds = [];
  const bursts = [];
  const rings = [];
  const boulders = [];
  const spikeWaves = [];
  const pillars = [];
  const wakes = [];
  const cracks = [];
  const rumbles = [];
  const cuts = [0, T_FORM, T_JUMP, T_STOMP, T_WIDE];
  const shots = [];
  const tPartial = new Float32Array(n);
  const tFull = new Float32Array(n).fill(1e9);
  const tGather = new Float32Array(n).fill(-99);
  const addBurst = (t, x, z, count, size, spd = 1) => bursts.push({ t, x, z, count, size, spd, seed: bursts.length * 13.7 + 3.1 });
  const addHit = (t, x, z, power, impact, hold) => {
    hits.push({ t, x, z, power, impact });
    if (hold) holds.push({ t, len: hold });
  };
  const addRing = (t, x, z, speed, life) => rings.push({ t, x, z, speed, life });
  let rMax = 1;
  for (const p of pieces) rMax = Math.max(rMax, Math.hypot(p.x - START.x, p.z - START.z));

  // Spatial hash so landings avoid the stone lines
  const cell = 1.2 * U;
  const bucket = new Map();
  for (const p of pieces) {
    const key = `${Math.floor(p.x / cell)},${Math.floor(p.z / cell)}`;
    bucket.set(key, (bucket.get(key) || 0) + 1);
  }
  const density = (x, z) => {
    let c = 0;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) c += bucket.get(`${Math.floor(x / cell) + dx},${Math.floor(z / cell) + dz}`) || 0;
    }
    return c;
  };

  // ── ACT I: the lone bender at the edge of a vast arena — salute, bow, opening form ──
  segs.push({ t0: 0, t1: T_JUMP, type: 'keys', x: START.x, z: START.z, yaw0: Math.PI, yaw1: Math.PI,
    keys: [[0, 'ATTENTION'], [6.5, 'ATTENTION'], [7.0, 'SALUTE'], [7.7, 'SALUTE_BOW'], [8.9, 'SALUTE_BOW'], [9.5, 'SALUTE'],
      [10.3, 'ATTENTION'], [T_FORM, 'BREATHE'], [12.7, 'OPEN_RAISE'], [13.9, 'OPEN_RAISE'], [T_PRESS, 'PRESS'], [15.1, 'PRESS'], [T_JUMP, 'CROUCH']] });
  const levitate = { x: START.x, z: START.z, t0: 11.4, tDrop: T_PRESS - 0.14, count: 52 };
  rumbles.push({ t0: 11.4, t1: T_PRESS, amp: 0.22 });
  addHit(T_PRESS + 0.05, START.x, START.z, 0.6, null, 0.05);
  addRing(T_PRESS + 0.05, START.x, START.z, 10, 0.6);
  addBurst(T_PRESS + 0.05, START.x, START.z, 8, 0.32);

  // ── ACT II: gathering leap, seismic stomp → every line in the arena breaks the surface ──
  segs.push({ t0: T_JUMP, t1: T_STOMP, type: 'flight', kind: 'stompjump', ax: START.x, az: START.z, bx: START.x, bz: START.z,
    apex: 3.4, y0: 0, yaw: Math.PI });
  segs.push({ t0: T_STOMP, t1: T_ACT3, type: 'keys', x: START.x, z: START.z, yaw0: Math.PI, yaw1: Math.PI,
    keys: [[0, 'STOMP'], [2.4, 'STOMP'], [3.6, 'READY']] });
  addHit(T_STOMP, START.x, START.z, 1.5, 'invert', 0.22);
  addBurst(T_STOMP, START.x, START.z, 24, 0.55, 1.5);
  cracks.push({ t: T_STOMP, x: START.x, z: START.z, size: 30, life: 26 });
  addRing(T_STOMP, START.x, START.z, SHOCK_SPEED, rMax / SHOCK_SPEED + 0.4);
  addRing(T_STOMP + 0.06, START.x, START.z, 26, 0.7);
  rumbles.push({ t0: T_STOMP + 0.2, t1: T_STOMP + rMax / SHOCK_SPEED, amp: 0.3 });
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(pieces[i].x - START.x, pieces[i].z - START.z);
    tPartial[i] = T_STOMP + d / SHOCK_SPEED + pieces[i].rnd * 0.05;
  }
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 44))) {
    addBurst(tPartial[i] + 0.04, pieces[i].x, pieces[i].z, 3, 0.36);
  }

  // ── ACT III: the bending tour — run the maze as it grows, vault its walls, surf, one district per form ──
  prepPieces(pieces);
  const index = new PieceIndex(pieces);
  const K = clamp(Math.round(cfg.beats * opts.beatDensity), 2, 10);
  const { centers, assign } = kmeans(pieces, K, START, rand);
  const order = [];
  {
    const left = centers.map((c, i) => i);
    let cur = START;
    while (left.length) {
      let bi = 0;
      let bd = Infinity;
      for (let j = 0; j < left.length; j++) {
        const c = centers[left[j]];
        const d = Math.hypot(c.x - cur.x, c.z - cur.z);
        if (d < bd) { bd = d; bi = j; }
      }
      order.push(left[bi]);
      cur = centers[left[bi]];
      left.splice(bi, 1);
    }
  }
  const nav = new NavGrid(boardW, boardD);
  const halfW = boardW / 2 + 1.2 * U;
  const halfD = boardD / 2 + 1.2 * U;
  const vaultApex = WALL_H * opts.wallHeight * 1.15 + 1.2;

  // Pass 1 (geometry): a clear stance beside each district, and a route there through the walls raised so far
  const legsPlan = [];
  const waypoints = [];
  const targetLen = 8 * Math.max(2.5, ACT3_WINDOW / order.length - WIND_T - TECH_T - 1.2);
  {
    let from = { ...START };
    order.forEach((ci, k) => {
      const C = centers[ci];
      const toCenter = Math.hypot(C.x, C.z) > 3 ? Math.atan2(-C.z, -C.x) : Math.atan2(from.z - C.z, from.x - C.x);
      let best = null;
      let bestScore = Infinity;
      for (let a = 0; a < 24; a++) {
        const ang = (a / 24) * TAU;
        for (const r of [2.2 * U, 3.0 * U, 3.8 * U, 4.8 * U]) {
          const x = C.x + Math.cos(ang) * r;
          const z = C.z + Math.sin(ang) * r;
          if (Math.abs(x) > halfW || Math.abs(z) > halfD) continue;
          const cl = index.clearance(x, z, L_CLEAR + 1);
          const score = (cl < L_CLEAR ? 60 + (L_CLEAR - cl) * 40 : 0) + (1 - Math.cos(ang - toCenter)) * 2.0 + (r / U) * 0.35;
          if (score < bestScore) { bestScore = score; best = { x, z }; }
        }
      }
      const L = best || { x: C.x, z: C.z + 2.5 * U };
      let route = planRoute(nav, from, L);
      let mode = cfg.travel[k % cfg.travel.length];
      // Short hop? Thread the run back through the maze already standing: in one side, out the other.
      if (route && mode !== 'launch' && route.runLen < targetLen * 0.6) {
        let bestErr = Math.abs(route.runLen - targetLen);
        const inDx = L.x - from.x;
        const inDz = L.z - from.z;
        for (const W of waypoints.slice(-12)) {
          const ax = W.x - from.x;
          const az = W.z - from.z;
          const bx = L.x - W.x;
          const bz = L.z - W.z;
          // no dead-end doubling back
          if ((ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) + 1e-6) < -0.35) continue;
          if (Math.hypot(ax, az) + Math.hypot(bx, bz) < Math.hypot(inDx, inDz) + 4) continue;
          const r1 = planRoute(nav, from, W);
          const r2 = planRoute(nav, W, L);
          if (!r1 || !r2 || r1.vaults + r2.vaults > 1) continue;
          const err = Math.abs(r1.runLen + r2.runLen - targetLen);
          if (err < bestErr) { bestErr = err; route = joinRoutes(r1, r2); }
        }
      }
      if (!route || route.vaults > 2 || route.maxVault > 10) mode = 'launch';
      if (mode === 'surf' && (route.vaults || route.runLen < 8)) mode = 'run';
      legsPlan.push({ ci, C, L, route, mode, arrive: cfg.arrive[k % cfg.arrive.length], kind: cfg.flights[k % cfg.flights.length] });
      for (let i = 0; i < n; i++) if (assign[i] === ci) nav.addPiece(pieces[i]);
      // open corridors inside this freshly raised district become waypoints for later runs
      let added = 0;
      for (let a = 0; a < 16 && added < 3; a += 2) {
        for (const r of [0.7 * U, 1.4 * U, 2.1 * U]) {
          const x = C.x + Math.cos((a / 16) * TAU + k) * r;
          const z = C.z + Math.sin((a / 16) * TAU + k) * r;
          if (nav.blockedAt(x, z) || index.clearance(x, z, NAV_CLEAR + 1) < NAV_CLEAR + 0.4) continue;
          waypoints.push({ x, z });
          added++;
          break;
        }
      }
      from = L;
    });
  }

  // Pacing: one shared sprint speed so the whole tour fills its window without rushing
  let runSum = 0;
  let fixed = 0;
  for (const lp of legsPlan) {
    fixed += WIND_T + TECH_T;
    if (lp.mode === 'launch') fixed += 2.2;
    else {
      runSum += lp.route.runLen;
      fixed += lp.route.vaults * 1.9 + 1.2;
    }
  }
  const runTime = Math.max(4, ACT3_WINDOW - fixed);
  const vRun = clamp(runSum / runTime, 6.5, 10.5);
  const slack = clamp((runTime - runSum / vRun) / legsPlan.length, 0, 2.2);

  // Pass 2 (timeline)
  const raised = new Uint8Array(centers.length);
  const partNear = (x, z) => {
    let c = 0;
    index.near(x, z, 2.2, (i) => { if (!raised[assign[i]]) c++; });
    return Math.min(1, c / 3);
  };
  let cursor = T_ACT3;
  let prev = { ...START };
  let prevYaw = Math.PI;
  legsPlan.forEach((lp, k) => {
    const { ci, C, L } = lp;
    const b0 = cursor;
    const side = k % 2 ? 1 : -1;
    const faceYaw = Math.atan2(C.x - L.x, C.z - L.z);
    const dist = Math.max(0.01, Math.hypot(L.x - prev.x, L.z - prev.z));
    let travelYaw = Math.atan2(L.x - prev.x, L.z - prev.z);
    let tLand;
    let tFly = 0;
    let apex = 0;
    let arrivePose = 'LAND';
    let track = null;
    cuts.push(b0);
    if (lp.mode === 'launch') {
      // a stone column erupts under the bender's feet and catapults them over the maze
      const tAir0 = b0 + WIND_T;
      segs.push({ t0: b0, t1: tAir0, type: 'keys', x: prev.x, z: prev.z, yaw0: prevYaw, yaw1: travelYaw, turn: [0, 0.9 * WIND_T],
        keys: [[0, 'READY'], [WIND_T, 'CROUCH']] });
      const PH = 2.6;
      const tUp = 0.28;
      segs.push({ t0: tAir0, t1: tAir0 + tUp, type: 'keys', x: prev.x, z: prev.z, yaw0: travelYaw, yaw1: travelYaw,
        lift: [0, tUp * 0.85, PH], keys: [[0, 'CROUCH'], [tUp * 0.7, 'LAUNCH']] });
      pillars.push({ t: tAir0, x: prev.x, z: prev.z, h: PH, rise: tUp * 0.85, hold: tUp + 1.0, sink: 0.9, r: 1.0 });
      addHit(tAir0, prev.x, prev.z, 0.6, null, 0.04);
      addBurst(tAir0, prev.x, prev.z, 10, 0.36, 1.2);
      addRing(tAir0, prev.x, prev.z, 14, 0.5);
      tFly = tAir0 + tUp;
      apex = Math.max(clamp(7 + dist * 0.22, 8, 15), vaultApex + 2);
      tLand = tFly + clamp(1.2 + dist * 0.035, 1.4, 2.3);
      segs.push({ t0: tFly, t1: tLand, type: 'flight', kind: lp.kind, ax: prev.x, az: prev.z, bx: L.x, bz: L.z, apex, y0: PH, yaw: travelYaw, warp: 0.35 });
      cuts.push(tFly + 0.12, tLand);
      addBurst(tLand, L.x, L.z, 14, 0.42, 1.3);
      addRing(tLand, L.x, L.z, 12, 0.5);
      addHit(tLand, L.x, L.z, 0.75, null, 0.06);
      cracks.push({ t: tLand, x: L.x, z: L.z, size: 9, life: 5 });
    } else {
      // grounded: sprint the route, part the ridges, vault the walls, arrive with a slide / roll / aerial / stop
      const legs = lp.route.legs;
      const l0 = legs.find((l) => l.type === 'vault' || polyLen(l.pts) > 0.3);
      const yaw0 = l0.type === 'vault' ? Math.atan2(l0.b.x - l0.a.x, l0.b.z - l0.a.z) : Math.atan2(l0.pts[1].x - l0.pts[0].x, l0.pts[1].z - l0.pts[0].z);
      const tTrack = b0 + WIND_T;
      segs.push({ t0: b0, t1: tTrack, type: 'keys', x: prev.x, z: prev.z, yaw0: prevYaw, yaw1: yaw0, turn: [0, 0.9 * WIND_T],
        keys: [[0, 'READY'], [WIND_T, 'READY']] });
      track = simulateTrack(tTrack, legs, { v: vRun, surf: lp.mode === 'surf', arrive: lp.arrive, yaw0, vaultApex, partNear });
      segs.push({ t0: tTrack, t1: track.t1, type: 'track', S: track.S });
      for (const pl of track.ev.pillars) pillars.push(pl);
      for (const h of track.ev.hits) addHit(...h);
      for (const bu of track.ev.bursts) addBurst(...bu);
      for (const rg of track.ev.rings) addRing(...rg);
      if (track.ev.wake.length) wakes.push({ pts: track.ev.wake, seed: k * 7.7 + 1.3 });
      tLand = track.t1;
      travelYaw = track.endYaw;
      arrivePose = { slide: 'CROUCH', aland: 'LAND', surfoff: 'LAND', vland: 'READY' }[track.endKind] || 'READY';
      const dur = tLand - tTrack;
      if (dur > 2.8) cuts.push(tTrack + dur * 0.42, tTrack + dur * 0.78);
      else cuts.push(tTrack + dur * 0.7);
      cuts.push(tLand);
      if (track.endKind === 'slide') addRing(tLand - 0.1, L.x, L.z, 9, 0.4);
    }

    // The bend: heave the district out of the ground, ordered by the technique's motion
    const tech = cfg.techniques[k % cfg.techniques.length];
    const def = TECHNIQUES[tech];
    const T = TECH_T + slack;
    const keys = def.keys.map(([tk, p]) => [tk * T,
      typeof p === 'function' ? ((fn) => (tt) => fn(tt / T))(p) : p === 'LAND' && tk < 0.25 ? arrivePose : p]);
    const tEnd = tLand + T;
    segs.push({ t0: tLand, t1: tEnd, type: 'keys', x: L.x, z: L.z, yaw0: travelYaw, yaw1: faceYaw,
      turn: [0.08 * T, 0.24 * T], keys, spin: def.spin ? [def.spin[0] * T, def.spin[1] * T, def.spin[2]] : null });
    const tMain = tLand + def.main * T;
    const dirx = Math.sin(faceYaw);
    const dirz = Math.cos(faceYaw);
    let origin = { x: L.x, z: L.z };
    let speed = RAISE_SPEED;
    let t0 = tMain;
    let boulder = null;
    if (tech === 'boulder') {
      const tPop = tLand + def.pop * T;
      const fx = L.x + dirx * 2.7;
      const fz = L.z + dirz * 2.7;
      const tImpact = tMain + Math.hypot(C.x - fx, C.z - fz) / 34;
      boulder = { tPop, tLaunch: tMain, tImpact, ax: fx, az: fz, bx: C.x, bz: C.z };
      boulders.push(boulder);
      addBurst(tPop, fx, fz, 6, 0.26);
      addRing(tPop, fx, fz, 9.5, 0.3);
      origin = { x: C.x, z: C.z };
      speed = RAISE_SPEED * 1.15;
      t0 = tImpact;
      addHit(tImpact, C.x, C.z, 1.15, def.impact, 0.12);
      addBurst(tImpact, C.x, C.z, 20, 0.5, 1.4);
      addRing(tImpact, C.x, C.z, 16, 0.7);
      cracks.push({ t: tImpact, x: C.x, z: C.z, size: 14, life: 5 });
    } else {
      addHit(tMain, L.x + dirx * 1.5, L.z + dirz * 1.5, def.heavy ? 1.0 : 0.6, def.impact, def.heavy ? 0.12 : 0);
      addRing(tMain, L.x, L.z, 14, 0.6);
    }
    if (tech === 'wave') {
      const st = 1.35 * U * 0.8;
      spikeWaves.push({ t: tMain, x: L.x + dirx * 2.6, z: L.z + dirz * 2.6, dx: dirx, dz: dirz, step: st,
        maxDist: Math.hypot(C.x - L.x, C.z - L.z) + 3 * U, phase: rand() * TAU,
        freq: (0.58 + rand() * 0.24) / (U * 0.8), amp: (1.1 + rand() * 0.4) * U * 0.8 });
      speed = RAISE_SPEED * 1.25;
    }
    let dMin = Infinity;
    for (let i = 0; i < n; i++) {
      if (assign[i] === ci) dMin = Math.min(dMin, Math.hypot(pieces[i].x - origin.x, pieces[i].z - origin.z));
    }
    let counter = 0;
    for (let i = 0; i < n; i++) {
      if (assign[i] !== ci) continue;
      const p = pieces[i];
      let delay;
      if (tech === 'raise') delay = p.rnd * 0.22;
      else if (tech === 'wall') delay = p.rnd * 0.1;
      else if (tech === 'sweep') {
        const ang = Math.atan2(p.x - L.x, p.z - L.z) - faceYaw;
        const rel = Math.atan2(Math.sin(ang), Math.cos(ang));
        delay = clamp01((-rel + 1.4) / 2.8) * 0.55 * T + p.rnd * 0.05;
      } else if (tech === 'spin') {
        const ang = Math.atan2(p.x - L.x, p.z - L.z) - faceYaw;
        const rel = ((ang % TAU) + TAU) % TAU;
        delay = (rel / TAU) * ((def.spin[1] - def.spin[0]) * T / def.spin[2]) + p.rnd * 0.04;
      } else delay = (Math.hypot(p.x - origin.x, p.z - origin.z) - dMin) / speed + p.rnd * 0.05;
      tFull[i] = t0 + delay;
      if (counter++ % 7 === 0) addBurst(tFull[i] + 0.05, p.x, p.z, 4, 0.32);
    }
    raised[ci] = 1;
    const style = tech === 'boulder' || tech === 'wave' ? 'ots' : ['ots', 'wide', 'orbit'][k % 3];
    shots.push({ b0, tFly, tLand, tEnd, tBend: t0, ax: prev.x, az: prev.z, L, C, side, faceYaw, travelYaw, boulder, mode: lp.mode, apex, style,
      track: track ? { t0: b0 + WIND_T, t1: track.t1 } : null });
    cursor = tEnd;
    prev = { x: L.x, z: L.z };
    prevYaw = faceYaw;
  });

  // Acts IV & V follow the tour, however long the routes made it
  const T_CLIMAX = cursor;
  const T_RETURN_LAND = T_CLIMAX + ACT_TAIL.climax;
  const T_SALUTE2 = T_CLIMAX + ACT_TAIL.salute;
  const T_CRANE = [T_CLIMAX + ACT_TAIL.crane[0], T_CLIMAX + ACT_TAIL.crane[1]];
  const T_FADE = [T_CLIMAX + ACT_TAIL.fade[0], T_CLIMAX + ACT_TAIL.fade[1]];
  const T_SHIMMER = [T_CLIMAX + ACT_TAIL.shimmer[0], T_CLIMAX + ACT_TAIL.shimmer[1]];
  const NATURAL = T_CLIMAX + ACT_TAIL.end;

  // ── ACT IV: a giant pillar hurls the bender skyward; slow-motion flight; super-stomp locks it all ──
  const retYaw = Math.atan2(START.x - prev.x, START.z - prev.z);
  const tUpC = T_CLIMAX + 0.75;
  const tFlyC = tUpC + 0.36;
  const PHC = 4.2;
  segs.push({ t0: T_CLIMAX, t1: tUpC, type: 'keys', x: prev.x, z: prev.z, yaw0: prevYaw, yaw1: retYaw, turn: [0, 0.45],
    keys: [[0, 'READY'], [0.3, 'GATHER'], [0.75, 'CROUCH']] });
  segs.push({ t0: tUpC, t1: tFlyC, type: 'keys', x: prev.x, z: prev.z, yaw0: retYaw, yaw1: retYaw,
    lift: [0, 0.3, PHC], keys: [[0, 'CROUCH'], [0.24, 'LAUNCH']] });
  pillars.push({ t: tUpC, x: prev.x, z: prev.z, h: PHC, rise: 0.3, hold: 2.6, sink: 1.2, r: 1.5 });
  addHit(tUpC, prev.x, prev.z, 0.9, 'emerald', 0.1);
  addBurst(tUpC, prev.x, prev.z, 16, 0.45, 1.4);
  addRing(tUpC, prev.x, prev.z, 16, 0.7);
  const climaxWarp = 0.72;
  segs.push({ t0: tFlyC, t1: T_RETURN_LAND, type: 'flight', kind: 'climax', ax: prev.x, az: prev.z, bx: START.x, bz: START.z,
    apex: 17, y0: PHC, yaw: retYaw, warp: climaxWarp });
  const tCutC = tFlyC + invertMonotone((k) => warpFlight(k, climaxWarp), 0.8) * (T_RETURN_LAND - tFlyC);
  const climax = { tUp: tUpC, tFly: tFlyC, tCut: tCutC, ax: prev.x, az: prev.z, yaw: retYaw };
  cuts.push(T_CLIMAX, tFlyC + 0.1, tCutC, T_RETURN_LAND + 0.9, T_SALUTE2, T_CRANE[0]);

  // ── ACT V: the landing that locks everything, then salute & bow before the finished masterpiece ──
  segs.push({ t0: T_RETURN_LAND, t1: NATURAL + 1, type: 'keys', x: START.x, z: START.z, yaw0: retYaw, yaw1: 0, turn: [1.1, 2.0],
    keys: [[0, 'LAND'], [0.9, 'LAND'], [1.5, 'READY'], [2.2, 'ATTENTION'], [2.7, 'SALUTE'], [3.2, 'SALUTE_BOW'],
      [4.3, 'SALUTE_BOW'], [4.8, 'SALUTE'], [5.3, 'ATTENTION'], [5.9, 'HERO']] });
  addHit(T_RETURN_LAND, START.x, START.z, 1.8, 'invert', 0.3);
  addHit(T_RETURN_LAND + 0.45, START.x, START.z, 1.0, 'emerald', 0.14);
  addBurst(T_RETURN_LAND, START.x, START.z, 26, 0.6, 1.7);
  addRing(T_RETURN_LAND, START.x, START.z, LOCK_SPEED, rMax / LOCK_SPEED + 0.5);
  addRing(T_RETURN_LAND + 0.08, START.x, START.z, 16, 0.9);
  cracks.push({ t: T_RETURN_LAND, x: START.x, z: START.z, size: 34, life: 5.5 });
  rumbles.push({ t0: T_RETURN_LAND + 0.3, t1: T_RETURN_LAND + 2.4, amp: 0.35 });
  let rC = 1;
  for (const p of pieces) rC = Math.max(rC, Math.hypot(p.x, p.z));
  for (let i = 0; i < n; i++) {
    const p = pieces[i];
    tFull[i] = Math.min(tFull[i], T_RETURN_LAND + Math.hypot(p.x - START.x, p.z - START.z) / LOCK_SPEED);
    tGather[i] = T_RETURN_LAND + 0.5 + 1.1 * (1 - Math.hypot(p.x, p.z) / rC); // converging pulse
  }

  // Hit-stops: action time freezes while real time keeps flowing
  hits.sort((a, b) => a.t - b.t);
  holds.sort((a, b) => a.t - b.t);
  const holdSum = holds.reduce((s, h) => s + h.len, 0);
  const realOf = (t) => {
    let before = 0;
    for (const h of holds) if (h.t < t - 1e-9) before += h.len;
    return (t + before) / (NATURAL + holdSum);
  };
  for (const hit of hits) {
    const hd = holds.find((h) => Math.abs(h.t - hit.t) < 1e-9);
    hit.r = realOf(hit.t);
    hit.holdR = hd ? hd.len / (NATURAL + holdSum) : 0;
  }
  bursts.sort((a, b) => a.t - b.t);
  cuts.sort((a, b) => a - b);
  // the tour is one continuous take: no cuts between T_ACT3 and the climax
  for (let i = cuts.length - 1; i >= 0; i--) if (cuts[i] > T_ACT3 + 1e-6 && cuts[i] < T_CLIMAX - 1e-6) cuts.splice(i, 1);
  return { START, segs, hits, holds, holdSum, bursts, rings, boulders, spikeWaves, pillars, wakes, cracks, rumbles, levitate,
    climax, cuts, shots, tPartial, tFull, tGather, cfg, index, natural: NATURAL, T: { T_CLIMAX, T_RETURN_LAND, T_SALUTE2, T_CRANE, T_FADE, T_SHIMMER },
    // facial expression: big grin for the bows, focused battle face for the bending
    faceKeys: {
      battle: [[0, 0], [T_FORM - 0.4, 0], [T_FORM + 0.6, 0.65], [T_JUMP - 0.3, 1], [T_RETURN_LAND + 1.4, 1], [T_RETURN_LAND + 2.1, 0]],
      grin: [[0, 0], [6.3, 0], [6.9, 1], [10.2, 1], [T_FORM - 0.2, 0], [T_RETURN_LAND + 1.9, 0], [T_RETURN_LAND + 2.5, 1]]
    } };
}

function realToAction(plan, r) {
  let x = r * (plan.natural + plan.holdSum);
  for (const h of plan.holds) {
    if (x < h.t) return x;
    if (x < h.t + h.len) return h.t;
    x -= h.len;
  }
  return Math.min(plan.natural, x);
}

/** Bender root position, facing yaw, pose and body (pelvis-pivot) rotation at action time t. */
function sampleBender(plan, t) {
  let s = plan.segs[plan.segs.length - 1];
  for (const seg of plan.segs) {
    if (t < seg.t1) { s = seg; break; }
  }
  const lt = Math.max(0, t - s.t0);
  const out = { x: 0, y: 0, z: 0, yaw: 0, pose: null, body: null, mode: s.type, slab: 0, drop: 0 };
  if (s.type === 'track') {
    const S = s.S;
    const f = (t - s.t0) * TRACK_HZ;
    const i = clamp(Math.floor(f), 0, S.length - 2);
    const u = clamp01(f - i);
    const A = S[i];
    const B = S[i + 1];
    out.x = lerp(A.x, B.x, u);
    out.y = lerp(A.y, B.y, u);
    out.z = lerp(A.z, B.z, u);
    out.yaw = lerpAngle(A.yaw, B.yaw, u);
    out.pose = trackPose(A, B, u, t);
    out.body = A.body && B.body ? A.body.map((v, j) => lerp(v, B.body[j], u)) : A.body;
    out.drop = lerp(A.drop, B.drop, u);
    out.kind = A.kind;
    out.slab = A.kind === 'surf' ? lerp(A.k, B.k, u) : 0;
  } else if (s.type === 'keys') {
    out.x = s.x;
    out.z = s.z;
    out.y = s.lift ? s.lift[2] * easeOutCubic(span(lt, s.lift[0], s.lift[1])) : 0;
    out.yaw = s.turn ? lerpAngle(s.yaw0, s.yaw1, smooth(span(lt, s.turn[0], s.turn[1]))) : s.yaw1;
    out.pose = seqPose(s.keys, lt);
    if (s.spin) out.body = [0, smooth(span(lt, s.spin[0], s.spin[1])) * TAU * s.spin[2], 0];
  } else if (s.type === 'run') {
    const k = clamp01((t - s.t0) / (s.t1 - s.t0));
    const e = smooth(k);
    out.x = lerp(s.ax, s.bx, e);
    out.z = lerp(s.az, s.bz, e);
    out.yaw = s.yaw;
    const dist = Math.hypot(s.bx - s.ax, s.bz - s.az) * e;
    const m = smooth(span(k, 0, 0.15)) * (1 - smooth(span(k, 0.85, 1)));
    const run = runPose((dist / 0.62) * Math.PI * 0.5, m);
    out.pose = k > 0.85 ? lerpPose(run, POSES.LAND, smooth(span(k, 0.85, 1))) : run;
  } else if (s.type === 'surf') {
    const k = clamp01((t - s.t0) / (s.t1 - s.t0));
    const e = smooth(k);
    out.x = lerp(s.ax, s.bx, e);
    out.z = lerp(s.az, s.bz, e);
    out.yaw = s.yaw;
    const ride = smooth(span(k, 0, 0.1)) * (1 - smooth(span(k, 0.9, 1)));
    out.y = SLAB_TOP * ride;
    out.slab = ride;
    const flow = Math.sin(t * 5.5);
    const sp = clonePose(POSES.SURF);
    sp.lArm[0] += flow * 0.35;
    sp.rArm[0] -= flow * 0.3;
    sp.chest[1] += flow * 0.08;
    sp.hip[1] += Math.sin(t * 3.1) * 0.03;
    out.pose = k < 0.12 ? lerpPose(POSES.CROUCH, sp, smooth(k / 0.12)) : k > 0.88 ? lerpPose(sp, POSES.LAND, smooth((k - 0.88) / 0.12)) : sp;
    out.body = [0.06, 0, Math.sin(t * 1.7) * 0.07];
  } else {
    const k0 = clamp01((t - s.t0) / (s.t1 - s.t0));
    const k = warpFlight(k0, s.warp);
    out.x = lerp(s.ax, s.bx, k);
    out.z = lerp(s.az, s.bz, k);
    out.y = (s.y0 || 0) * (1 - k) + 4 * s.apex * k * (1 - k);
    out.yaw = s.yaw;
    const flip = smooth(span(k, 0.08, 0.85));
    switch (s.kind) {
      case 'frontflip':
        out.body = [flip * TAU, 0, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.12, 'TUCK'], [0.7, 'TUCK'], [0.9, 'LAND_PREP']], k);
        break;
      case 'backflip':
        out.body = [-flip * TAU, 0, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.12, 'TUCK'], [0.7, 'TUCK'], [0.9, 'LAND_PREP']], k);
        break;
      case 'double':
        out.body = [flip * TAU * 2, 0, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.1, 'TUCK'], [0.78, 'TUCK'], [0.92, 'LAND_PREP']], k);
        break;
      case 'twist':
        out.body = [-flip * TAU, flip * TAU, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.14, 'LAYOUT'], [0.76, 'LAYOUT'], [0.92, 'LAND_PREP']], k);
        break;
      case 'corkscrew': {
        const tw = smooth(span(k, 0.08, 0.88));
        out.body = [Math.sin(Math.min(1, k * 1.15) * Math.PI) * 1.2, tw * TAU * 2, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.14, 'LAYOUT'], [0.75, 'LAYOUT'], [0.92, 'LAND_PREP']], k);
        break;
      }
      case 'aerial':
        out.body = [0, 0, flip * TAU];
        out.pose = seqPose([[0, 'CROUCH'], [0.14, 'SPREAD'], [0.72, 'SPREAD'], [0.9, 'LAND_PREP']], k);
        break;
      case 'stompjump':
        out.body = [-Math.sin(k * Math.PI) * 0.18, 0, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.2, 'STOMP_LIFT'], [0.72, 'STOMP_LIFT'], [0.9, 'LAND_PREP'], [1, 'STOMP']], k);
        break;
      case 'climax': {
        // tucked flip up, spread-eagle spin hanging at the apex, tucked flip down
        const f1 = smooth(span(k, 0.04, 0.38));
        const tw = smooth(span(k, 0.38, 0.62));
        const f2 = smooth(span(k, 0.62, 0.9));
        out.body = [(f1 + f2) * TAU, tw * TAU * 2, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.1, 'TUCK'], [0.33, 'TUCK'], [0.42, 'SPREAD'], [0.58, 'SPREAD'], [0.66, 'TUCK'],
          [0.86, 'TUCK'], [0.95, 'LAND_PREP']], k);
        break;
      }
      default: // leap
        out.body = [Math.sin(k * Math.PI) * 0.35, 0, 0];
        out.pose = seqPose([[0, 'CROUCH'], [0.16, 'SPREAD'], [0.6, 'LAYOUT'], [0.88, 'LAND_PREP']], k);
    }
  }
  return out;
}

/* ───────────────────────── Camera direction (pure) ───────────────────────── */

const bez = (a, b, c, d, u) => {
  const v = 1 - u;
  return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
};

function shotAt(plan, t, src) {
  const { T_CLIMAX, T_RETURN_LAND, T_SALUTE2, T_CRANE } = plan.T;
  const S = plan.START;
  const R = src.boardR;
  const pos = [0, 0, 0];
  const look = [0, 0, 0];
  let up = [0, 1, 0];
  let fov = 45;
  const set = (a, x, y, z) => { a[0] = x; a[1] = y; a[2] = z; };
  const SAL0 = [S.x - 3.4, 2.1, S.z - 6.8];
  if (t < T_ESTABLISH) {
    // grand aerial establishing shot: swoop from high over the far side, across the vast empty arena, down to the lone bender
    const u = smooth(t / T_ESTABLISH);
    const P0 = [-1.5 * R, 1.05 * R, -2.1 * R];
    const P1 = [-0.9 * R, 0.55 * R, -0.7 * R];
    const P2 = [S.x - 10, 5, S.z - 22];
    set(pos, bez(P0[0], P1[0], P2[0], SAL0[0], u), bez(P0[1], P1[1], P2[1], SAL0[1], u), bez(P0[2], P1[2], P2[2], SAL0[2], u));
    const lk = smooth(span(t, 1.2, 5.6));
    set(look, lerp(0, S.x, lk), lerp(0, 1.45, lk), lerp(-0.1 * R, S.z, lk));
    fov = lerp(52, 38, u);
  } else if (t < T_FORM) {
    // slow dolly into the salute and bow
    const k = span(t, T_ESTABLISH, T_FORM);
    set(pos, lerp(SAL0[0], S.x - 1.3, k), lerp(SAL0[1], 1.75, k), lerp(SAL0[2], S.z - 3.7, k));
    set(look, S.x, 1.45, S.z);
    fov = lerp(38, 34, k);
  } else if (t < T_JUMP) {
    // low orbit as pebbles lift into the air around the bender
    const k = span(t, T_FORM, T_JUMP);
    const a = lerp(-0.9, 0.75, smooth(k));
    const r = lerp(8.5, 10.5, k);
    set(pos, S.x + Math.sin(a) * r, lerp(0.9, 2.4, k), S.z - Math.cos(a) * r);
    set(look, S.x, lerp(1.9, 2.3, k), S.z);
    fov = 46;
  } else if (t < T_STOMP) {
    const b = sampleBender(plan, t);
    set(pos, S.x + 4.4, 0.7, S.z - 5.4);
    set(look, b.x, b.y + 1.3, b.z);
    fov = 46;
  } else if (t < T_WIDE) {
    // side-on at the stomp, ridges erupting across the arena behind
    set(pos, S.x + 8.5, 1.2, S.z - 1.2);
    set(look, S.x, 1.2, S.z - 2.4);
    fov = 50;
  } else if (t < T_ACT3) {
    // high wide shot riding behind the shockwave as it rolls across the whole artwork
    const k = smooth(span(t, T_WIDE, T_ACT3));
    set(pos, S.x + lerp(9, 18, k), lerp(10, 27, k), S.z + lerp(12, 22, k));
    set(look, 0, 0, Math.max(-src.boardD * 0.3, S.z - 10 - SHOCK_SPEED * (t - T_STOMP) * 0.6));
    fov = 52;
  } else if (t < T_CLIMAX) {
    // One continuous take: a slow three-quarter orbit that follows the bender through the maze, swings to
    // frame each form, and pulls back and up as that district of stone rises.
    const shots = plan.shots;
    let k = shots.findIndex((q) => t < q.tEnd);
    if (k < 0) k = shots.length - 1;
    const sh = shots[k];
    const ps = shots[k - 1];
    const angOf = (q) => q.faceYaw + Math.PI + q.side * 0.8;
    const a0 = ps ? angOf(ps) : Math.atan2(18, 22);
    const travel = smooth(span(t, sh.b0, sh.tLand + 0.4));
    const ang = lerpAngle(a0, angOf(sh), travel) + Math.sin(t * 0.17) * 0.22;
    const b = sampleBender(plan, t);
    const rise = smooth(span(t, sh.tBend - 0.3, sh.tEnd));
    const widen = ps ? 1 - smooth(span(t, sh.b0, sh.b0 + 2.2)) : 0;
    const w = Math.max(rise, widen);
    let sx = b.x;
    let sz = b.z;
    if (widen > 0) {
      sx += (lerp(ps.L.x, ps.C.x, 0.5) - b.x) * widen * 0.8;
      sz += (lerp(ps.L.z, ps.C.z, 0.5) - b.z) * widen * 0.8;
    }
    if (rise > 0) {
      sx += (lerp(sh.L.x, sh.C.x, 0.5) - sx) * rise * 0.8;
      sz += (lerp(sh.L.z, sh.C.z, 0.5) - sz) * rise * 0.8;
    }
    const radius = lerp(11, 22, w);
    set(pos, sx + Math.sin(ang) * radius, lerp(5.8, 13, w) + b.y * 0.35, sz + Math.cos(ang) * radius);
    set(look, sx, 1.0 + b.y * 0.6, sz);
    fov = lerp(48, 52, w);
  } else if (t < T_RETURN_LAND + 0.9) {
    const c = plan.climax;
    const b = sampleBender(plan, t);
    const dx = Math.sin(c.yaw);
    const dz = Math.cos(c.yaw);
    if (t < c.tFly + 0.1) {
      // worm's-eye as the giant pillar erupts
      set(pos, c.ax - dz * 7 - dx * 4, 0.8, c.az + dx * 7 - dz * 4);
      set(look, b.x, b.y + 1.8, b.z);
      fov = 56;
    } else if (t < c.tCut) {
      // bullet-time orbit around the bender hanging in the sky
      const k = span(t, c.tFly + 0.1, c.tCut);
      const a = c.yaw + Math.PI / 2 + k * Math.PI * 1.3;
      const r = lerp(8, 10.5, Math.sin(k * Math.PI));
      set(pos, b.x + Math.sin(a) * r, b.y + lerp(1.5, 3, k), b.z + Math.cos(a) * r);
      set(look, b.x, b.y + 1.0, b.z);
      fov = 46;
    } else {
      // the bender drops out of the sky in front of the stone maze
      set(pos, S.x + 6.5, 1.6, S.z + 10);
      set(look, b.x, Math.max(1.2, b.y * 0.8 + 1.0), b.z);
      fov = 50;
    }
  } else if (t < T_SALUTE2) {
    // the locking wave races back across the masterpiece behind the bender
    const k = smooth(span(t, T_RETURN_LAND + 0.9, T_SALUTE2));
    set(pos, S.x - lerp(6, 9, k), lerp(5, 11, k), S.z + lerp(11, 17, k));
    set(look, 0, 1, lerp(S.z - 6, S.z - 18, k));
    fov = 50;
  } else if (t < T_CRANE[0]) {
    // salute & bow, the towering stone artwork behind
    const k = span(t, T_SALUTE2, T_CRANE[0]);
    set(pos, S.x + lerp(-2.8, -1.7, k), lerp(1.95, 1.75, k), S.z + lerp(6.6, 4.4, k));
    set(look, S.x, 1.45, S.z);
    fov = lerp(40, 36, k);
  } else {
    // the long crane: up over the bender's head, back over the stone, into a perfect top-down frame
    const e = smooth(span(t, T_CRANE[0], T_CRANE[1]));
    const fovEnd = 40;
    const hTop = (src.boardD / 2) / Math.tan((fovEnd * Math.PI) / 360);
    const P0 = [S.x - 1.7, 1.75, S.z + 4.4];
    const P1 = [S.x - 1.2, 7, S.z + 9];
    const P2 = [0, hTop * 0.7, S.z * 0.9];
    const P3 = [0, hTop, 0];
    let px = bez(P0[0], P1[0], P2[0], P3[0], e);
    const py = bez(P0[1], P1[1], P2[1], P3[1], e);
    let pz = bez(P0[2], P1[2], P2[2], P3[2], e);
    const lk = smooth(span(e, 0.12, 0.85));
    let lx = lerp(S.x, 0, lk);
    const ly = lerp(1.45, 0, lk);
    let lz = lerp(S.z, 0, lk);
    const ue = smooth(span(e, 0.4, 0.92));
    let ux = 0;
    let uz = -ue;
    const phi = TAU * plan.cfg.finaleTurns * smooth(span(e, 0.25, 1));
    if (phi) {
      const c = Math.cos(phi);
      const s = Math.sin(phi);
      [px, pz] = [px * c - pz * s, px * s + pz * c];
      [lx, lz] = [lx * c - lz * s, lx * s + lz * c];
      [ux, uz] = [ux * c - uz * s, ux * s + uz * c];
    }
    set(pos, px, py, pz);
    set(look, lx, ly, lz);
    up = [ux, 1 - ue, uz];
    fov = lerp(36, fovEnd, e);
  }
  // keep roaming cameras inside the ring of standing stones
  if (t >= T_ACT3 && t < T_SALUTE2) {
    const lim = R + 11;
    const d = Math.hypot(pos[0], pos[2]);
    if (d > lim) {
      pos[0] *= lim / d;
      pos[2] *= lim / d;
      pos[1] += (d - lim) * 0.35;
    }
  }
  // never let raised stone sit between the lens and the subject: crane up and in until the view is clear
  if (t >= T_STOMP && t < T_CRANE[0]) {
    const sb = sampleBender(plan, t);
    const subj = [sb.x, sb.y + 1.2, sb.z];
    for (let it = 0; it < 9 && (viewBlocked(plan, t, src, pos, look) || viewBlocked(plan, t, src, pos, subj)); it++) {
      pos[1] += 1.3;
      pos[0] = lerp(pos[0], look[0], 0.1);
      pos[2] = lerp(pos[2], look[2], 0.1);
    }
  }
  return { pos, look, up, fov };
}

/** Height of a stone at action time t (ignoring the small easing overshoot). */
function stoneTop(plan, p, i, t) {
  if (t < plan.tPartial[i]) return 0;
  const h = p.h * options.wallHeight;
  return t >= plan.tFull[i] ? h * Math.min(1, (t - plan.tFull[i]) / 0.3 + PARTIAL) : h * PARTIAL;
}

/** Does any stone poke through the sight-line from look → camera (or swallow the camera itself)? */
function viewBlocked(plan, t, src, pos, look) {
  if (!plan.index) return false;
  const pieces = src.pieces;
  const N = 14;
  for (let s = 3; s <= N; s++) {
    const u = s / N;
    const x = lerp(look[0], pos[0], u);
    const y = lerp(look[1], pos[1], u);
    const z = lerp(look[2], pos[2], u);
    let hit = false;
    plan.index.near(x, z, s === N ? 1.0 : 0.35, (i) => {
      if (!hit && y < stoneTop(plan, pieces[i], i, t) + 0.35) hit = true;
    });
    if (hit) return true;
  }
  return false;
}

/** Lagged camera (deterministic "damping"): average recent shot samples, never across a cut. */
function cameraAt(plan, t, src) {
  let lastCut = 0;
  for (const c of plan.cuts) if (c <= t) lastCut = c;
  const tour = t > T_ACT3 && t < plan.T.T_CLIMAX;
  const N = tour ? 11 : 7;
  const win = tour ? 1.1 : 0.3;
  const acc = { pos: [0, 0, 0], look: [0, 0, 0], up: [0, 0, 0], fov: 0 };
  let wsum = 0;
  for (let i = 0; i < N; i++) {
    const s = shotAt(plan, Math.max(lastCut, t - (i / (N - 1)) * win), src);
    const wgt = 1 - i / N;
    for (let j = 0; j < 3; j++) {
      acc.pos[j] += s.pos[j] * wgt;
      acc.look[j] += s.look[j] * wgt;
      acc.up[j] += s.up[j] * wgt;
    }
    acc.fov += s.fov * wgt;
    wsum += wgt;
  }
  for (let j = 0; j < 3; j++) {
    acc.pos[j] /= wsum;
    acc.look[j] /= wsum;
    acc.up[j] /= wsum;
  }
  acc.fov /= wsum;
  return acc;
}

/* ───────────────────────── Scene construction (three.js) ───────────────────────── */

function stoneTexture(rand) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#6a604f';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2600; i++) {
    const sh = rand();
    g.fillStyle = sh < 0.35 ? 'rgba(28,25,22,0.35)' : sh < 0.7 ? 'rgba(140,128,108,0.3)' : 'rgba(72,95,76,0.2)';
    g.fillRect(rand() * 256, rand() * 256, 1 + rand() * 2.5, 1 + rand() * 2.5);
  }
  g.strokeStyle = 'rgba(22,20,18,0.45)';
  g.lineWidth = 1.2;
  for (let k = 0; k < 18; k++) {
    g.beginPath();
    let x = rand() * 256;
    let y = rand() * 256;
    g.moveTo(x, y);
    for (let s = 0; s < 5; s++) {
      x += (rand() - 0.5) * 50;
      y += (rand() - 0.5) * 50;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function speckleTexture(rand, base, specks, size = 256, count = 2600) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, size, size);
  for (let i = 0; i < count; i++) {
    g.fillStyle = specks[Math.floor(rand() * specks.length)];
    g.fillRect(rand() * size, rand() * size, 1 + rand() * 3, 1 + rand() * 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function bannerTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 320;
  const g = c.getContext('2d');
  g.fillStyle = '#166534';
  g.fillRect(0, 0, 128, 320);
  g.fillStyle = '#0f3d22';
  g.fillRect(0, 0, 128, 18);
  g.fillRect(0, 302, 128, 18);
  g.strokeStyle = '#facc15';
  g.lineWidth = 6;
  g.strokeRect(10, 26, 108, 268);
  // a gold mountain emblem
  g.fillStyle = '#facc15';
  g.beginPath();
  g.moveTo(22, 200);
  g.lineTo(52, 120);
  g.lineTo(70, 160);
  g.lineTo(84, 135);
  g.lineTo(106, 200);
  g.closePath();
  g.fill();
  g.beginPath();
  g.arc(64, 90, 16, 0, TAU);
  g.fill();
  // swallow-tailed hem
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  g.moveTo(30, 320);
  g.lineTo(64, 278);
  g.lineTo(98, 320);
  g.closePath();
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function skyMaterial(sunDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      top: { value: new THREE.Color(0x2c6bb8) },
      mid: { value: new THREE.Color(0x8cc2ea) },
      horizon: { value: new THREE.Color(0xf4dcb0) },
      sunDir: { value: sunDir.clone() }
    },
    vertexShader: `varying vec3 vDir;
      void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.2, h));
        c = mix(c, top, smoothstep(0.2, 0.8, h));
        if (h < 0.0) c = horizon * 0.92;
        float s = max(dot(d, normalize(sunDir)), 0.0);
        c += vec3(1.0, 0.88, 0.62) * (pow(s, 900.0) * 2.0 + pow(s, 14.0) * 0.22);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false
  });
}

function crackTexture(rand) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.strokeStyle = 'rgba(18,14,10,0.95)';
  g.lineCap = 'round';
  for (let i = 0; i < 13; i++) {
    let a = (i / 13) * TAU + (rand() - 0.5) * 0.4;
    let x = 256;
    let y = 256;
    let lw = 7;
    for (let s = 0; s < 9; s++) {
      a += (rand() - 0.5) * 0.7;
      const len = 14 + rand() * 18;
      g.beginPath();
      g.moveTo(x, y);
      x += Math.cos(a) * len;
      y += Math.sin(a) * len;
      g.lineWidth = lw;
      g.lineTo(x, y);
      g.stroke();
      if (rand() < 0.3) {
        g.lineWidth = lw * 0.6;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a + 1) * 22, y + Math.sin(a + 1) * 22);
        g.stroke();
      }
      lw *= 0.8;
    }
  }
  const grd = g.createRadialGradient(256, 256, 0, 256, 256, 60);
  grd.addColorStop(0, 'rgba(20,16,12,0.7)');
  grd.addColorStop(1, 'rgba(20,16,12,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function dustTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(64, 64, 4, 64, 64, 62);
  grd.addColorStop(0, 'rgba(226,212,184,0.95)');
  grd.addColorStop(0.55, 'rgba(196,178,146,0.55)');
  grd.addColorStop(1, 'rgba(160,140,110,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Displace vertices into raw, angular low-poly stone facets (shared positions move together). */
function sculptJaggedRock(geometry, radialJitter = 0.24, yJitter = 0.14, taperTop = 1.0) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  g.computeBoundingBox();
  const minY = g.boundingBox.min.y;
  const spanY = Math.max(0.001, g.boundingBox.max.y - minY);
  const hash = (x, y, z) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
    return v - Math.floor(v);
  };
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);
    const taper = 1 - (1 - taperTop) * ((y - minY) / spanY);
    const qx = Math.round(x * 50) / 50;
    const qy = Math.round(y * 50) / 50;
    const qz = Math.round(z * 50) / 50;
    const n1 = hash(qx, qy, qz) * 2 - 1;
    const n2 = hash(qz + 3.1, qx - 1.7, qy + 5.3) * 2 - 1;
    const n3 = hash(qy - 2.4, qz + 4.2, qx - 6.1) * 2 - 1;
    x = x * taper * (1 + n1 * radialJitter);
    z = z * taper * (1 + n2 * radialJitter);
    y += n3 * yJitter * spanY;
    pos.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

/** Inverted-hull ink outline (works on plain and instanced meshes). */
function outlineMaterial(width, color = 0x0b0907) {
  const c = new THREE.Color(color);
  return new THREE.ShaderMaterial({
    vertexShader: `void main(){
      vec4 p = vec4(position + normal * ${width.toFixed(4)}, 1.0);
      #ifdef USE_INSTANCING
        p = instanceMatrix * p;
      #endif
      gl_Position = projectionMatrix * modelViewMatrix * p;
    }`,
    fragmentShader: `void main(){ gl_FragColor = vec4(${c.r.toFixed(3)}, ${c.g.toFixed(3)}, ${c.b.toFixed(3)}, 1.0); }`,
    side: THREE.BackSide
  });
}

/** Cel-shaded, ink-outlined earthbender rig (Earth Kingdom greens & gold). */
function createBender() {
  const root = new THREE.Group();
  const grad = new THREE.DataTexture(new Uint8Array([85, 150, 215, 255]), 4, 1, THREE.RedFormat);
  grad.minFilter = grad.magFilter = THREE.NearestFilter;
  grad.needsUpdate = true;
  const olCache = {};
  const M = (c, o = {}) => new THREE.MeshToonMaterial(Object.assign({ color: c, gradientMap: grad }, o));
  const GLOW = (c) => new THREE.MeshBasicMaterial({ color: c });
  const OL = (w) => olCache[w] || (olCache[w] = outlineMaterial(w, 0x081008));
  const P = (geo, mat, parent, x = 0, y = 0, z = 0, ow = 0, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    if (ow) m.add(new THREE.Mesh(geo, OL(ow)));
    parent.add(m);
    return m;
  };
  const S = new THREE.SphereGeometry(1, 16, 12);
  const Bx = new THREE.BoxGeometry(1, 1, 1);
  const tunicColor = 0x15803d;
  const tunic = M(tunicColor);
  const tunicDk = M(new THREE.Color(tunicColor).multiplyScalar(0.55).getHex());
  const trim = M(0x14261c);
  const skinC = 0xf1c29b;
  const skin = M(skinC);
  const skinSh = M(new THREE.Color(skinC).multiplyScalar(0.8).getHex());
  const gold = M(0xfacc15);
  const ink = M(0x120d0a);
  const hair = M(0x17171f, { side: THREE.DoubleSide });
  const white = GLOW(0xffffff);
  const glowC = 0x34d399;

  const body = new THREE.Group();
  body.position.y = BODY_PIVOT;
  body.rotation.order = 'ZXY';
  root.add(body);
  const hipPivot = new THREE.Group();
  hipPivot.position.y = 0.15;
  body.add(hipPivot);
  P(new THREE.CylinderGeometry(0.36, 0.42, 0.34, 20), trim, hipPivot, 0, 0, 0, 0.014, 1, 1, 0.85);
  const chestPivot = new THREE.Group();
  chestPivot.position.y = 0.16;
  hipPivot.add(chestPivot);
  P(new THREE.CylinderGeometry(0.44, 0.33, 0.95, 24), tunic, chestPivot, 0, 0.47, 0, 0.014, 1, 1, 0.78);
  const strip = (ax, ay, bx, by, w, mat, z) => {
    const L = Math.hypot(bx - ax, by - ay);
    const m = P(Bx, mat, chestPivot, (ax + bx) / 2, (ay + by) / 2, z, 0, w, L, 0.02);
    m.rotation.z = Math.atan2(-(bx - ax), by - ay);
  };
  for (const s of [-1, 1]) {
    strip(s * 0.17, 0.92, -s * 0.06, 0.34, 0.1, tunicDk, 0.345 + (s > 0 ? 0.012 : 0));
    strip(s * 0.215, 0.9, 0, 0.38, 0.026, gold, 0.372 + (s > 0 ? 0.012 : 0));
  }
  P(new THREE.TorusGeometry(0.1, 0.022, 8, 20), gold, chestPivot, 0, 0.28, 0.4, 0.008);
  P(new THREE.BoxGeometry(0.09, 0.09, 0.02), GLOW(glowC), chestPivot, 0, 0.28, 0.395);
  P(new THREE.CylinderGeometry(0.37, 0.39, 0.2, 24), gold, chestPivot, 0, 0.06, 0, 0.012, 1, 1, 0.82);
  P(S, gold, chestPivot, 0, 0.06, 0.34, 0.012, 0.08, 0.07, 0.05);
  const sashTailL = P(Bx, gold, chestPivot, -0.1, -0.24, 0.34, 0, 0.12, 0.58, 0.035);
  const sashTailR = P(Bx, gold, chestPivot, 0.1, -0.24, 0.34, 0, 0.12, 0.58, 0.035);
  const nk = P(new THREE.TorusGeometry(0.2, 0.06, 8, 20), gold, chestPivot, 0, 0.93, 0, 0.01, 1, 1, 0.9);
  nk.rotation.x = Math.PI / 2;
  const scarfA = new THREE.Group();
  scarfA.position.set(0, 0.93, -0.18);
  chestPivot.add(scarfA);
  P(Bx, gold, scarfA, 0, -0.2, 0, 0, 0.2, 0.44, 0.03);
  const scarfB = new THREE.Group();
  scarfB.position.y = -0.42;
  scarfA.add(scarfB);
  P(Bx, gold, scarfB, 0, -0.2, 0, 0, 0.18, 0.42, 0.03);

  // Head: tapered anime head, detailed eyes, layered hair, topknot, gold headband
  const headPivot = new THREE.Group();
  headPivot.position.y = 0.98;
  chestPivot.add(headPivot);
  P(new THREE.CylinderGeometry(0.1, 0.12, 0.2, 12), skinSh, headPivot, 0, 0, 0, 0.01);
  const hg = new THREE.SphereGeometry(0.32, 28, 22);
  const hp = hg.attributes.position;
  for (let i = 0; i < hp.count; i++) {
    let x = hp.getX(i);
    const y = hp.getY(i);
    let z = hp.getZ(i);
    if (y < 0) {
      const k = Math.pow(-y / 0.32, 1.4);
      x *= 1 - 0.3 * k;
      z *= 1 - 0.2 * k;
    }
    hp.setXYZ(i, x, y, z);
  }
  P(hg, skin, headPivot, 0, 0.28, 0, 0.012, 0.95, 1.06, 0.96);
  const fz = (x, y) => 0.307 * Math.sqrt(Math.max(0.02, 1 - (x / 0.304) ** 2 - ((y - 0.28) / 0.339) ** 2));
  const face = { eyes: [] };
  for (const s of [-1, 1]) {
    P(S, skin, headPivot, s * 0.3, 0.24, 0, 0.008, 0.045, 0.07, 0.04);
    const x = s * 0.112;
    const y = 0.26;
    const eg = new THREE.Group();
    eg.position.set(x, y, fz(x, y));
    eg.rotation.y = s * 0.36;
    headPivot.add(eg);
    P(S, white, eg, 0, 0, 0, 0, 0.066, 0.08, 0.03);
    P(S, GLOW(glowC), eg, 0, -0.005, 0.012, 0, 0.044, 0.062, 0.022);
    P(S, GLOW(0x0a0a0a), eg, 0, -0.005, 0.026, 0, 0.022, 0.034, 0.012);
    P(S, white, eg, 0.014, 0.02, 0.036, 0, 0.012, 0.012, 0.008);
    const lid = P(Bx, ink, eg, 0, 0.078, 0.02, 0, 0.15, 0.026, 0.02);
    lid.rotation.z = -s * 0.14;
    const bx = s * 0.115;
    const br = P(Bx, hair, headPivot, bx, 0.36, fz(bx, 0.36) + 0.02, 0, 0.11, 0.026, 0.02);
    br.rotation.z = s * 0.12;
    br.rotation.y = s * 0.3;
    face.eyes.push({ eg, lid, br, s });
  }
  P(S, skinSh, headPivot, 0, 0.2, fz(0, 0.2) + 0.012, 0, 0.028, 0.028, 0.03);
  face.smile = P(new THREE.TorusGeometry(0.05, 0.009, 6, 14, Math.PI), ink, headPivot, 0, 0.125, fz(0, 0.12) + 0.014);
  face.smile.rotation.z = Math.PI;
  // big open grin (bows)
  face.grin = new THREE.Group();
  face.grin.position.set(0, 0.13, fz(0, 0.12) + 0.012);
  headPivot.add(face.grin);
  const grinMouth = P(new THREE.CircleGeometry(0.068, 20, Math.PI, Math.PI), M(0x5b1a1a), face.grin);
  grinMouth.scale.set(1, 0.85, 1);
  P(new THREE.TorusGeometry(0.068, 0.009, 6, 18, Math.PI), ink, face.grin).rotation.z = Math.PI;
  P(Bx, ink, face.grin, 0, 0, 0.001, 0, 0.145, 0.014, 0.01);
  P(Bx, white, face.grin, 0, -0.016, 0.004, 0, 0.1, 0.024, 0.006);
  // gritted battle mouth (bending)
  face.battle = new THREE.Group();
  face.battle.position.set(0, 0.118, fz(0, 0.12) + 0.014);
  headPivot.add(face.battle);
  P(Bx, ink, face.battle, 0, 0, -0.002, 0, 0.11, 0.05, 0.008);
  P(Bx, white, face.battle, 0, 0, 0.003, 0, 0.088, 0.03, 0.006);
  P(Bx, ink, face.battle, 0, 0, 0.007, 0, 0.088, 0.005, 0.004);
  for (const x of [-0.022, 0, 0.022]) P(Bx, ink, face.battle, x, 0, 0.007, 0, 0.004, 0.03, 0.004);
  P(new THREE.SphereGeometry(0.345, 24, 16, 0, TAU, 0, 1.8), hair, headPivot, 0, 0.3, -0.02, 0.012, 1, 1.05, 1.02).rotation.x = -0.5;
  const bangGeo = new THREE.ConeGeometry(0.07, 0.2, 6);
  [-0.2, -0.1, 0, 0.1, 0.2].forEach((x, i) => {
    P(bangGeo, hair, headPivot, x, 0.45 - (i % 2) * 0.015, fz(x, 0.42), 0.006, 1, 1, 0.55).rotation.set(-0.25, 0, Math.PI - x * 1.6);
  });
  const hairKnot = P(S, hair, headPivot, 0, 0.7, -0.05, 0.012, 0.11, 0.1, 0.11);
  P(new THREE.TorusGeometry(0.075, 0.017, 6, 14), gold, headPivot, 0, 0.62, -0.05, 0.006).rotation.x = Math.PI / 2;
  for (const s of [-1, 1]) {
    const c = P(new THREE.ConeGeometry(0.07, 0.3, 5), hair, headPivot, s * 0.15, 0.62, -0.1, 0.008);
    c.rotation.z = -s * 0.7;
    c.rotation.x = -0.3;
  }
  P(new THREE.TorusGeometry(0.34, 0.035, 8, 28), gold, headPivot, 0, 0.405, -0.015, 0.008).rotation.x = Math.PI / 2 - 0.1;
  P(Bx, gold, headPivot, 0, 0.405, 0.335, 0.008, 0.11, 0.075, 0.02);
  const ribbonTailL = P(Bx, gold, headPivot, -0.1, 0.22, -0.37, 0, 0.07, 0.55, 0.02);
  const ribbonTailR = P(Bx, gold, headPivot, 0.1, 0.22, -0.37, 0, 0.07, 0.55, 0.02);

  // Limbs: bracer-wrapped arms; leg chains solved by IK every frame
  const buildArm = (side) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.56, 0.82, 0);
    P(S, trim, shoulder, 0, 0.02, 0, 0.012, 0.19, 0.15, 0.19);
    P(new THREE.TorusGeometry(0.15, 0.02, 6, 16), gold, shoulder, 0, 0, 0, 0.006).rotation.x = Math.PI / 2;
    P(new THREE.CylinderGeometry(0.11, 0.1, 0.42, 10), skin, shoulder, 0, -0.22, 0, 0.01);
    P(new THREE.CylinderGeometry(0.15, 0.2, 0.34, 14, 1, true), M(tunicColor, { side: THREE.DoubleSide }), shoulder, 0, -0.2, 0, 0.01);
    P(new THREE.TorusGeometry(0.19, 0.016, 6, 18), gold, shoulder, 0, -0.37, 0).rotation.x = Math.PI / 2;
    const elbow = new THREE.Group();
    elbow.position.y = -0.44;
    shoulder.add(elbow);
    P(new THREE.CylinderGeometry(0.1, 0.11, 0.4, 10), skin, elbow, 0, -0.2, 0, 0.01);
    P(new THREE.CylinderGeometry(0.135, 0.125, 0.2, 12), gold, elbow, 0, -0.3, 0, 0.012);
    P(new THREE.TorusGeometry(0.13, 0.014, 6, 16), GLOW(glowC), elbow, 0, -0.3, 0).rotation.x = Math.PI / 2;
    P(new THREE.DodecahedronGeometry(1, 0), skin, elbow, 0, -0.45, 0, 0.012, 0.14, 0.12, 0.14);
    return { shoulder, elbow };
  };
  const buildLeg = (side) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.24, -0.05, 0);
    P(new THREE.CylinderGeometry(0.2, 0.16, 0.52, 14), tunic, hip, 0, -0.26, 0, 0.012);
    const knee = new THREE.Group();
    knee.position.y = -0.52;
    hip.add(knee);
    P(new THREE.CylinderGeometry(0.15, 0.1, 0.5, 12), trim, knee, 0, -0.25, 0, 0.012);
    P(new THREE.CylinderGeometry(0.125, 0.125, 0.07, 12), gold, knee, 0, -0.42, 0, 0.008);
    const ankle = new THREE.Group();
    ankle.position.y = -0.5;
    knee.add(ankle);
    P(S, gold, ankle, 0, -0.03, 0.07, 0.01, 0.12, 0.085, 0.2);
    P(Bx, ink, ankle, 0, -0.1, 0.07, 0, 0.2, 0.03, 0.34);
    return { hip, knee, ankle };
  };
  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);
  chestPivot.add(leftArm.shoulder, rightArm.shoulder);
  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);
  hipPivot.add(leftLeg.hip, rightLeg.hip);
  root.traverse((o) => {
    if (o.isMesh && !o.material.isShaderMaterial && !o.material.isMeshBasicMaterial) o.castShadow = true;
  });
  root.userData = { face, body, hipPivot, chestPivot, headPivot, leftArm, rightArm, leftLeg, rightLeg,
    ribbonTailL, ribbonTailR, sashTailL, sashTailR, scarfA, scarfB, hairKnot };
  return root;
}

/** battle 0..1 furrows the brows, narrows the eyes and grits the teeth; grin 0..1 lifts the brows into a big smile. */
function setExpression(u, battle, grin) {
  const f = u.face;
  for (const { eg, lid, br, s } of f.eyes) {
    br.rotation.z = s * lerp(lerp(0.12, -0.14, grin), 0.5, battle);
    br.position.y = 0.36 + 0.014 * grin - 0.034 * battle;
    lid.rotation.z = -s * 0.14 + s * 0.46 * battle;
    lid.position.y = 0.078 - 0.022 * battle;
    eg.scale.y = 1 - 0.28 * battle + 0.04 * grin;
  }
  f.battle.visible = battle > 0.5;
  f.grin.visible = !f.battle.visible && grin > 0.5;
  f.smile.visible = !f.battle.visible && !f.grin.visible;
}
const keyAt = (keys, t) => {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t < keys[i][0]) return lerp(keys[i - 1][1], keys[i][1], smooth((t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0])));
  }
  return keys[keys.length - 1][1];
};

const IK = {};
/** Analytic 2-bone leg IK: ankle on the pose's foot target, knee tracks the toe, sole stays flat. */
function solveLegIK(u, pose, side) {
  if (!IK.d) {
    Object.assign(IK, {
      d: new THREE.Vector3(), h: new THREE.Vector3(), t: new THREE.Vector3(), z: new THREE.Vector3(),
      x: new THREE.Vector3(), y: new THREE.Vector3(), qi: new THREE.Quaternion(), q: new THREE.Quaternion(),
      qf: new THREE.Quaternion(), m: new THREE.Matrix4(), e: new THREE.Euler()
    });
  }
  const T = IK;
  const leg = side < 0 ? u.leftLeg : u.rightLeg;
  const f = side < 0 ? pose.lFoot : pose.rFoot;
  const yaw = side * f[3];
  T.qi.copy(u.hipPivot.quaternion).invert();
  T.d.set(side * f[0], f[1] + ANKLE_H - BODY_PIVOT, f[2]).sub(u.hipPivot.position).applyQuaternion(T.qi).sub(leg.hip.position);
  T.h.set(Math.sin(yaw), 0.15, Math.cos(yaw)).applyQuaternion(T.qi).normalize();
  const L1 = 0.52;
  const L2 = 0.5;
  const D = Math.max(0.08, Math.min((L1 + L2) * 0.9995, T.d.length()));
  T.d.normalize();
  const alpha = Math.acos(clamp((L1 * L1 + D * D - L2 * L2) / (2 * L1 * D), -1, 1));
  const gamma = Math.acos(clamp((L1 * L1 + L2 * L2 - D * D) / (2 * L1 * L2), -1, 1));
  T.h.addScaledVector(T.d, -T.h.dot(T.d));
  if (T.h.lengthSq() < 1e-6) T.h.set(0, 0, 1).addScaledVector(T.d, -T.d.z);
  T.h.normalize();
  T.t.copy(T.d).multiplyScalar(Math.cos(alpha)).addScaledVector(T.h, Math.sin(alpha));
  T.z.copy(T.h).multiplyScalar(Math.cos(alpha)).addScaledVector(T.d, -Math.sin(alpha));
  T.y.copy(T.t).negate();
  T.x.crossVectors(T.y, T.z);
  T.m.makeBasis(T.x, T.y, T.z);
  leg.hip.quaternion.setFromRotationMatrix(T.m);
  leg.knee.rotation.set(Math.PI - gamma, 0, 0);
  T.q.copy(u.hipPivot.quaternion).multiply(leg.hip.quaternion).multiply(leg.knee.quaternion).invert();
  T.qf.setFromEuler(T.e.set(0, yaw, 0));
  leg.ankle.quaternion.copy(T.q).multiply(T.qf);
}

function applyRig(bender, pose, bodyRot, drop = 0) {
  const u = bender.userData;
  u.body.position.y = BODY_PIVOT - drop;
  u.hipPivot.position.set(pose.hip[0], pose.hip[1] - BODY_PIVOT, pose.hip[2]);
  u.hipPivot.rotation.set(pose.hipR[0], pose.hipR[1], pose.hipR[2]);
  u.chestPivot.rotation.set(pose.chest[0], pose.chest[1], pose.chest[2]);
  u.headPivot.rotation.set(pose.head[0], pose.head[1], pose.head[2]);
  if (bodyRot) u.body.rotation.set(bodyRot[0], bodyRot[1], bodyRot[2]);
  else u.body.rotation.set(0, 0, 0);
  for (const side of [-1, 1]) {
    const a = side < 0 ? pose.lArm : pose.rArm;
    const arm = side < 0 ? u.leftArm : u.rightArm;
    arm.shoulder.rotation.set(-a[0], -side * a[2], side * a[1]);
    arm.elbow.rotation.set(-a[3], 0, 0);
    solveLegIK(u, pose, side);
  }
}

function buildScene(src) {
  const rand = mulberry32(0x5eed ^ src.pieces.length);
  const scene = new THREE.Scene();
  const HAZE = 0xecd6ae;
  scene.background = new THREE.Color(HAZE);
  scene.fog = new THREE.FogExp2(HAZE, FOG_DENSITY);
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 6000);
  const R = src.boardR;
  const arenaR = R + 14;

  // ── Open sky & golden daylight ──
  const sunDir = new THREE.Vector3(0.42, 0.72, 0.55).normalize();
  const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 16), skyMaterial(sunDir));
  sky.renderOrder = -1;
  scene.add(sky);
  scene.add(new THREE.HemisphereLight(0xd2e6ff, 0x8a6a44, 1.3));
  scene.add(new THREE.AmbientLight(0xfff2dc, 0.35));
  const sun = new THREE.DirectionalLight(0xffe2b4, 3.3);
  const sd = R + 10;
  sun.position.copy(sunDir).multiplyScalar(sd * 2.5);
  scene.add(sun.target);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  Object.assign(sun.shadow.camera, { near: 1, far: sd * 6, left: -sd, right: sd, top: sd, bottom: -sd });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xa7f3d0, 0.55);
  rim.position.set(-40, 25, -50);
  scene.add(rim);

  const stoneTex = stoneTexture(rand);
  const rockMat = new THREE.MeshStandardMaterial({ map: stoneTex, color: 0xb29e80, roughness: 0.9, metalness: 0.04, flatShading: true });
  const lineRockMat = new THREE.MeshStandardMaterial({ map: stoneTex, color: 0xb3a283, roughness: 0.85, metalness: 0.04, flatShading: true,
    emissive: new THREE.Color(0x0f2a18), emissiveIntensity: 0.3 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0x1d1a16, roughness: 0.75, flatShading: true });
  const mesaMat = new THREE.MeshStandardMaterial({ map: stoneTex, color: 0xc48a5c, roughness: 0.95, flatShading: true });
  const peakMat = new THREE.MeshStandardMaterial({ color: 0x9c8fa8, roughness: 1, flatShading: true });

  // ── The plateau: endless earth, a vast ceremonial arena, the artwork stage at its heart ──
  const groundTex = speckleTexture(rand, '#b99d6e', ['rgba(90,70,40,0.3)', 'rgba(232,214,176,0.3)', 'rgba(104,122,62,0.35)', 'rgba(70,92,44,0.3)']);
  groundTex.repeat.set(260, 260);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(3200, 64),
    new THREE.MeshStandardMaterial({ map: groundTex, color: 0xd2b88a, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const floorTex = speckleTexture(rand, '#d6bf96', ['rgba(96,76,50,0.18)', 'rgba(246,232,204,0.22)'], 256, 3000);
  floorTex.repeat.set(arenaR / 5, arenaR / 5);
  const arena = new THREE.Mesh(new THREE.CircleGeometry(arenaR, 128),
    new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
  arena.rotation.x = -Math.PI / 2;
  arena.position.y = 0.005;
  arena.receiveShadow = true;
  scene.add(arena);
  const curb = new THREE.Mesh(new THREE.TorusGeometry(arenaR, 0.8, 5, 160), rockMat);
  curb.rotation.x = Math.PI / 2;
  curb.scale.set(1, 1, 0.55);
  curb.receiveShadow = true;
  scene.add(curb);

  // Standing stones ring the arena, with a gate opening behind the bender's mark
  const menhirGeo = sculptJaggedRock(new THREE.BoxGeometry(1, 1, 1, 1, 3, 1), 0.2, 0.05, 0.72);
  const stoneR = arenaR + 4.5;
  const nStones = 34;
  for (let i = 0; i < nStones; i++) {
    const a = (i / nStones) * TAU;
    const gate = Math.abs(Math.atan2(Math.sin(a - Math.PI / 2), Math.cos(a - Math.PI / 2)));
    if (gate < 0.2) continue;
    const h = 5 + rand() * 4.5;
    const m = new THREE.Mesh(menhirGeo, rockMat);
    m.scale.set(1.6 + rand() * 0.9, h, 1.2 + rand() * 0.6);
    m.position.set(Math.cos(a) * stoneR, h / 2 - 0.4, Math.sin(a) * stoneR);
    m.rotation.set((rand() - 0.5) * 0.12, -a + Math.PI / 2, (rand() - 0.5) * 0.12);
    m.castShadow = true;
    scene.add(m);
  }
  // gate towers flanking the entrance (+z, behind the bender's mark)
  for (const s of [-1, 1]) {
    const a = Math.PI / 2 + s * 0.24;
    const g = new THREE.Mesh(sculptJaggedRock(new THREE.CylinderGeometry(1.7, 2.3, 13, 7, 4), 0.14, 0.03, 0.8), rockMat);
    g.position.set(Math.cos(a) * stoneR, 6.1, Math.sin(a) * stoneR);
    g.castShadow = true;
    scene.add(g);
  }

  // Banners on tall poles around the arena
  const bannerTex = bannerTexture();
  const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, side: THREE.DoubleSide, transparent: true, alphaTest: 0.5, roughness: 0.8 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1a, roughness: 0.8 });
  const banners = [];
  const nBanners = 12;
  for (let i = 0; i < nBanners; i++) {
    const a = (i / nBanners) * TAU + Math.PI / nBanners;
    const r = arenaR + 9;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 13, 8), poleMat);
    pole.position.set(Math.cos(a) * r, 6.5, Math.sin(a) * r);
    scene.add(pole);
    const pivot = new THREE.Group();
    pivot.position.set(Math.cos(a) * r, 12.6, Math.sin(a) * r);
    pivot.rotation.y = -a - Math.PI / 2;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 6), bannerMat);
    flag.position.set(1.3, -3, 0);
    flag.castShadow = true;
    pivot.add(flag);
    scene.add(pivot);
    banners.push({ pivot, base: pivot.rotation.y, phase: i * 1.7 });
  }

  // Rocky outcrops beyond the arena
  const outcropGeo = sculptJaggedRock(new THREE.CylinderGeometry(0.55, 1, 1, 7, 3), 0.22, 0.06, 0.6);
  for (let i = 0; i < 46; i++) {
    const a = rand() * TAU;
    const r = arenaR + 22 + rand() * 90;
    const h = 4 + rand() * 18;
    const m = new THREE.Mesh(outcropGeo, rockMat);
    m.scale.set(3 + rand() * 6, h, 3 + rand() * 6);
    m.position.set(Math.cos(a) * r, h / 2 - 0.5, Math.sin(a) * r);
    m.rotation.y = rand() * TAU;
    scene.add(m);
  }
  // Mesas on the horizon
  const mesaGeo = sculptJaggedRock(new THREE.CylinderGeometry(0.82, 1, 1, 9, 4), 0.12, 0.025, 0.9);
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * TAU + rand() * 0.15;
    const r = 260 + rand() * 280;
    const h = 40 + rand() * 90;
    const rad = 25 + rand() * 50;
    const m = new THREE.Mesh(mesaGeo, mesaMat);
    m.scale.set(rad, h, rad * (0.6 + rand() * 0.6));
    m.position.set(Math.cos(a) * r, h / 2 - 2, Math.sin(a) * r);
    m.rotation.y = rand() * TAU;
    scene.add(m);
  }
  // Far mountain range
  const peakGeo = sculptJaggedRock(new THREE.ConeGeometry(1, 1, 7, 4), 0.16, 0.05, 1);
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * TAU + rand() * 0.2;
    const r = 800 + rand() * 350;
    const h = 180 + rand() * 200;
    const m = new THREE.Mesh(peakGeo, peakMat);
    m.scale.set(h * (0.8 + rand() * 0.6), h, h * (0.8 + rand() * 0.6));
    m.position.set(Math.cos(a) * r, h / 2 - 5, Math.sin(a) * r);
    scene.add(m);
  }
  // Cel-shaded clouds
  const clouds = new THREE.Group();
  const cloudGrad = new THREE.DataTexture(new Uint8Array([170, 225, 255]), 3, 1, THREE.RedFormat);
  cloudGrad.minFilter = cloudGrad.magFilter = THREE.NearestFilter;
  cloudGrad.needsUpdate = true;
  const cloudMat = new THREE.MeshToonMaterial({ color: 0xffffff, gradientMap: cloudGrad, fog: false });
  const puff = new THREE.SphereGeometry(1, 14, 10);
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU + rand() * 0.3;
    const r = 420 + rand() * 520;
    const cg = new THREE.Group();
    cg.position.set(Math.cos(a) * r, 120 + rand() * 120, Math.sin(a) * r);
    cg.rotation.y = rand() * TAU;
    const size = 26 + rand() * 30;
    const puffs = 5 + Math.floor(rand() * 4);
    for (let p = 0; p < puffs; p++) {
      const m = new THREE.Mesh(puff, cloudMat);
      const s = size * (0.55 + rand() * 0.6);
      m.scale.set(s * 1.3, s * 0.55, s);
      m.position.set((p - puffs / 2) * size * 0.75, rand() * size * 0.25, (rand() - 0.5) * size * 0.6);
      cg.add(m);
    }
    clouds.add(cg);
  }
  scene.add(clouds);

  // ── Stone line-art: instanced jagged slabs + dark "ink" caps + ink outline hulls ──
  const n = Math.max(1, src.pieces.length);
  const slabGeo = sculptJaggedRock(new THREE.BoxGeometry(1, 1, 1, 2, 3, 2), 0.12, 0.05, 0.9);
  const pieceMesh = new THREE.InstancedMesh(slabGeo, lineRockMat, n);
  const pieceOutline = new THREE.InstancedMesh(slabGeo, outlineMaterial(0.035), n);
  const capMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), capMat, n);
  for (const m of [pieceMesh, capMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  for (const m of [pieceMesh, pieceOutline, capMesh]) {
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.frustumCulled = false;
    scene.add(m);
  }

  // ── Effects: debris, spikes & wake ridges, launch pillars, surf slab, boulder, rings, dust, cracks ──
  const MAX_CHUNKS = 760;
  const chunkMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), rockMat, MAX_CHUNKS);
  chunkMesh.castShadow = true;
  chunkMesh.frustumCulled = false;
  chunkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(chunkMesh);
  const MAX_SPIKES = 260;
  const spikeGeo = sculptJaggedRock(new THREE.ConeGeometry(0.75, 1, 5, 3), 0.34, 0.12, 0.65);
  const spikeMesh = new THREE.InstancedMesh(spikeGeo, lineRockMat, MAX_SPIKES);
  const spikeOutline = new THREE.InstancedMesh(spikeGeo, outlineMaterial(0.04), MAX_SPIKES);
  spikeMesh.castShadow = true;
  for (const m of [spikeMesh, spikeOutline]) {
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
  }
  const MAX_PILLARS = 6;
  const pillarGeo = sculptJaggedRock(new THREE.CylinderGeometry(1, 1.15, 1, 7, 4), 0.14, 0.03, 0.88);
  const pillarMesh = new THREE.InstancedMesh(pillarGeo, lineRockMat, MAX_PILLARS);
  const pillarOutline = new THREE.InstancedMesh(pillarGeo, outlineMaterial(0.045), MAX_PILLARS);
  pillarMesh.castShadow = true;
  for (const m of [pillarMesh, pillarOutline]) {
    m.frustumCulled = false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
  }
  const slabRideGeo = sculptJaggedRock(new THREE.BoxGeometry(1, 1, 1, 2, 1, 2), 0.1, 0.08, 0.9);
  const slab = new THREE.Mesh(slabRideGeo, lineRockMat);
  slab.add(new THREE.Mesh(slabRideGeo, outlineMaterial(0.04)));
  slab.scale.set(1.9, 0.6, 2.7);
  slab.castShadow = true;
  scene.add(slab);
  const boulderGeo = sculptJaggedRock(new THREE.DodecahedronGeometry(1.25, 1), 0.26, 0.18, 1.0);
  const boulder = new THREE.Mesh(boulderGeo, lineRockMat);
  boulder.add(new THREE.Mesh(boulderGeo, outlineMaterial(0.05)));
  boulder.castShadow = true;
  scene.add(boulder);
  const rings = [];
  for (let i = 0; i < 10; i++) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 128),
      new THREE.MeshBasicMaterial({ color: 0xf1e4c2, side: THREE.DoubleSide, transparent: true, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    scene.add(ring);
    rings.push(ring);
  }
  const dustTex = dustTexture();
  const dust = [];
  for (let i = 0; i < 120; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dustTex, transparent: true, depthWrite: false }));
    scene.add(sp);
    dust.push(sp);
  }
  const crackTex = crackTexture(rand);
  const crackMeshes = [];
  for (let i = 0; i < 4; i++) {
    const cm = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: crackTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
    cm.rotation.x = -Math.PI / 2;
    scene.add(cm);
    crackMeshes.push(cm);
  }

  const bender = createBender();
  scene.add(bender);

  return { scene, camera, banners, clouds, pieceMesh, pieceOutline, capMesh, chunkMesh, spikeMesh, spikeOutline,
    pillarMesh, pillarOutline, slab, boulder, rings, dust, crackMeshes, bender, fog: scene.fog, MAX_CHUNKS, MAX_SPIKES, MAX_PILLARS };
}

/* ───────────────────────── Shared renderer ───────────────────────── */

let sharedRenderer = null;
function getRenderer() {
  if (!sharedRenderer) {
    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: document.createElement('canvas'), antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    } catch {
      throw new Error('The Earthbender reveal needs WebGL, which is unavailable in this browser.');
    }
    renderer.setPixelRatio(1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    sharedRenderer = renderer;
  }
  return sharedRenderer;
}

/* ───────────────────────── Engine ───────────────────────── */

class EarthbendEngine {
  constructor(src, world) {
    this.src = src;
    this.w = world;
    this.plan = null;
    this._art = null;
    this.m4 = new THREE.Matrix4();
    this.v2 = new THREE.Vector2();
    this.v3 = new THREE.Vector3();
    this.v3b = new THREE.Vector3();
    this.s3 = new THREE.Vector3();
    this.q = new THREE.Quaternion();
    this.e = new THREE.Euler();
    this.zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  artCanvas() {
    if (!this._art && this.src.img) {
      const c = document.createElement('canvas');
      c.width = this.src.rw;
      c.height = this.src.rh;
      const g = c.getContext('2d');
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(this.src.img, 0, 0, c.width, c.height);
      this._art = c;
    }
    return this._art;
  }

  render(ctx, time, duration) {
    const W = ctx.canvas.width;
    const H = ctx.canvas.height;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    const total = Math.max(duration, 1e-6);
    const r = clamp01(time / total);
    if (r >= 1 || !this.plan) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      const art = this.artCanvas();
      if (art) ctx.drawImage(art, 0, 0, W, H);
      return;
    }
    const plan = this.plan;
    const t = realToAction(plan, r);
    const drama = options.cameraDrama;
    const realSec = r * total;

    // ── Real-time hit juice (keeps moving through hit-stops) ──
    let shake = 0;
    let shakeSeed = 0;
    let fovPunch = 0;
    let impact = null;
    let impactStage = 0;
    let focus = null;
    for (const hit of plan.hits) {
      const dt = (r - hit.r) * total;
      if (dt < 0) break;
      if (dt > 1.5) continue;
      const holdS = hit.holdR * total;
      const after = Math.max(0, dt - holdS);
      const amp = hit.power * Math.exp(-after * 5.5);
      if (amp > shake) { shake = amp; shakeSeed = hit.t; }
      fovPunch += hit.power * Math.exp(-after * 7) * (1 - Math.exp(-dt * 30));
      if (hit.impact && options.impactFrames) {
        if (dt < IMPACT_SEC) { impact = hit; impactStage = 1; }
        else if (dt < IMPACT_SEC * 2.4) { impact = hit; impactStage = 2; }
        if (dt < holdS + 0.2) focus = { hit, k: dt < holdS ? 1 : 1 - (dt - holdS) / 0.2 };
      }
    }

    // ground rumbles (opening form, shockwaves) keep the frame trembling
    for (const rb of plan.rumbles) {
      if (t <= rb.t0 || t >= rb.t1) continue;
      const k = span(t, rb.t0, rb.t1);
      const a = rb.amp * Math.sin(Math.PI * k) * (0.7 + 0.3 * Math.sin(realSec * 9));
      if (a > shake) { shake = a; shakeSeed = rb.t0; }
    }

    this.updateWorld(t);

    // ── Camera (angular shake, so it reads the same in close-ups and vast wide shots) ──
    const cs = cameraAt(plan, t, this.src);
    const cam = this.w.camera;
    const sAmp = shake * (0.15 + 0.6 * drama) * 0.5;
    cam.position.set(cs.pos[0], cs.pos[1], cs.pos[2]);
    cam.up.set(cs.up[0], cs.up[1], cs.up[2]).normalize();
    cam.lookAt(cs.look[0], cs.look[1], cs.look[2]);
    const ang = sAmp * 0.05;
    cam.rotateX(Math.sin(realSec * 53 + shakeSeed * 3) * ang);
    cam.rotateY(Math.sin(realSec * 61 + shakeSeed * 7) * ang);
    cam.rotateZ(Math.sin(realSec * 47 + shakeSeed * 5) * ang * 0.6);
    cam.fov = cs.fov - clamp(fovPunch, 0, 1.4) * 5 * (0.3 + 0.7 * drama);
    cam.aspect = W / H;
    cam.updateProjectionMatrix();

    const renderer = getRenderer();
    const size = renderer.getSize(this.v2);
    if (size.x !== W || size.y !== H) renderer.setSize(W, H, false);
    renderer.render(this.w.scene, cam);
    ctx.drawImage(renderer.domElement, 0, 0, W, H);

    // ── Anime impact frames & focus lines ──
    if (focus) this.drawFocusLines(ctx, W, H, focus.hit, focus.k, cam);
    if (impactStage === 1) {
      ctx.save();
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    } else if (impactStage === 2) {
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.05, W / 2, H / 2, Math.hypot(W, H) * 0.55);
      if (impact.impact === 'emerald') {
        g.addColorStop(0.2, 'rgba(236,253,245,0.9)');
        g.addColorStop(1, 'rgba(5,46,22,0.92)');
      } else {
        g.addColorStop(0.25, 'rgba(255,255,255,0.9)');
        g.addColorStop(1, 'rgba(0,0,0,0.92)');
      }
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }

    // ── Overhead reveal: a golden-green shimmer sweeps the stone, the ink sinks into it, the stone dissolves ──
    this.drawShimmer(ctx, W, H, t);
    const u = span(t, plan.T.T_FADE[0], plan.T.T_FADE[1]);
    const art = u > 0 ? this.artCanvas() : null;
    if (art) {
      ctx.save();
      const wash = smooth(span(u, 0.25, 1));
      if (wash > 0) {
        ctx.globalAlpha = wash;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
      }
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = smooth(span(u, 0, 0.55));
      ctx.drawImage(art, 0, 0, W, H);
      ctx.restore();
    }
  }

  /** Additive diagonal band of Earth Kingdom energy, with glints on the stone it crosses (top-down frame). */
  drawShimmer(ctx, W, H, t) {
    const [s0, s1] = this.plan.T.T_SHIMMER;
    if (t <= s0 || t >= s1) return;
    const k = (t - s0) / (s1 - s0);
    const diag = W + H;
    const band = Math.max(W, H) * 0.22;
    const c = lerp(-band, diag + band, smooth(k)); // band centre measured along x + y
    const fadeIO = Math.sin(Math.PI * k);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createLinearGradient(c / 2 - band, c / 2 - band, c / 2 + band, c / 2 + band);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.38, `rgba(110,231,183,${0.28 * fadeIO})`);
    g.addColorStop(0.5, `rgba(253,224,120,${0.55 * fadeIO})`);
    g.addColorStop(0.62, `rgba(110,231,183,${0.28 * fadeIO})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    const { pieces, boardW, boardD } = this.src;
    const step = Math.max(1, Math.floor(pieces.length / 420));
    const px = Math.max(1, Math.min(W, H) / 500);
    for (let i = 0; i < pieces.length; i += step) {
      const p = pieces[i];
      const x = (p.x / boardW + 0.5) * W;
      const y = (p.z / boardD + 0.5) * H;
      const d = Math.abs(x + y - c) / band;
      if (d > 0.6) continue;
      const a = (1 - d / 0.6) * fadeIO * (0.5 + 0.5 * Math.sin(t * 23 + p.rnd * 40));
      const r = (3 + p.rnd * 6) * px * (0.6 + a);
      ctx.fillStyle = `rgba(255,246,200,${0.9 * a})`;
      ctx.beginPath();
      ctx.moveTo(x, y - r);
      ctx.lineTo(x + r * 0.22, y - r * 0.22);
      ctx.lineTo(x + r, y);
      ctx.lineTo(x + r * 0.22, y + r * 0.22);
      ctx.lineTo(x, y + r);
      ctx.lineTo(x - r * 0.22, y + r * 0.22);
      ctx.lineTo(x - r, y);
      ctx.lineTo(x - r * 0.22, y - r * 0.22);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  drawFocusLines(ctx, W, H, hit, strength, cam) {
    if (strength <= 0.02) return;
    const v = this.v3.set(hit.x, 1.0, hit.z).project(cam);
    const fx = (v.x * 0.5 + 0.5) * W;
    const fy = (-v.y * 0.5 + 0.5) * H;
    const innerR = Math.min(W, H) * 0.22;
    const rMax = Math.hypot(W, H);
    const px = Math.max(1, Math.min(W, H) / 650);
    ctx.save();
    ctx.globalAlpha = clamp01(strength) * 0.85;
    ctx.fillStyle = '#0a0806';
    ctx.beginPath();
    const count = 90;
    for (let i = 0; i < count; i++) {
      const h1 = hash01(i, hit.t);
      const h2 = hash01(i + 31, hit.t);
      const h3 = hash01(i + 67, hit.t);
      if (h3 < 0.18) continue;
      const a = ((i + h1 * 0.8) / count) * TAU;
      const r0 = innerR * (0.85 + h2 * 0.9);
      const ow = (1 + h3 * 4.5) * px;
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

  /** Pose every object in the scene for action time t (pure). */
  updateWorld(t) {
    const w = this.w;
    const plan = this.plan;
    const { m4, q, e } = this;
    const pos = this.v3;
    const scl = this.s3;

    for (const bn of w.banners) bn.pivot.rotation.y = bn.base + Math.sin(t * 1.3 + bn.phase) * 0.16;
    w.clouds.rotation.y = t * 0.0035;
    w.fog.density = FOG_DENSITY * (1 - smooth(span(t, plan.T.T_CRANE[0], plan.T.T_CRANE[1])));

    const b = sampleBender(plan, t);
    const groundTravel = (b.mode === 'track' || b.mode === 'run' || b.mode === 'surf') && b.y < 1;

    // ── Stone line-art: buried → rough ridge (stomp) → heaved up, slid & locked (bend) ──
    const pieces = this.src.pieces;
    const wallScale = options.wallHeight;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const tp = plan.tPartial[i];
      if (t < tp) {
        w.pieceMesh.setMatrixAt(i, this.zero);
        w.pieceOutline.setMatrixAt(i, this.zero);
        w.capMesh.setMatrixAt(i, this.zero);
        continue;
      }
      const h = p.h * wallScale;
      let lvl = PARTIAL * easeOutBack((t - tp) / 0.32);
      let lock = 0;
      const tf = plan.tFull[i];
      if (t >= tf) {
        const k = (t - tf) / 0.42;
        lvl = lerp(PARTIAL, 1, easeOutBack(k));
        lock = easeOutCubic(k / 0.9);
      } else {
        lvl += Math.sin(t * 38 + p.rnd * 40) * 0.01; // restless, half-raised stone
        if (groundTravel) {
          // the bender parts the half-risen ridges as they run or surf through them
          if (Math.abs(p.x - b.x) < 6 && Math.abs(p.z - b.z) < 6) {
            const dd = Math.max(0, boxDist(p, b.x - p.offX, b.z - p.offZ));
            if (dd < 2.6) lvl *= smooth((dd - 0.55) / 2.0);
          }
        }
      }
      const g = (t - plan.tGather[i]) / 0.34;
      if (g > 0 && g < 1) lvl *= 1 + 0.16 * Math.sin(Math.PI * g);
      const un = 1 - lock;
      e.set(p.tiltX * un, -p.yaw + p.spin * un, p.tiltZ * un, 'YXZ');
      q.setFromEuler(e);
      pos.set(p.x + p.offX * un, h * lvl - h / 2, p.z + p.offZ * un);
      scl.set(p.len, h, p.wid);
      m4.compose(pos, q, scl);
      w.pieceMesh.setMatrixAt(i, m4);
      w.pieceOutline.setMatrixAt(i, m4);
      this.v3b.set(0, h / 2 + 0.03, 0).applyQuaternion(q);
      pos.add(this.v3b);
      scl.set(p.len * 0.94, 0.1, p.wid * 0.94);
      m4.compose(pos, q, scl);
      w.capMesh.setMatrixAt(i, m4);
    }
    w.pieceMesh.instanceMatrix.needsUpdate = true;
    w.pieceOutline.instanceMatrix.needsUpdate = true;
    w.capMesh.instanceMatrix.needsUpdate = true;

    // ── Ground cracks under heavy landings ──
    let ki = 0;
    for (const ck of plan.cracks) {
      const ct = t - ck.t;
      if (ct < 0 || ct > ck.life || ki >= w.crackMeshes.length) continue;
      const cm = w.crackMeshes[ki++];
      const size = ck.size * easeOutCubic(ct / 0.35);
      cm.visible = true;
      cm.position.set(ck.x, 0.03, ck.z);
      cm.scale.set(size, size, 1);
      cm.material.opacity = 0.9 * (1 - smooth(span(ct, ck.life - 2, ck.life)));
    }
    for (; ki < w.crackMeshes.length; ki++) w.crackMeshes[ki].visible = false;

    // ── Shockwave rings ──
    let ri = 0;
    for (const rg of plan.rings) {
      const dt = t - rg.t;
      if (dt < 0 || dt > rg.life || ri >= w.rings.length) continue;
      const ring = w.rings[ri++];
      const rad = 0.6 + rg.speed * dt;
      ring.visible = true;
      ring.position.set(rg.x, 0.08, rg.z);
      ring.scale.set(rad, rad, 1);
      ring.material.opacity = 0.85 * (1 - dt / rg.life);
    }
    for (; ri < w.rings.length; ri++) w.rings[ri].visible = false;

    // ── Seismic spike waves (serpentine barrage of spires) and earth-surf wake ridges ──
    let si = 0;
    for (const sw of plan.spikeWaves) {
      const age = t - sw.t;
      if (age < 0 || age > 3.8) continue;
      const steps = Math.floor(age / 0.058);
      for (let s = 1; s <= steps && si < w.MAX_SPIKES; s++) {
        const travelled = s * sw.step;
        if (travelled > sw.maxDist) break;
        const life = age - s * 0.058;
        if (life > 1.9) continue;
        const lat = Math.sin(travelled * sw.freq + sw.phase) * sw.amp + Math.cos(travelled * 0.31 / U - sw.phase) * 0.35 * U;
        const x = sw.x + sw.dx * travelled - sw.dz * lat;
        const z = sw.z + sw.dz * travelled + sw.dx * lat;
        const hS = (1.45 + (travelled / sw.maxDist) * 1.55) * (0.78 + hash01(s, sw.t) * 0.55) * U * 0.75;
        const target = hS / 2 - 0.25;
        let y = target + (-hS / 2 - target) * Math.exp(-14 * life);
        if (life > 1.55) y -= (life - 1.55) * 8;
        e.set(0.22 + (hash01(s + 3, sw.t) - 0.5) * 0.36, Math.atan2(sw.dx, sw.dz) + (hash01(s + 7, sw.t) - 0.5) * 1.4,
          (hash01(s + 11, sw.t) - 0.5) * 0.42, 'XYZ');
        q.setFromEuler(e);
        pos.set(x, y, z);
        scl.set(U * 0.6, hS, U * 0.6);
        m4.compose(pos, q, scl);
        w.spikeMesh.setMatrixAt(si, m4);
        w.spikeOutline.setMatrixAt(si++, m4);
      }
    }
    for (const wk of plan.wakes) {
      for (const pt of wk.pts) {
        const life = t - pt.tp;
        if (life < 0 || life > 2.6) continue;
        for (const sideW of [-1, 1]) {
          if (si >= w.MAX_SPIKES) break;
          const hs = hash01(pt.d * 3 + sideW, wk.seed);
          const hS = (0.8 + hs * 0.9) * U * 0.55;
          const target = hS / 2 - 0.2;
          let y = target + (-hS / 2 - target) * Math.exp(-16 * life);
          if (life > 1.7) y -= (life - 1.7) * 3.2;
          const lat = sideW * (1.55 + hs * 0.4);
          const wdx = Math.sin(pt.yaw);
          const wdz = Math.cos(pt.yaw);
          e.set(0, pt.yaw + (hs - 0.5) * 0.6, sideW * 0.42, 'YXZ');
          q.setFromEuler(e);
          pos.set(pt.x - wdz * lat, y, pt.z + wdx * lat);
          scl.set(0.75, hS, 0.75);
          m4.compose(pos, q, scl);
          w.spikeMesh.setMatrixAt(si, m4);
          w.spikeOutline.setMatrixAt(si++, m4);
        }
      }
    }
    w.spikeMesh.count = si;
    w.spikeOutline.count = si;
    w.spikeMesh.instanceMatrix.needsUpdate = true;
    w.spikeOutline.instanceMatrix.needsUpdate = true;

    // ── Launch pillars: erupt under the bender, then sink back into the earth ──
    let pi = 0;
    for (const pl of plan.pillars) {
      const age = t - pl.t;
      if (age < 0 || age > pl.hold + pl.sink || pi >= w.MAX_PILLARS) continue;
      let top = pl.h * easeOutCubic(age / pl.rise);
      if (age > pl.hold) top = pl.h * (1 - smooth((age - pl.hold) / pl.sink));
      const len = pl.h + 2.5;
      q.identity();
      pos.set(pl.x, top - len / 2, pl.z);
      scl.set(pl.r, len, pl.r);
      m4.compose(pos, q, scl);
      w.pillarMesh.setMatrixAt(pi, m4);
      w.pillarOutline.setMatrixAt(pi++, m4);
    }
    w.pillarMesh.count = pi;
    w.pillarOutline.count = pi;
    w.pillarMesh.instanceMatrix.needsUpdate = true;
    w.pillarOutline.instanceMatrix.needsUpdate = true;

    // ── Earth-surf slab under the bender's feet ──
    w.slab.visible = b.slab > 0.001;
    if (w.slab.visible) {
      w.slab.position.set(b.x, b.y - 0.3, b.z);
      w.slab.rotation.set(0, b.yaw, Math.sin(t * 1.7) * 0.05);
    }

    // ── Boulder: popped from the floor by a stomp, launched by a punch ──
    w.boulder.visible = false;
    for (const bd of plan.boulders) {
      if (t < bd.tPop || t > bd.tImpact) continue;
      w.boulder.visible = true;
      if (t < bd.tLaunch) {
        w.boulder.position.set(bd.ax, lerp(-1.3, 1.9, easeOutBack((t - bd.tPop) / 0.14)), bd.az);
        w.boulder.rotation.set((t - bd.tPop) * 2, (t - bd.tPop) * 3, 0);
      } else {
        const k = (t - bd.tLaunch) / Math.max(1e-3, bd.tImpact - bd.tLaunch);
        w.boulder.position.set(lerp(bd.ax, bd.bx, k), lerp(1.9, 1.2, k) + Math.sin(k * Math.PI) * 1.2, lerp(bd.az, bd.bz, k));
        w.boulder.rotation.set((t - bd.tLaunch) * 6, (t - bd.tLaunch) * 8, (t - bd.tLaunch) * 4);
      }
    }

    // ── Pebbles levitating during the opening form, slammed down by the press ──
    let ci = 0;
    const lv = plan.levitate;
    if (t > lv.t0 && t < lv.tDrop + 1.6) {
      for (let i = 0; i < lv.count && ci < w.MAX_CHUNKS; i++) {
        const hh = (k) => hash01(i * 5 + k, 91.7);
        const big = hh(4) > 0.84;
        const size = big ? 0.3 + hh(5) * 0.3 : 0.07 + hh(5) * 0.16;
        const r = 1.4 + hh(3) * 4.2;
        const yH = 0.6 + hh(6) * 3.2 + (big ? 0.8 : 0);
        const hover = (tt) => {
          const rise = smooth(span(tt, lv.t0 + hh(7) * 0.9, lv.t0 + 1.3 + hh(7) * 1.3));
          return { rise, y: size * 0.5 + (yH - size * 0.5) * rise + Math.sin(tt * 1.6 + i) * 0.14 * rise };
        };
        const tt = Math.min(t, lv.tDrop);
        const ang = hh(1) * TAU + (tt - lv.t0) * (0.1 + hh(2) * 0.12);
        let { rise, y } = hover(tt);
        let shrink = 1;
        if (t > lv.tDrop) {
          const dt = t - lv.tDrop;
          y = Math.max(size * 0.5, y - (12 * dt + 20 * dt * dt));
          shrink = 1 - smooth(span(dt, 1.0, 1.6));
        }
        e.set(hh(8) * TAU + tt * (hh(9) - 0.5) * 2 * rise, hh(10) * TAU + tt * 0.6 * rise, 0, 'XYZ');
        q.setFromEuler(e);
        pos.set(lv.x + Math.cos(ang) * r, y, lv.z + Math.sin(ang) * r);
        scl.setScalar(size * shrink);
        m4.compose(pos, q, scl);
        w.chunkMesh.setMatrixAt(ci++, m4);
      }
    }

    // ── Debris chunks & dust (ballistic, one bounce, deterministic) ──
    let di = 0;
    if (options.debris) {
      const G = 22;
      for (let bi = plan.bursts.length - 1; bi >= 0; bi--) {
        const bu = plan.bursts[bi];
        const age = t - bu.t;
        if (age < 0 || age > 2.4) continue;
        for (let c = 0; c < bu.count && ci < w.MAX_CHUNKS; c++) {
          const hh = (k) => hash01(c * 7 + k, bu.seed);
          const life = 1.5 + hh(1) * 0.7;
          if (age > life) continue;
          const size = bu.size * (0.5 + hh(2) * 0.9);
          const ang = hh(3) * TAU;
          let sp = (3 + hh(4) * 7.5) * bu.spd;
          let vy = (5 + hh(5) * 7) * Math.sqrt(bu.spd);
          let x = bu.x + (hh(6) - 0.5) * 1.2;
          let z = bu.z + (hh(7) - 0.5) * 1.2;
          let tt = age;
          const tl1 = (vy + Math.sqrt(vy * vy + 2 * G * 0.05)) / G;
          let y;
          if (tt < tl1) {
            y = 0.2 + vy * tt - 0.5 * G * tt * tt;
            x += Math.cos(ang) * sp * tt;
            z += Math.sin(ang) * sp * tt;
          } else {
            x += Math.cos(ang) * sp * tl1;
            z += Math.sin(ang) * sp * tl1;
            tt -= tl1;
            vy = (G * tl1 - vy) * 0.35;
            sp *= 0.65;
            const tf = Math.min(tt, (2 * vy) / G);
            y = 0.15 + vy * tf - 0.5 * G * tf * tf;
            x += Math.cos(ang) * sp * tf;
            z += Math.sin(ang) * sp * tf;
          }
          const shrink = 1 - smooth(span(age, life - 0.3, life));
          e.set((hh(8) - 0.5) * 12 * age, (hh(9) - 0.5) * 12 * age, (hh(10) - 0.5) * 12 * age, 'XYZ');
          q.setFromEuler(e);
          pos.set(x, Math.max(0.12, y), z);
          scl.setScalar(size * shrink);
          m4.compose(pos, q, scl);
          w.chunkMesh.setMatrixAt(ci++, m4);
        }
        for (let k = 0; k < 3 && di < w.dust.length; k++) {
          const life = 1.6;
          if (age > life) continue;
          const sp = w.dust[di++];
          const a = hash01(k, bu.seed) * TAU;
          const spread = (0.6 + bu.size * 5 * bu.spd) * easeOutCubic(age / 0.9);
          sp.visible = true;
          sp.position.set(bu.x + Math.cos(a) * spread, 0.5 + age * 0.9, bu.z + Math.sin(a) * spread);
          const s = (1 + bu.size * 7 * bu.spd) * (0.6 + easeOutCubic(age / life) * 1.2);
          sp.scale.set(s, s, 1);
          sp.material.opacity = 0.75 * (1 - age / life);
        }
      }
    }
    w.chunkMesh.count = ci;
    w.chunkMesh.instanceMatrix.needsUpdate = true;
    for (; di < w.dust.length; di++) w.dust[di].visible = false;

    // ── The bender ──
    const bp = sampleBender(plan, Math.max(0, t - 1 / 30));
    const bender = w.bender;
    bender.position.set(b.x, b.y, b.z);
    bender.rotation.set(0, b.yaw, 0);
    applyRig(bender, b.pose, b.body, b.drop || 0);
    const u = bender.userData;
    setExpression(u, keyAt(plan.faceKeys.battle, t), keyAt(plan.faceKeys.grin, t));
    const sp = Math.min(1, (Math.hypot(b.x - bp.x, b.y - bp.y, b.z - bp.z) * 30) / 8);
    const wind = Math.sin(t * 7.5) * (0.14 + sp * 0.12);
    u.ribbonTailL.rotation.x = -0.45 + wind - sp * 0.7;
    u.ribbonTailR.rotation.x = -0.45 - wind - sp * 0.7;
    u.sashTailL.rotation.set(0.2 + sp * 0.5, 0, 0.18 + wind * 0.6);
    u.sashTailR.rotation.set(0.2 + sp * 0.5, 0, -0.18 - wind * 0.6);
    u.scarfA.rotation.x = 0.95 + sp * 0.5 + wind * 0.8;
    u.scarfB.rotation.x = 0.3 - sp * 0.2 - wind * 1.3;
    u.hairKnot.rotation.z = wind * 0.25;
  }
}

/* ───────────────────────── Public API & cache ───────────────────────── */

let cache = null;
const yieldToBrowser = () => new Promise((resolve) => setTimeout(resolve, 0));

function planFor(style) {
  const cfg = STYLES[style];
  return bakeKata(cache, cfg, options, (cache.seed ^ cfg.seedMix) >>> 0);
}

export function setEarthOptions(next) {
  const prevDensity = options.beatDensity;
  const prevHeight = options.wallHeight;
  Object.assign(options, next);
  if (cache && (options.beatDensity !== prevDensity || options.wallHeight !== prevHeight)) {
    for (const style of Object.keys(cache.plans)) cache.plans[style] = planFor(style);
  }
}

function disposeWorld(world) {
  world.scene.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      if (m.map) m.map.dispose();
      if (m.gradientMap) m.gradientMap.dispose();
      m.dispose();
    }
  });
}

async function prepareSourceData(svgString, onProgress) {
  onProgress('Loading 3D engine…', 0.05);
  await loadThree();
  const { width, height } = svgDimensions(svgString);
  onProgress('Reading the earth…', 0.15);
  await yieldToBrowser();
  const { ink, w, h, img, url } = await rasterizeArtwork(svgString, width, height);
  onProgress('Tracing stone lines…', 0.4);
  await yieldToBrowser();
  const built = buildPieces(ink, w, h);
  if (!built) throw new Error('Could not trace the artwork for the earthbending reveal.');
  onProgress('Carving the arena…', 0.75);
  await yieldToBrowser();
  const src = { width, height, rw: w, rh: h, img, url, ...built, boardR: Math.hypot(built.boardW, built.boardD) / 2 };
  src.world = buildScene(src);
  src.seed = (0xea27 ^ Math.imul(built.pieces.length, 2654435761) ^ (w << 9) ^ h) >>> 0;
  src.plans = {};
  return src;
}

/** Builds (or reuses) an earthbending reveal for Lineart Studio's canvas reveal runner. */
export async function createEarthReveal(svgString, style, { onProgress = () => {} } = {}) {
  if (!STYLES[style]) throw new Error(`Unknown earthbending style: ${style}`);
  if (!cache || cache.svg !== svgString) {
    const built = await prepareSourceData(svgString, onProgress);
    if (cache) {
      URL.revokeObjectURL(cache.url);
      disposeWorld(cache.world);
    }
    cache = { svg: svgString, ...built };
  }
  if (!cache.plans[style]) cache.plans[style] = planFor(style);
  getRenderer();
  onProgress('Ready', 1);

  const src = cache;
  const engine = new EarthbendEngine(src, src.world);
  return {
    width: src.width,
    height: src.height,
    render(ctx, time, duration) {
      engine.plan = src.plans[style] || (src.plans[style] = planFor(style));
      engine.render(ctx, time, duration);
    },
    reset() {}
  };
}

// Exposed for headless checks
export const __test = { buildPieces, bakeKata, realToAction, sampleBender, shotAt, cameraAt, STYLES, boxDist, plan: (style) => cache && cache.plans[style] };
