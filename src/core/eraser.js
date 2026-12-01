/**
 * Vector eraser for the traced line art.
 *
 * The artwork is a set of filled outline paths (VTracer output) in viewBox
 * units, where one unit is one pixel of the bitmap it was traced from. That
 * makes a raster round-trip exact enough to be invisible: an affected path is
 * filled into a canvas at 1 unit = 1 px, the eraser is cut out of it, and the
 * remainder is traced again. Paths the eraser doesn't touch are never modified.
 *
 * Two modes:
 *  - 'cut'   trims every path under the eraser at the eraser's radius,
 *            splitting strokes into separate pieces where needed.
 *  - 'whole' removes every path the eraser touches (a drawn stroke, which is a
 *            group of paths, is removed as a unit).
 *
 * An erase operation is { mode, radius, points: [{x, y}] } in viewBox units.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
const DRAWN_STROKE_SELECTOR = 'g[id^="added-stroke"]';

let scratch = null;
function scratchContext(width, height) {
  if (!scratch) scratch = document.createElement('canvas');
  scratch.width = width;
  scratch.height = height;
  return scratch.getContext('2d', { willReadFrequently: true });
}

/** Matrix from an element's own coordinates to the root SVG's user (viewBox) space. */
function toRootMatrix(root, element, rootInverse = DOMMatrix.fromMatrix(root.getScreenCTM()).inverse()) {
  return rootInverse.multiply(DOMMatrix.fromMatrix(element.getScreenCTM()));
}

// Root-space matrix and bounds per path. They don't change with zoom or pan,
// and editing replaces path elements (so stale entries are never reused);
// caching them keeps hit-testing fast enough to run on every pointer move.
const geometryCache = new WeakMap();
function pathGeometry(root, path, rootInverse) {
  let geometry = geometryCache.get(path);
  if (!geometry || geometry.d !== path.getAttribute('d') || geometry.transform !== path.getAttribute('transform')) {
    const matrix = toRootMatrix(root, path, rootInverse);
    geometry = {
      d: path.getAttribute('d'),
      transform: path.getAttribute('transform'),
      matrix,
      box: transformedBox(path.getBBox(), matrix)
    };
    geometryCache.set(path, geometry);
  }
  return geometry;
}

function transformedBox(box, matrix) {
  const corners = [
    new DOMPoint(box.x, box.y),
    new DOMPoint(box.x + box.width, box.y),
    new DOMPoint(box.x, box.y + box.height),
    new DOMPoint(box.x + box.width, box.y + box.height)
  ].map((point) => point.matrixTransform(matrix));
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  return {
    x0: Math.min(...xs),
    y0: Math.min(...ys),
    x1: Math.max(...xs),
    y1: Math.max(...ys)
  };
}

function eraserBox(op) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const point of op.points) {
    x0 = Math.min(x0, point.x);
    y0 = Math.min(y0, point.y);
    x1 = Math.max(x1, point.x);
    y1 = Math.max(y1, point.y);
  }
  return { x0: x0 - op.radius, y0: y0 - op.radius, x1: x1 + op.radius, y1: y1 + op.radius };
}

function intersect(a, b) {
  const box = {
    x0: Math.max(a.x0, b.x0),
    y0: Math.max(a.y0, b.y0),
    x1: Math.min(a.x1, b.x1),
    y1: Math.min(a.y1, b.y1)
  };
  return box.x0 < box.x1 && box.y0 < box.y1 ? box : null;
}

/** Whole-pixel region covering a box. */
function pixelRegion(box) {
  const x = Math.floor(box.x0);
  const y = Math.floor(box.y0);
  return {
    x,
    y,
    width: Math.max(1, Math.ceil(box.x1) - x),
    height: Math.max(1, Math.ceil(box.y1) - y)
  };
}

/**
 * Paints the eraser footprint (a round-capped polyline of the eraser's diameter)
 * in a single draw call, so it also works as one shape under 'destination-in'.
 */
export function paintEraser(context, op) {
  const { points, radius } = op;
  if (points.length === 0) return;
  if (points.length === 1) {
    context.beginPath();
    context.arc(points[0].x, points[0].y, radius, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.lineWidth = radius * 2;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  context.moveTo(points[0].x, points[0].y);
  for (let index = 1; index < points.length; index++) {
    context.lineTo(points[index].x, points[index].y);
  }
  context.stroke();
}

function fillRule(path) {
  return getComputedStyle(path).fillRule === 'evenodd' ? 'evenodd' : 'nonzero';
}

function fillPath(context, path, matrix, region) {
  context.setTransform(1, 0, 0, 1, -region.x, -region.y);
  context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f);
  context.fill(new Path2D(path.getAttribute('d') || ''), fillRule(path));
}

/** True when the path's filled area overlaps the eraser footprint. */
function eraserTouches(path, matrix, box, op, opBox) {
  const overlap = intersect(box, opBox);
  if (!overlap) return false;
  const region = pixelRegion(overlap);
  const context = scratchContext(region.width, region.height);
  context.fillStyle = '#000';
  context.strokeStyle = '#000';
  fillPath(context, path, matrix, region);
  context.setTransform(1, 0, 0, 1, -region.x, -region.y);
  context.globalCompositeOperation = 'destination-in';
  paintEraser(context, op);
  context.globalCompositeOperation = 'source-over';
  const data = context.getImageData(0, 0, region.width, region.height).data;
  for (let index = 3; index < data.length; index += 4) {
    if (data[index] > 96) return true;
  }
  return false;
}

/** Paths whose fill overlaps the eraser, with their matrix and root-space box. */
export function findTouchedPaths(root, op) {
  if (op.points.length === 0) return [];
  const opBox = eraserBox(op);
  const touched = [];
  const rootInverse = DOMMatrix.fromMatrix(root.getScreenCTM()).inverse();
  for (const path of root.querySelectorAll('path')) {
    let matrix;
    let box;
    try {
      ({ matrix, box } = pathGeometry(root, path, rootInverse));
    } catch {
      continue; // not rendered
    }
    if (!intersect(box, opBox)) continue;
    if (eraserTouches(path, matrix, box, op, opBox)) touched.push({ path, matrix, box });
  }
  return touched;
}

function parseTranslate(transform) {
  const match = /translate\(\s*([-\d.e]+)(?:[\s,]+([-\d.e]+))?\s*\)/i.exec(transform || '');
  return match ? new DOMMatrix().translate(Number(match[1]), Number(match[2] || 0)) : new DOMMatrix();
}

function formatMatrix(matrix) {
  const round = (value) => Math.round(value * 1000) / 1000;
  if (matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1) {
    return `translate(${round(matrix.e)},${round(matrix.f)})`;
  }
  return `matrix(${[matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].map(round).join(' ')})`;
}

/**
 * Cuts the eraser out of one path. Returns the replacement path elements
 * (empty when nothing is left), positioned in the original path's parent.
 */
function cutPath(root, { path, matrix, box }, op, trace) {
  const viewBox = root.viewBox.baseVal;
  const bounds = intersect(
    { x0: box.x0 - 2, y0: box.y0 - 2, x1: box.x1 + 2, y1: box.y1 + 2 },
    { x0: viewBox.x, y0: viewBox.y, x1: viewBox.x + viewBox.width, y1: viewBox.y + viewBox.height }
  );
  if (!bounds) return [];
  const region = pixelRegion(bounds);
  const context = scratchContext(region.width, region.height);
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, region.width, region.height);
  context.fillStyle = '#000';
  fillPath(context, path, matrix, region);
  context.setTransform(1, 0, 0, 1, -region.x, -region.y);
  context.fillStyle = '#fff';
  context.strokeStyle = '#fff';
  paintEraser(context, op);
  context.setTransform(1, 0, 0, 1, 0, 0);

  const imageData = context.getImageData(0, 0, region.width, region.height);
  const pixels = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength);
  let remaining = 0;
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index] < 128) remaining++;
  }
  if (remaining === 0) return [];

  const parsed = new DOMParser().parseFromString(trace(pixels, region.width, region.height), 'image/svg+xml');
  if (parsed.querySelector('parsererror')) throw new Error('The eraser could not re-trace the trimmed line.');

  const parent = path.parentNode;
  const parentMatrix = parent === root ? new DOMMatrix() : toRootMatrix(root, parent);
  const toParent = parentMatrix.inverse().multiply(new DOMMatrix().translate(region.x, region.y));
  const replacements = [];
  for (const traced of parsed.querySelectorAll('path')) {
    const piece = document.createElementNS(SVG_NS, 'path');
    for (const attribute of path.attributes) {
      if (!['d', 'transform', 'id'].includes(attribute.name)) piece.setAttribute(attribute.name, attribute.value);
    }
    piece.setAttribute('d', traced.getAttribute('d'));
    piece.setAttribute('transform', formatMatrix(toParent.multiply(parseTranslate(traced.getAttribute('transform')))));
    replacements.push(piece);
  }
  return replacements;
}

/**
 * Applies an erase operation to the mounted artwork.
 * `trace(pixels, width, height)` returns SVG markup for a black-on-white RGBA bitmap.
 * Returns { changed, removedStrokeIds } — ids of drawn strokes that are now gone entirely.
 */
export function applyErase(root, op, trace) {
  const touched = findTouchedPaths(root, op);
  const removedStrokeIds = new Set();
  if (touched.length === 0) return { changed: false, removedStrokeIds };

  if (op.mode === 'whole') {
    for (const { path } of touched) {
      const stroke = path.closest(DRAWN_STROKE_SELECTOR);
      if (stroke) {
        removedStrokeIds.add(stroke.id);
        stroke.remove();
      } else {
        path.remove();
      }
    }
    return { changed: true, removedStrokeIds };
  }

  // Trace everything first, then swap, so a failure leaves the artwork untouched.
  const replacements = touched.map((entry) => [entry.path, cutPath(root, entry, op, trace)]);
  for (const [path, pieces] of replacements) {
    for (const piece of pieces) path.before(piece);
    const stroke = path.closest(DRAWN_STROKE_SELECTOR);
    path.remove();
    if (stroke && !stroke.querySelector('path')) {
      removedStrokeIds.add(stroke.id);
      stroke.remove();
    }
  }
  return { changed: true, removedStrokeIds };
}
