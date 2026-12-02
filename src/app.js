import initVTracer, { to_svg as traceBitmap } from '../node_modules/vtracer-wasm/vtracer.js';
import { Vectorizer } from './core/vectorizer.js';
import {
  createRevealSvg,
  initializeReveal,
  recordWebM,
  setRevealProgress
} from './animator/pen-sketch.js';
import { createInkReveal, inkNaturalDuration, isInkStyle, recordInkWebM } from './animator/ink-reveals.js';
import {
  createFourierReveal,
  FOURIER_DEFAULTS,
  FOURIER_NATURAL_DURATION,
  isFourierStyle,
  setFourierOptions
} from './animator/fourier-reveal.js';
import {
  createNinjaReveal,
  isNinjaStyle,
  NINJA_DEFAULTS,
  NINJA_NATURAL_DURATION,
  setNinjaOptions
} from './animator/ninja-battle.js';
import {
  createEarthReveal,
  isEarthStyle,
  EARTH_DEFAULTS,
  EARTH_NATURAL_DURATION,
  setEarthOptions
} from './animator/earth-bending.js';
import { HistoryManager } from './core/history.js';
import { applyErase, findTouchedPaths } from './core/eraser.js';

const MAX_DIMENSION = 750;
const UPSCALE = 2;
const DEFAULT_P = 20;
const DEFAULT_PHI = 0.6;
// VTracer settings for the line-art mask. 'polygon' follows the mask's pixel edges, so the
// SVG matches the Lines preview; 'spline' fitting inflated small strokes into blobs and
// dropped about 1 in 6 short marks entirely.
const MASK_TRACE_CONFIG = {
  binary: true,
  mode: 'polygon',
  hierarchical: 'cutout',
  cornerThreshold: 60,
  lengthThreshold: 4,
  maxIterations: 10,
  spliceThreshold: 45,
  colorPrecision: 6,
  layerDifference: 16,
  pathPrecision: 2
};
const SVG_NS = 'http://www.w3.org/2000/svg';
const BRUSH_STYLES = {
  calligraphy: { widthScale: 1, maxScale: 2, opacity: 1, cap: 'round', roughness: 0 },
  monoline: { widthScale: 0.75, maxScale: 0.75, opacity: 1, cap: 'round', roughness: 0 },
  marker: { widthScale: 2.2, maxScale: 2.2, opacity: 0.58, cap: 'square', roughness: 0 },
  pencil: { widthScale: 0.48, maxScale: 0.95, opacity: 0.82, cap: 'round', roughness: 0.22 }
};
const BRUSH_ICON_PATHS = {
  calligraphy: 'M20.5 3.5c-4.2.1-7.8 2.1-10.5 5.5L3 16v5h5l7-7c3.4-2.7 5.4-6.3 5.5-10.5zM6 18v-1l5.2-5.2 1 1L7 18H6z',
  monoline: 'M4 20l1.7-5.1L17.2 3.4l3.4 3.4L9.1 18.3 4 20zm4.4-3.4L18 7l-1-1L7.4 15.6l1 1z',
  marker: 'M4 4h10l6 6v6H10l-6-6V4zm3 3v3l4 4h5v-3l-4-4H7zM4 18h16v3H4z',
  pencil: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.42l-2.33-2.33a1 1 0 0 0-1.42 0l-1.83 1.83 3.75 3.75 1.83-1.83z'
};

const elements = {
  engineStatus: document.getElementById('engine-status'),
  imageUpload: document.getElementById('image-upload'),
  uploadLabel: document.getElementById('upload-label'),
  sigma: document.getElementById('sigma'),
  sigmaValue: document.getElementById('sigma-value'),
  epsilon: document.getElementById('epsilon'),
  epsilonValue: document.getElementById('epsilon-value'),
  minArea: document.getElementById('min-area'),
  minAreaValue: document.getElementById('min-area-value'),
  polygon: document.getElementById('polygon'),
  appLayout: document.getElementById('app-layout'),
  controlsDrawer: document.getElementById('controls-drawer'),
  closeDrawer: document.getElementById('close-drawer'),
  openDrawer: document.getElementById('open-drawer'),
  boundaryMode: document.getElementById('boundary-mode'),
  clearBoundary: document.getElementById('clear-boundary'),
  boundaryHelp: document.getElementById('boundary-help'),
  enhanceFaces: document.getElementById('enhance-faces'),
  enableRoi: document.getElementById('enable-roi'),
  emphasizeRois: document.getElementById('emphasize-rois'),
  clearRois: document.getElementById('clear-rois'),
  roiCount: document.getElementById('roi-count'),
  roiStatus: document.getElementById('roi-status'),
  background: document.getElementById('background'),
  artworkViewToggle: document.getElementById('artwork-view-toggle'),
  paperBackdrop: document.getElementById('paper-backdrop'),
  togglePaper: document.getElementById('toggle-paper'),
  toggleOverlay: document.getElementById('toggle-overlay'),
  traceButton: document.getElementById('trace-button'),
  downloadButton: document.getElementById('download-button'),
  message: document.getElementById('message'),
  dimensions: document.getElementById('dimensions'),
  sourcePreview: document.getElementById('source-preview'),
  sourcePreviewStage: document.getElementById('source-preview-stage'),
  roiCanvas: document.getElementById('roi-canvas'),
  boundaryCanvas: document.getElementById('boundary-canvas'),
  sourceEmpty: document.getElementById('source-empty'),
  resultEmpty: document.getElementById('result-empty'),
  vectorCard: document.getElementById('vector-card'),
  fullscreenToggle: document.getElementById('fullscreen-toggle'),
  traceLabel: document.getElementById('trace-label'),
  uploadCard: document.getElementById('upload-card'),
  stageLoading: document.getElementById('stage-loading'),
  stageLoadingText: document.getElementById('stage-loading-text'),
  stageProgress: document.getElementById('stage-progress'),
  stageProgressBar: document.getElementById('stage-progress-bar'),
  zoomControls: document.getElementById('zoom-controls'),
  zoomIn: document.getElementById('zoom-in'),
  zoomOut: document.getElementById('zoom-out'),
  zoomReset: document.getElementById('zoom-reset'),
  railToast: document.getElementById('rail-toast'),
  railToastUndo: document.getElementById('rail-toast-undo'),
  vectorPreview: document.getElementById('vector-preview'),
  vectorViewport: document.getElementById('vector-viewport'),
  sourceRailToggle: document.getElementById('source-rail-toggle'),
  sourceRailHandle: document.getElementById('source-rail-handle'),
  referenceOverlay: document.getElementById('reference-overlay'),
  drawingCanvas: document.getElementById('drawing-canvas'),
  artworkActions: document.getElementById('artwork-actions'),
  referenceControls: document.getElementById('reference-controls'),
  showReference: document.getElementById('show-reference'),
  referenceOpacity: document.getElementById('reference-opacity'),
  referenceOpacityValue: document.getElementById('reference-opacity-value'),
  referenceUpload: document.getElementById('reference-upload'),
  useSourceReference: document.getElementById('use-source-reference'),
  referenceHelp: document.getElementById('reference-help'),
  artworkMessage: document.getElementById('artwork-message'),
  toggleDrawing: document.getElementById('toggle-drawing'),
  brushStyle: document.getElementById('brush-style'),
  brushSize: document.getElementById('brush-size'),
  brushSizeValue: document.getElementById('brush-size-value'),
  brushColor: document.getElementById('brush-color'),
  undoDrawing: document.getElementById('undo-drawing'),
  redoDrawing: document.getElementById('redo-drawing'),
  undoAnchor: document.getElementById('undo-anchor'),
  drawToolbar: document.getElementById('draw-toolbar'),
  brushButtons: [...document.querySelectorAll('#draw-toolbar [data-brush]')],
  drawUndo: document.getElementById('draw-undo'),
  handTool: document.getElementById('hand-tool'),
  eraserTool: document.getElementById('eraser-tool'),
  eraserSize: document.getElementById('eraser-size'),
  eraserSizeValue: document.getElementById('eraser-size-value'),
  eraserSizeRing: document.getElementById('eraser-size-ring'),
  eraserMode: document.getElementById('eraser-mode'),
  eraserModeButtons: [...document.querySelectorAll('#draw-toolbar [data-eraser-mode]')],
  drawRedo: document.getElementById('draw-redo'),
  drawDone: document.getElementById('draw-done'),
  brushSizeDot: document.getElementById('brush-size-dot'),
  brushCursor: document.getElementById('brush-cursor'),
  redoAnchor: document.getElementById('redo-anchor'),
  animationFamily: document.getElementById('animation-family'),
  animationVariant: document.getElementById('animation-variant'),
  animationVariantControl: document.getElementById('animation-variant-control'),
  animationVariantLabel: document.getElementById('animation-variant-label'),
  styleBlurb: document.getElementById('style-blurb'),
  fourierSettings: document.getElementById('fourier-settings'),
  fourierCircles: document.getElementById('fourier-circles'),
  fourierCirclesValue: document.getElementById('fourier-circles-value'),
  fourierDepth: document.getElementById('fourier-depth'),
  fourierDepthValue: document.getElementById('fourier-depth-value'),
  fourierDepthControl: document.getElementById('fourier-depth-control'),
  fourierFollow: document.getElementById('fourier-follow'),
  fourierTrail: document.getElementById('fourier-trail'),
  fourierVignette: document.getElementById('fourier-vignette'),
  fourierReset: document.getElementById('fourier-reset'),
  ninjaSettings: document.getElementById('ninja-settings'),
  ninjaDensity: document.getElementById('ninja-density'),
  ninjaDensityValue: document.getElementById('ninja-density-value'),
  ninjaDrama: document.getElementById('ninja-drama'),
  ninjaDramaValue: document.getElementById('ninja-drama-value'),
  ninjaImpact: document.getElementById('ninja-impact'),
  ninjaSmoke: document.getElementById('ninja-smoke'),
  ninjaReset: document.getElementById('ninja-reset'),
  earthSettings: document.getElementById('earth-settings'),
  earthDensity: document.getElementById('earth-density'),
  earthDensityValue: document.getElementById('earth-density-value'),
  earthHeight: document.getElementById('earth-height'),
  earthHeightValue: document.getElementById('earth-height-value'),
  earthDrama: document.getElementById('earth-drama'),
  earthDramaValue: document.getElementById('earth-drama-value'),
  earthImpact: document.getElementById('earth-impact'),
  earthDebris: document.getElementById('earth-debris'),
  earthReset: document.getElementById('earth-reset'),
  toast: document.getElementById('toast'),
  sourceViewToggle: document.getElementById('source-view-toggle'),
  viewPhoto: document.getElementById('view-photo'),
  viewLines: document.getElementById('view-lines'),
  linePreview: document.getElementById('line-preview'),
  livePreview: document.getElementById('live-preview'),
  autoGenerate: document.getElementById('auto-generate'),
  playAnimation: document.getElementById('play-animation'),
  animationStyle: document.getElementById('animation-style'),
  animationDuration: document.getElementById('animation-duration'),
  animationDurationValue: document.getElementById('animation-duration-value'),
  animationDurationNumber: document.getElementById('animation-duration-number'),
  durationPresets: Array.from(document.querySelectorAll('.duration-presets [data-duration]')),
  durationAuto: document.getElementById('duration-auto'),
  playbackBar: document.getElementById('playback-bar'),
  playbackStop: document.getElementById('playback-stop'),
  playbackScrubber: document.getElementById('playback-scrubber'),
  playbackTime: document.getElementById('playback-time'),
  playbackLoop: document.getElementById('playback-loop'),
  stageCancel: document.getElementById('stage-cancel'),
  animationHold: document.getElementById('animation-hold'),
  animationHoldValue: document.getElementById('animation-hold-value'),
  recordWebM: document.getElementById('record-webm'),
  downloadWebM: document.getElementById('download-webm')
};

const state = {
  cv: null,
  faceDetector: null,
  faceDetectorPromise: null,
  image: null,
  svg: null,
  vectorSvg: null,
  mask: null,
  sourceUrl: null,
  webmUrl: null,
  referenceUrl: null,
  referenceUsesCustomImage: false,
  drawerCollapsed: false,
  drawerAutoOpened: false,
  sourceRailCollapsed: false,
  baseCenterlines: null,
  manualRegions: [],
  faceRegions: [],
  faceRegionsFor: null, // the image faceRegions were detected on
  currentRoi: null,
  activeRoiEdit: null,
  boundaryPoints: [],
  boundaryClosed: false,
  currentBoundaryStroke: null,
  boundaryDragIndex: -1,
  additions: [],
  reveal: null,
  currentStroke: null,
  // Finished strokes waiting to be vectorized; they stay painted on the drawing
  // canvas until their vector replaces them, so drawing never has to wait.
  pendingStrokes: [],
  vectorizing: false,
  drawingModeAfterQueue: null,
  tool: 'brush', // 'brush' | 'eraser' (panning is layered on top; see zoom.hand)
  drawingMode: false,
  busy: false,
  recordAbort: null,
  strokeCounter: 0,
  sourceView: 'photo',
  animationFrameId: null
};

// Undo/redo for drawn strokes
const history = new HistoryManager(60);

// Animation preview state (see "Animation playback" below)
const player = {
  session: null,
  preparing: null,
  time: 0,
  playing: false,
  startTime: 0,
  startedAt: 0,
  resumeAfterScrub: false
};

function setMessage(text, isError = false) {
  elements.message.textContent = text;
  elements.message.classList.toggle('is-error', isError);
}

// Resolves after the browser has had a chance to paint. The timeout covers
// hidden tabs, where requestAnimationFrame never fires.
function nextPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
    setTimeout(resolve, 80);
  });
}

// Loading indicator over the artwork card. `blocking` dims the whole stage
// (used while generating); otherwise it is a small chip that leaves the
// artwork visible (stroke vectorizing, recording). `progress` is 0..1, or
// null for an indeterminate bar, or undefined for no bar.
function setStageLoading(text, { blocking = false, progress } = {}) {
  elements.stageLoading.hidden = false;
  elements.stageLoading.classList.toggle('is-blocking', blocking);
  elements.stageLoadingText.textContent = text;
  const hasBar = progress !== undefined;
  elements.stageProgress.hidden = !hasBar;
  elements.stageProgress.classList.toggle('is-indeterminate', hasBar && progress === null);
  elements.stageProgressBar.style.width = hasBar && progress !== null
    ? `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`
    : '';
}

function clearStageLoading() {
  elements.stageLoading.hidden = true;
}

// ---- Canvas-only zoom & pan (drawing mode) --------------------------------
// The transform lives on the vector viewport, so the page itself never zooms
// or scrolls. Pointer coordinates are read from getBoundingClientRect(), which
// already includes the transform, so drawing stays accurate at any zoom.
const ZOOM_MIN = 1;
const ZOOM_MAX = 8;
const zoom = {
  scale: 1,
  x: 0,
  y: 0,
  space: false,
  hand: false, // sticky pan tool (H): works where holding a key blocks trackpad clicks
  pan: null,
  pinch: null,
  pointers: new Map()
};

// Last hover position of the brush outline (see "Brush cursor" below)
const brushCursor = { x: 0, y: 0, visible: false };

function applyZoom() {
  const { scale, x, y } = zoom;
  elements.vectorViewport.style.transform = scale === 1 && x === 0 && y === 0
    ? ''
    : `translate(${x}px, ${y}px) scale(${scale})`;
  elements.zoomReset.textContent = `${Math.round(scale * 100)}%`;
  updateBrushCursor();
}

function clampZoomPan() {
  // Panning works at every zoom level (including 100%); just keep a margin of
  // artwork inside the preview so it can't be lost off-screen.
  const keep = 48;
  const limitX = Math.max(0, (elements.vectorViewport.offsetWidth * zoom.scale
    + elements.vectorPreview.clientWidth) / 2 - keep);
  const limitY = Math.max(0, (elements.vectorViewport.offsetHeight * zoom.scale
    + elements.vectorPreview.clientHeight) / 2 - keep);
  zoom.x = Math.min(limitX, Math.max(-limitX, zoom.x));
  zoom.y = Math.min(limitY, Math.max(-limitY, zoom.y));
}

// Zoom so the artwork point under (clientX, clientY) stays under the cursor.
function zoomAt(nextScale, clientX, clientY) {
  const scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextScale));
  if (scale === zoom.scale) return;
  const rect = elements.vectorViewport.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2 - zoom.x;
  const centerY = rect.top + rect.height / 2 - zoom.y;
  const ratio = scale / zoom.scale;
  zoom.x = clientX - centerX - ratio * (clientX - centerX - zoom.x);
  zoom.y = clientY - centerY - ratio * (clientY - centerY - zoom.y);
  zoom.scale = scale;
  clampZoomPan();
  applyZoom();
}

function zoomAtPreviewCenter(factor) {
  const rect = elements.vectorPreview.getBoundingClientRect();
  zoomAt(zoom.scale * factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
}

function resetZoom() {
  zoom.scale = 1;
  zoom.x = 0;
  zoom.y = 0;
  zoom.pan = null;
  zoom.pinch = null;
  zoom.pointers.clear();
  elements.vectorPreview.classList.remove('is-panning');
  applyZoom();
}

// Sliders, colour pickers, checkboxes and buttons don't take text, so shortcuts
// keep working after one of them was clicked.
const NON_TEXT_INPUTS = new Set(['range', 'color', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file']);
function isTypingTarget(target) {
  const field = target?.closest?.('input, textarea, select, [contenteditable]');
  if (!field) return false;
  return !(field.tagName === 'INPUT' && NON_TEXT_INPUTS.has(field.type));
}

function cancelCurrentStroke() {
  if (!state.currentStroke) return;
  state.currentStroke = null;
  drawCurrentStroke();
}

function pinchMetrics() {
  const [a, b] = [...zoom.pointers.values()];
  return {
    distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2
  };
}

function setGenerating(generating) {
  elements.traceButton.classList.toggle('is-loading', generating);
  elements.traceButton.setAttribute('aria-busy', String(generating));
  elements.traceButton.setAttribute('aria-label', generating ? 'Generating SVG' : 'Generate SVG');
  elements.traceLabel.textContent = generating ? 'Generating…' : 'Generate SVG';
}

let toastTimer = null;

/** Brief notice for one-off events (stroke added, recording ready); the status line keeps the current state. */
function showToast(text, isError = false) {
  elements.toast.textContent = text;
  elements.toast.classList.toggle('is-error', isError);
  elements.toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    elements.toast.hidden = true;
  }, isError ? 5000 : 3200);
}

function setArtworkMessage(text, isError = false) {
  elements.artworkMessage.textContent = text;
  elements.artworkMessage.classList.toggle('is-error', isError);
}

function animationLabel() {
  const option = elements.animationStyle.options[elements.animationStyle.selectedIndex];
  const group = option.parentElement;
  // Variants like "折纸 · Packet" need their family to read well on their own
  return group.label === 'Sketch' ? option.textContent : `${group.label} · ${option.textContent}`;
}

function updateButtons() {
  const hasArtwork = Boolean(state.svg);
  elements.traceButton.disabled = !state.image || !state.cv || state.busy;
  elements.enhanceFaces.disabled = !state.image || state.busy;
  elements.enableRoi.disabled = !state.image || state.busy;
  // Emphasis needs regions to emphasize: faces or custom regions must be switched on
  const hasRegionSource = elements.enhanceFaces.checked || elements.enableRoi.checked;
  elements.emphasizeRois.disabled = !state.image || state.busy || !hasRegionSource;
  elements.emphasizeRois.closest('label').title = hasRegionSource
    ? ''
    : 'Turn on face details or custom regions first';
  elements.clearRois.disabled = state.manualRegions.length === 0 || state.busy;
  elements.clearBoundary.disabled = state.boundaryPoints.length === 0 || state.busy;
  elements.downloadButton.disabled = !hasArtwork || state.busy;
  // Vectorizing drawn strokes runs in the background: drawing, brush changes and
  // undo stay available (undo/exit are queued until the strokes are done).
  const drawingLocked = state.busy && !state.vectorizing;
  const canUndo = history.canUndo() || state.pendingStrokes.some((stroke) => !stroke.cancelled);
  elements.toggleDrawing.disabled = !hasArtwork || drawingLocked;
  elements.undoDrawing.disabled = !canUndo || drawingLocked;
  elements.redoDrawing.disabled = !history.canRedo() || state.busy;
  elements.drawUndo.disabled = elements.undoDrawing.disabled;
  elements.drawRedo.disabled = elements.redoDrawing.disabled;
  elements.drawDone.disabled = drawingLocked;
  elements.undoAnchor.dataset.tooltip = canUndo ? 'Undo (Ctrl+Z)' : 'Nothing to undo';
  elements.redoAnchor.dataset.tooltip = history.canRedo() ? 'Redo (Ctrl+Shift+Z)' : 'Nothing to redo';
  elements.brushStyle.disabled = drawingLocked;
  elements.brushSize.disabled = drawingLocked;
  elements.brushColor.disabled = drawingLocked;
  for (const button of elements.brushButtons) button.disabled = drawingLocked;
  elements.eraserTool.disabled = drawingLocked;
  elements.eraserSize.disabled = drawingLocked;
  for (const button of elements.eraserModeButtons) button.disabled = drawingLocked;
  elements.autoGenerate.disabled = state.busy;
  for (const control of elements.fourierSettings.querySelectorAll('input, button')) control.disabled = state.busy;
  for (const control of elements.ninjaSettings.querySelectorAll('input, button')) control.disabled = state.busy;
  for (const control of elements.earthSettings.querySelectorAll('input, button')) control.disabled = state.busy;
  elements.sourceViewToggle.hidden = !state.image || !state.cv;
  elements.playAnimation.disabled = !hasArtwork || state.busy;
  elements.recordWebM.disabled = !hasArtwork || state.busy;
  // Timeline controls: shown with the artwork, locked while preparing or recording
  elements.playbackBar.hidden = !hasArtwork;
  elements.playbackScrubber.disabled = !hasArtwork || state.busy;
  elements.animationFamily.disabled = state.busy;
  elements.animationVariant.disabled = state.busy;
  elements.animationDuration.disabled = state.busy;
  elements.animationDurationNumber.disabled = state.busy;
  elements.animationHold.disabled = state.busy;
  for (const chip of [...elements.durationPresets, elements.durationAuto]) chip.disabled = state.busy;
  updatePlaybackUi();
}

function updateDrawingButtonLabel() {
  const label = state.drawingMode ? 'Finish drawing (D or Esc)' : 'Draw on canvas (D)';
  elements.toggleDrawing.setAttribute('aria-label', label);
  elements.toggleDrawing.setAttribute('aria-pressed', String(state.drawingMode));
  elements.toggleDrawing.classList.toggle('is-active', state.drawingMode);
  elements.toggleDrawing.dataset.tooltip = label;
  updateDrawingButtonIcon();
}

function updateDrawingButtonIcon() {
  const path = elements.toggleDrawing.querySelector('path');
  if (!path) return;
  const style = elements.brushStyle.value;
  path.setAttribute('d', BRUSH_ICON_PATHS[style] || BRUSH_ICON_PATHS.pencil);
  elements.toggleDrawing.dataset.brushStyle = style;
}

function loadOpenCv() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/node_modules/@techstark/opencv-js/dist/opencv.js';
    script.onload = async () => {
      try {
        if (!window.cv) {
          throw new Error('OpenCV.js loaded without exposing its runtime.');
        }
        const wasmDirectory = new URL('../node_modules/@techstark/opencv-js/dist/', import.meta.url);
        const cv = typeof window.cv === 'function'
          ? await window.cv({ locateFile: (file) => new URL(file, wasmDirectory).href })
          : await window.cv;
        if (!cv.Mat || (!cv.createCLAHE && !cv.CLAHE)) {
          throw new Error('The OpenCV.js runtime is missing required image-processing functions.');
        }
        resolve(cv);
      } catch (error) {
        reject(error);
      }
    };
    script.onerror = () => reject(new Error('Could not load OpenCV.js. Restart the local server and try again.'));
    document.head.appendChild(script);
  });
}

function fitDimensions(width, height) {
  const scale = Math.min(1, MAX_DIMENSION / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale))
  };
}

function roiImageGeometry(width, height) {
  if (!state.image || width <= 0 || height <= 0) return null;
  const scale = Math.min(
    width / state.image.naturalWidth,
    height / state.image.naturalHeight
  );
  const displayWidth = state.image.naturalWidth * scale;
  const displayHeight = state.image.naturalHeight * scale;
  return {
    scale,
    offsetX: (width - displayWidth) / 2,
    offsetY: (height - displayHeight) / 2
  };
}

function resizeRoiCanvas() {
  if (!state.image) return;
  const bounds = elements.sourcePreviewStage.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  elements.roiCanvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
  elements.roiCanvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
  refreshRoiCanvas();
  resizeBoundaryCanvas();
  paintLinePreview();
}

function setDrawerCollapsed(collapsed, autoOpened = false) {
  if (window.matchMedia('(max-width: 760px)').matches) return;
  state.drawerCollapsed = collapsed;
  state.drawerAutoOpened = !collapsed && autoOpened;
  elements.appLayout.classList.toggle('is-drawer-collapsed', collapsed);
  elements.openDrawer.setAttribute('aria-expanded', String(!collapsed));
  elements.openDrawer.hidden = !collapsed;
  window.setTimeout(resizeVectorStage, 220);
}

function currentReferenceSource() {
  return state.referenceUsesCustomImage && state.referenceUrl
    ? state.referenceUrl
    : state.sourceUrl;
}

function refreshReferenceOverlay() {
  const source = currentReferenceSource();
  const visible = Boolean(state.svg) && elements.showReference.checked && Boolean(source);
  if (visible && elements.referenceOverlay.src !== source) {
    elements.referenceOverlay.src = source;
  }
  elements.referenceOverlay.style.opacity = `${Number(elements.referenceOpacity.value) / 100}`;
  elements.referenceOverlay.hidden = !visible;
  elements.toggleOverlay.setAttribute('aria-pressed', String(elements.showReference.checked));
  elements.artworkViewToggle.hidden = !state.svg;
  applyPaperBackdrop();
  elements.referenceHelp.textContent = state.referenceUsesCustomImage
    ? 'Custom image appears beneath the SVG while drawing.'
    : 'The source image appears beneath the SVG while drawing.';
}

// ---- Artwork backdrop (view only) ---------------------------------------------
// The generated SVG is always transparent. "Paper" paints white behind the
// artwork on screen only, layered beneath the reference overlay, so line art is
// readable on the dark UI without ever hiding the overlay. Whether the
// downloaded file gets a white background is a separate export option.
function applyPaperBackdrop() {
  const paper = elements.paperBackdrop.checked;
  elements.vectorViewport.classList.toggle('has-paper', paper);
  elements.togglePaper.setAttribute('aria-pressed', String(paper));
}

function setPaperBackdrop(paper) {
  elements.paperBackdrop.checked = paper;
  elements.paperBackdrop.dispatchEvent(new Event('change', { bubbles: true }));
}

function setOverlayVisible(visible) {
  if (!state.svg || elements.showReference.checked === visible) return;
  elements.showReference.checked = visible;
  elements.showReference.dispatchEvent(new Event('change', { bubbles: true }));
}

/** The SVG as downloaded: the export background option is applied here, never to the working artwork. */
function exportSvgMarkup() {
  if (!elements.background.checked) return state.svg;
  const root = parseSvg(state.svg);
  const viewBox = root.viewBox.baseVal;
  const rect = document.createElementNS(SVG_NS, 'rect');
  rect.setAttribute('x', String(viewBox.x));
  rect.setAttribute('y', String(viewBox.y));
  rect.setAttribute('width', String(viewBox.width));
  rect.setAttribute('height', String(viewBox.height));
  rect.setAttribute('fill', '#fff');
  root.insertBefore(rect, root.firstChild);
  root.removeAttribute('id');
  root.removeAttribute('class');
  return new XMLSerializer().serializeToString(root);
}

function setReferenceControlsVisible(visible) {
  elements.referenceControls.hidden = !visible;
  refreshReferenceOverlay();
}

function loadReferenceImage(file) {
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    setArtworkMessage('Choose a PNG, JPEG, or WebP reference image.', true);
    return;
  }
  if (state.referenceUrl) URL.revokeObjectURL(state.referenceUrl);
  state.referenceUrl = URL.createObjectURL(file);
  state.referenceUsesCustomImage = true;
  elements.showReference.checked = true;
  refreshReferenceOverlay();
  setSourceRailCollapsed(true, { notify: true });
}

function useSourceReference() {
  state.referenceUsesCustomImage = false;
  elements.showReference.checked = true;
  refreshReferenceOverlay();
  setSourceRailCollapsed(true, { notify: true });
}

let railToastTimer = null;
function hideRailToast() {
  window.clearTimeout(railToastTimer);
  elements.railToast.hidden = true;
}
function showRailToast() {
  window.clearTimeout(railToastTimer);
  elements.railToast.hidden = false;
  railToastTimer = window.setTimeout(hideRailToast, 6000);
}

function setSourceRailCollapsed(collapsed, { notify = false } = {}) {
  if (!state.svg) return;
  const wasCollapsed = state.sourceRailCollapsed;
  state.sourceRailCollapsed = collapsed;
  if (notify && collapsed && !wasCollapsed) showRailToast();
  else hideRailToast();
  elements.sourcePreviewStage.closest('.previews').classList.toggle(
    'source-rail-collapsed',
    collapsed
  );
  elements.sourceRailToggle.hidden = collapsed;
  elements.sourceRailHandle.hidden = !collapsed;
  elements.sourceRailToggle.setAttribute('aria-label', collapsed
    ? 'Show original image'
    : 'Collapse original image');
  elements.sourceRailToggle.dataset.tooltip = collapsed
    ? 'Show original image'
    : 'Collapse original image';
  window.setTimeout(resizeVectorStage, 220);
}

function resizeBoundaryCanvas() {
  if (!state.image) return;
  const bounds = elements.sourcePreviewStage.getBoundingClientRect();
  const pixelRatio = window.devicePixelRatio || 1;
  elements.boundaryCanvas.width = Math.max(1, Math.round(bounds.width * pixelRatio));
  elements.boundaryCanvas.height = Math.max(1, Math.round(bounds.height * pixelRatio));
  refreshBoundaryCanvas();
}

function drawRoiRegion(context, geometry, region, color) {
  const x = geometry.offsetX + region.x * geometry.scale;
  const y = geometry.offsetY + region.y * geometry.scale;
  const width = region.width * geometry.scale;
  const height = region.height * geometry.scale;
  context.fillStyle = `${color}22`;
  context.strokeStyle = color;
  context.lineWidth = 2;
  context.fillRect(x, y, width, height);
  context.strokeRect(x, y, width, height);
}

function roiHandlePoints(region) {
  const left = region.x;
  const top = region.y;
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  const centerX = (left + right) / 2;
  const centerY = (top + bottom) / 2;
  return {
    nw: { x: left, y: top },
    n: { x: centerX, y: top },
    ne: { x: right, y: top },
    e: { x: right, y: centerY },
    se: { x: right, y: bottom },
    s: { x: centerX, y: bottom },
    sw: { x: left, y: bottom },
    w: { x: left, y: centerY }
  };
}

function drawRoiHandles(context, geometry, region, active = false) {
  const handleSize = 5;
  context.fillStyle = active ? '#ffffff' : '#c2f36b';
  context.strokeStyle = '#141414';
  context.lineWidth = 1;
  for (const point of Object.values(roiHandlePoints(region))) {
    const x = geometry.offsetX + point.x * geometry.scale;
    const y = geometry.offsetY + point.y * geometry.scale;
    context.fillRect(x - handleSize, y - handleSize, handleSize * 2, handleSize * 2);
    context.strokeRect(x - handleSize, y - handleSize, handleSize * 2, handleSize * 2);
  }
}

function refreshRoiCanvas() {
  if (!state.image) {
    elements.roiCanvas.hidden = true;
    return;
  }

  const manualEnabled = elements.enableRoi.checked;
  const facesEnabled = elements.enhanceFaces.checked;
  const regionsVisible = (manualEnabled && state.manualRegions.length > 0) ||
    (facesEnabled && state.faceRegions.length > 0) ||
    Boolean(state.currentRoi);
  elements.roiCanvas.hidden = !manualEnabled && !regionsVisible;
  elements.sourcePreviewStage.classList.toggle(
    'is-selecting-roi',
    manualEnabled && !state.busy
  );
  updateManualRegionCount();

  if (elements.roiCanvas.hidden) return;
  const bounds = elements.sourcePreviewStage.getBoundingClientRect();
  const pixelRatio = elements.roiCanvas.width / Math.max(bounds.width, 1);
  const context = elements.roiCanvas.getContext('2d');
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, bounds.width, bounds.height);
  const geometry = roiImageGeometry(bounds.width, bounds.height);
  if (!geometry) return;

  if (facesEnabled) {
    for (const region of state.faceRegions) {
      drawRoiRegion(context, geometry, region, '#55d6be');
    }
  }
  if (manualEnabled) {
    state.manualRegions.forEach((region, index) => {
      drawRoiRegion(context, geometry, region, '#c2f36b');
      if (!state.busy) {
        drawRoiHandles(context, geometry, region, state.activeRoiEdit?.index === index);
      }
    });
  }
  if (state.currentRoi) {
    const { start, end } = state.currentRoi;
    drawRoiRegion(context, geometry, {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y)
    }, '#c2f36b');
  }
}

function roiPointFromPointer(event, clampToImage = false) {
  const bounds = elements.roiCanvas.getBoundingClientRect();
  const geometry = roiImageGeometry(bounds.width, bounds.height);
  if (!geometry) return null;
  const displayX = event.clientX - bounds.left - geometry.offsetX;
  const displayY = event.clientY - bounds.top - geometry.offsetY;
  const x = displayX / geometry.scale;
  const y = displayY / geometry.scale;
  const inside = x >= 0 && y >= 0 &&
    x <= state.image.naturalWidth && y <= state.image.naturalHeight;
  if (!inside && !clampToImage) return null;
  return {
    x: Math.max(0, Math.min(state.image.naturalWidth, x)),
    y: Math.max(0, Math.min(state.image.naturalHeight, y))
  };
}

function roiHitDistance() {
  const bounds = elements.roiCanvas.getBoundingClientRect();
  const geometry = roiImageGeometry(bounds.width, bounds.height);
  return 12 / Math.max(geometry?.scale || 1, 0.01);
}

function roiHandleAtPoint(point, region) {
  const hitDistance = roiHitDistance();
  const handles = roiHandlePoints(region);
  let nearest = null;
  let distance = Infinity;
  for (const [handle, handlePoint] of Object.entries(handles)) {
    const candidateDistance = distanceBetween(point, handlePoint);
    if (candidateDistance <= hitDistance && candidateDistance < distance) {
      nearest = handle;
      distance = candidateDistance;
    }
  }
  return nearest;
}

function roiAtPoint(point) {
  const hitDistance = roiHitDistance();
  for (let index = state.manualRegions.length - 1; index >= 0; index--) {
    const region = state.manualRegions[index];
    const handle = roiHandleAtPoint(point, region);
    if (handle) return { index, handle };
    if (
      point.x >= region.x - hitDistance &&
      point.x <= region.x + region.width + hitDistance &&
      point.y >= region.y - hitDistance &&
      point.y <= region.y + region.height + hitDistance
    ) {
      return { index, handle: null };
    }
  }
  return null;
}

function roiCursor(hit) {
  if (!hit) return 'crosshair';
  if (!hit.handle) return 'move';
  if (hit.handle === 'n' || hit.handle === 's') return 'ns-resize';
  if (hit.handle === 'e' || hit.handle === 'w') return 'ew-resize';
  return hit.handle === 'nw' || hit.handle === 'se' ? 'nwse-resize' : 'nesw-resize';
}

function clampRoiValue(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function updateRoiEdit(point) {
  const edit = state.activeRoiEdit;
  if (!edit) return;
  const region = state.manualRegions[edit.index];
  if (!region) return;

  const original = edit.original;
  const minimumSize = 5;
  if (edit.mode === 'move') {
    region.x = clampRoiValue(
      original.x + point.x - edit.start.x,
      0,
      state.image.naturalWidth - original.width
    );
    region.y = clampRoiValue(
      original.y + point.y - edit.start.y,
      0,
      state.image.naturalHeight - original.height
    );
    return;
  }

  let left = original.x;
  let top = original.y;
  let right = original.x + original.width;
  let bottom = original.y + original.height;
  if (edit.handle.includes('w')) left = clampRoiValue(point.x, 0, right - minimumSize);
  if (edit.handle.includes('e')) right = clampRoiValue(point.x, left + minimumSize, state.image.naturalWidth);
  if (edit.handle.includes('n')) top = clampRoiValue(point.y, 0, bottom - minimumSize);
  if (edit.handle.includes('s')) bottom = clampRoiValue(point.y, top + minimumSize, state.image.naturalHeight);
  region.x = left;
  region.y = top;
  region.width = right - left;
  region.height = bottom - top;
}

function boundaryPointFromPointer(event, clampToImage = false) {
  const bounds = elements.boundaryCanvas.getBoundingClientRect();
  const geometry = roiImageGeometry(bounds.width, bounds.height);
  if (!geometry) return null;
  const x = (event.clientX - bounds.left - geometry.offsetX) / geometry.scale;
  const y = (event.clientY - bounds.top - geometry.offsetY) / geometry.scale;
  const inside = x >= 0 && y >= 0 && x <= state.image.naturalWidth && y <= state.image.naturalHeight;
  if (!inside && !clampToImage) return null;
  return {
    x: Math.max(0, Math.min(state.image.naturalWidth, x)),
    y: Math.max(0, Math.min(state.image.naturalHeight, y))
  };
}

function distanceBetween(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function chaikin(points, iterations = 2, closed = true) {
  let result = points.slice();
  for (let iteration = 0; iteration < iterations; iteration++) {
    if (result.length < 3) break;
    // Open strokes keep their exact endpoints so they can be spliced onto a boundary
    const next = closed ? [] : [result[0]];
    const count = closed ? result.length : result.length - 1;
    for (let i = 0; i < count; i++) {
      const current = result[i];
      const following = result[(i + 1) % result.length];
      next.push(
        { x: current.x * 0.75 + following.x * 0.25, y: current.y * 0.75 + following.y * 0.25 },
        { x: current.x * 0.25 + following.x * 0.75, y: current.y * 0.25 + following.y * 0.75 }
      );
    }
    if (!closed) next.push(result[result.length - 1]);
    result = next;
  }
  return result;
}

// Boundary editing tolerances, in screen pixels (converted to image pixels at use)
const BOUNDARY_SAMPLES = 8;
const BOUNDARY_TOLERANCE_PX = 3;
const BOUNDARY_SNAP_PX = 24;

function distanceToSegment(point, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return distanceBetween(point, a);
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

// Ramer–Douglas–Peucker: keep only the points needed to stay within `tolerance`
function simplifyOpen(points, tolerance) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    let maxDistance = 0;
    let index = -1;
    for (let i = first + 1; i < last; i++) {
      const distance = distanceToSegment(points[i], points[first], points[last]);
      if (distance > maxDistance) { maxDistance = distance; index = i; }
    }
    if (index >= 0 && maxDistance > tolerance) {
      keep[index] = 1;
      stack.push([first, index], [index, last]);
    }
  }
  return points.filter((_, index) => keep[index]);
}

function simplifyClosed(points, tolerance) {
  if (points.length < 4) return points.slice();
  // Split the ring at the point farthest from the start, then simplify each half
  let far = 0;
  let farDistance = -1;
  points.forEach((point, index) => {
    const distance = distanceBetween(point, points[0]);
    if (distance > farDistance) { farDistance = distance; far = index; }
  });
  const first = simplifyOpen(points.slice(0, far + 1), tolerance);
  const second = simplifyOpen([...points.slice(far), points[0]], tolerance);
  const result = [...first, ...second.slice(1, -1)];
  return result.length >= 3 ? result : points.slice();
}

function boundaryScreenScale() {
  const bounds = elements.boundaryCanvas.getBoundingClientRect();
  return roiImageGeometry(bounds.width, bounds.height)?.scale || 1;
}

function polylineLength(points) {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += distanceBetween(points[i - 1], points[i]);
  return length;
}

function nearestSample(samples, point) {
  let index = -1;
  let distance = Infinity;
  samples.forEach((sample, sampleIndex) => {
    const candidate = distanceBetween(point, sample);
    if (candidate < distance) { distance = candidate; index = sampleIndex; }
  });
  return { index, distance };
}

// A freehand stroke that starts and ends on the existing boundary replaces the
// shorter stretch of boundary between those two spots. Returns new anchors, or
// null when the stroke should start a fresh boundary instead.
function redrawBoundarySection(stroke, scale) {
  const anchors = state.boundaryPoints;
  const dense = splinePoints(anchors, BOUNDARY_SAMPLES);
  const count = dense.length;
  const snap = BOUNDARY_SNAP_PX / scale;
  const startPoint = stroke[0];
  const endPoint = stroke[stroke.length - 1];
  // Start and end together = a closed lasso loop, i.e. a new selection
  if (distanceBetween(startPoint, endPoint) < snap) return null;
  const start = nearestSample(dense, startPoint);
  const end = nearestSample(dense, endPoint);
  if (start.distance > snap || end.distance > snap || start.index === end.index) return null;

  const forwardLength = (from, to) => {
    let length = 0;
    for (let i = from; i !== to; i = (i + 1) % count) length += distanceBetween(dense[i], dense[(i + 1) % count]);
    return length;
  };
  const forward = forwardLength(start.index, end.index);
  const backward = forwardLength(end.index, start.index);
  const replaceForward = forward <= backward;

  // Keep the anchors on the untouched arc, in boundary order
  const keepFrom = replaceForward ? end.index : start.index;
  const keepTo = replaceForward ? start.index : end.index;
  const span = (keepTo - keepFrom + count) % count;
  const tolerance = BOUNDARY_TOLERANCE_PX / scale;
  const kept = anchors
    .map((point, index) => ({ point, offset: (index * BOUNDARY_SAMPLES - keepFrom + count) % count }))
    .filter(({ point, offset }) => offset > 0 && offset < span
      && distanceBetween(point, dense[keepFrom]) > tolerance * 3
      && distanceBetween(point, dense[keepTo]) > tolerance * 3)
    .sort((a, b) => a.offset - b.offset)
    .map(({ point }) => point);

  const snapped = stroke.slice();
  snapped[0] = dense[start.index];
  snapped[snapped.length - 1] = dense[end.index];
  const section = simplifyOpen(chaikin(snapped, 1, false), tolerance);
  const result = replaceForward ? [...section, ...kept] : [...kept, ...section.reverse()];
  return result.length >= 3 ? result : null;
}

function splinePoints(points, samplesPerSegment = BOUNDARY_SAMPLES) {
  if (points.length < 3) return points.slice();
  const result = [];
  for (let i = 0; i < points.length; i++) {
    const p0 = points[(i - 1 + points.length) % points.length];
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const p3 = points[(i + 2) % points.length];
    for (let step = 0; step < samplesPerSegment; step++) {
      const t = step / samplesPerSegment;
      const t2 = t * t;
      const t3 = t2 * t;
      result.push({
        x: 0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y: 0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3)
      });
    }
  }
  return result;
}

function boundaryPathPoints() {
  // Both modes store sparse anchors and render the same spline through them
  if (state.boundaryPoints.length < 3) return state.boundaryPoints;
  return splinePoints(state.boundaryPoints);
}

function syncBoundaryText() {
  const points = boundaryPathPoints();
  elements.polygon.value = points.length >= 3
    ? points.filter((_, index) => index % Math.max(1, Math.ceil(points.length / 80)) === 0)
      .map((point) => `${Math.round(point.x)},${Math.round(point.y)}`).join(' ')
    : '';
  // A boundary edit changes the traced result: refresh the Lines view if it is showing
  settingsAdjusted({ preview: state.sourceView === 'lines' });
}

function drawBoundaryPath(context, geometry, points, closed = state.boundaryClosed, color = '#c2f36b') {
  if (points.length < 2) return;
  context.beginPath();
  points.forEach((point, index) => {
    const x = geometry.offsetX + point.x * geometry.scale;
    const y = geometry.offsetY + point.y * geometry.scale;
    if (index === 0) context.moveTo(x, y); else context.lineTo(x, y);
  });
  if (points.length >= 3 && closed) context.closePath();
  context.fillStyle = 'rgba(194, 243, 107, 0.16)';
  context.strokeStyle = color;
  context.lineWidth = 2;
  if (closed) context.fill();
  context.stroke();
}

function refreshBoundaryCanvas() {
  if (!state.image) { elements.boundaryCanvas.hidden = true; return; }
  // Keep the transparent canvas mounted while an image is loaded so a new
  // boundary can be started even before the first point exists.
  elements.boundaryCanvas.hidden = false;
  elements.sourcePreviewStage.classList.toggle('is-editing-boundary', !state.busy && Boolean(state.image));
  const bounds = elements.sourcePreviewStage.getBoundingClientRect();
  const ratio = elements.boundaryCanvas.width / Math.max(bounds.width, 1);
  const context = elements.boundaryCanvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, bounds.width, bounds.height);
  const geometry = roiImageGeometry(bounds.width, bounds.height);
  if (!geometry) return;
  const points = boundaryPathPoints();
  drawBoundaryPath(context, geometry, points);
  // Draw the in-progress stroke on top, open, so the existing boundary stays visible for redraws
  if (state.currentBoundaryStroke?.length >= 2) {
    drawBoundaryPath(context, geometry, chaikin(state.currentBoundaryStroke, 1, false), false, '#ffffff');
  }
  if (elements.boundaryMode.value === 'points') {
    state.boundaryPoints.forEach((point, index) => {
      const x = geometry.offsetX + point.x * geometry.scale;
      const y = geometry.offsetY + point.y * geometry.scale;
      context.beginPath();
      context.arc(x, y, index === 0 && state.boundaryPoints.length >= 3 ? 6 : 4, 0, Math.PI * 2);
      context.fillStyle = index === 0 && state.boundaryPoints.length >= 3 ? '#ffffff' : '#c2f36b';
      context.fill();
      context.strokeStyle = '#141414';
      context.lineWidth = 1.5;
      context.stroke();
    });
  }
}

function nearestBoundaryPoint(point) {
  const bounds = elements.boundaryCanvas.getBoundingClientRect();
  const geometry = roiImageGeometry(bounds.width, bounds.height);
  const hitDistance = 16 / Math.max(geometry?.scale || 1, 0.01);
  let nearest = -1;
  let distance = Infinity;
  state.boundaryPoints.forEach((candidate, index) => {
    const candidateDistance = distanceBetween(point, candidate);
    if (candidateDistance < distance && candidateDistance <= hitDistance) { nearest = index; distance = candidateDistance; }
  });
  return nearest;
}

function startBoundaryEdit(event) {
  if (!state.image || state.busy || event.button !== 0) return;
  const point = boundaryPointFromPointer(event);
  if (!point) return;
  event.preventDefault();
  if (elements.boundaryMode.value === 'freehand') {
    state.currentBoundaryStroke = [point];
    elements.boundaryCanvas.setPointerCapture(event.pointerId);
  } else {
    const nearest = nearestBoundaryPoint(point);
    if (nearest >= 0) {
      state.boundaryDragIndex = nearest;
      elements.boundaryCanvas.setPointerCapture(event.pointerId);
    } else if (!state.boundaryClosed) {
      if (state.boundaryPoints.length >= 3 && distanceBetween(point, state.boundaryPoints[0]) < 20 / roiImageGeometry(elements.boundaryCanvas.clientWidth, elements.boundaryCanvas.clientHeight).scale) {
        state.boundaryClosed = true;
      } else {
        state.boundaryPoints.push(point);
      }
    }
    syncBoundaryText();
    refreshBoundaryCanvas();
  }
}

function continueBoundaryEdit(event) {
  if (!state.currentBoundaryStroke && state.boundaryDragIndex < 0) return;
  const point = boundaryPointFromPointer(event, true);
  if (!point) return;
  event.preventDefault();
  if (state.currentBoundaryStroke) {
    // The committed boundary doesn't change until the stroke is lifted
    state.currentBoundaryStroke.push(point);
    refreshBoundaryCanvas();
    return;
  }
  state.boundaryPoints[state.boundaryDragIndex] = point;
  syncBoundaryText();
  refreshBoundaryCanvas();
}

function finishBoundaryEdit(event) {
  if (state.currentBoundaryStroke) {
    if (event && elements.boundaryCanvas.hasPointerCapture(event.pointerId)) elements.boundaryCanvas.releasePointerCapture(event.pointerId);
    const stroke = state.currentBoundaryStroke;
    const scale = boundaryScreenScale();
    const hasBoundary = state.boundaryClosed && state.boundaryPoints.length >= 3;
    // Ignore tiny accidental drags so they can't wipe an existing boundary
    const longEnough = polylineLength(stroke) >= BOUNDARY_SNAP_PX / scale;
    if (stroke.length >= 3 && (longEnough || !hasBoundary)) {
      const redrawn = hasBoundary ? redrawBoundarySection(stroke, scale) : null;
      state.boundaryPoints = redrawn
        || simplifyClosed(chaikin(stroke, 1, false), BOUNDARY_TOLERANCE_PX / scale);
      state.boundaryClosed = true;
    }
    state.currentBoundaryStroke = null;
    syncBoundaryText();
    refreshBoundaryCanvas();
  }
  if (state.boundaryDragIndex >= 0) {
    if (event && elements.boundaryCanvas.hasPointerCapture(event.pointerId)) elements.boundaryCanvas.releasePointerCapture(event.pointerId);
    state.boundaryDragIndex = -1;
    syncBoundaryText();
  }
}

function clearBoundary() {
  state.boundaryPoints = [];
  state.boundaryClosed = false;
  state.currentBoundaryStroke = null;
  state.boundaryDragIndex = -1;
  elements.polygon.value = '';
  refreshBoundaryCanvas();
  updateButtons();
  if (state.sourceView === 'lines') settingsAdjusted();
}

function startRoiSelection(event) {
  if (!elements.enableRoi.checked || state.busy || event.button !== 0) return;
  const point = roiPointFromPointer(event);
  if (!point) return;
  event.preventDefault();
  const hit = roiAtPoint(point);
  if (hit) {
    const region = state.manualRegions[hit.index];
    state.activeRoiEdit = {
      mode: hit.handle ? 'resize' : 'move',
      handle: hit.handle,
      index: hit.index,
      start: point,
      original: { ...region }
    };
    elements.roiCanvas.style.cursor = roiCursor(hit);
    elements.roiCanvas.setPointerCapture(event.pointerId);
    refreshRoiCanvas();
    return;
  }
  state.currentRoi = { start: point, end: point };
  elements.roiCanvas.style.cursor = 'crosshair';
  elements.roiCanvas.setPointerCapture(event.pointerId);
  refreshRoiCanvas();
}

function continueRoiSelection(event) {
  if (state.activeRoiEdit) {
    const point = roiPointFromPointer(event, true);
    if (!point) return;
    event.preventDefault();
    updateRoiEdit(point);
    refreshRoiCanvas();
    return;
  }
  if (!state.currentRoi) return;
  const point = roiPointFromPointer(event, true);
  if (!point) return;
  event.preventDefault();
  state.currentRoi.end = point;
  refreshRoiCanvas();
}

function finishRoiSelection(event) {
  if (state.activeRoiEdit) {
    if (event && elements.roiCanvas.hasPointerCapture(event.pointerId)) {
      elements.roiCanvas.releasePointerCapture(event.pointerId);
    }
    state.activeRoiEdit = null;
    elements.roiStatus.textContent = 'Region updated. Drag inside to move it, or use its handles to resize it.';
    elements.roiCanvas.style.cursor = 'crosshair';
    updateButtons();
    refreshRoiCanvas();
    settingsAdjusted({ preview: state.sourceView === 'lines' });
    return;
  }
  if (!state.currentRoi) return;
  if (event && elements.roiCanvas.hasPointerCapture(event.pointerId)) {
    elements.roiCanvas.releasePointerCapture(event.pointerId);
  }
  const { start, end } = state.currentRoi;
  state.currentRoi = null;
  const region = {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  };
  if (region.width < 5 || region.height < 5) {
    elements.roiStatus.textContent = 'Draw a larger rectangle to select a detail region.';
    refreshRoiCanvas();
    return;
  }
  state.manualRegions.push(region);
  elements.roiStatus.textContent = 'Region added. Drag inside to move it, or use its handles to resize it.';
  updateButtons();
  refreshRoiCanvas();
  settingsAdjusted({ preview: state.sourceView === 'lines' });
}

function clearManualRegions() {
  state.manualRegions = [];
  state.activeRoiEdit = null;
  elements.roiStatus.textContent = 'Custom regions cleared.';
  updateButtons();
  refreshRoiCanvas();
  settingsAdjusted({ preview: state.sourceView === 'lines' });
}

function parsePolygon(value, sourceWidth, sourceHeight, scaledWidth, scaledHeight) {
  const text = value.trim();
  if (!text) return null;

  const tokens = text.split(/\s+/);
  if (tokens.length < 3) {
    throw new Error('A subject boundary needs at least three x,y points.');
  }

  const scaleX = scaledWidth * UPSCALE / sourceWidth;
  const scaleY = scaledHeight * UPSCALE / sourceHeight;
  const coordinates = [];
  for (const token of tokens) {
    const match = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(token);
    if (!match) {
      throw new Error(`Invalid polygon point "${token}". Use points like 120,80 separated by spaces.`);
    }
    const x = Number(match[1]);
    const y = Number(match[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error(`Invalid polygon point "${token}". Coordinates must be finite numbers.`);
    }
    coordinates.push(Math.round(x * scaleX), Math.round(y * scaleY));
  }

  return coordinates;
}

function createMat(cv, ownedMats, ...args) {
  const mat = new cv.Mat(...args);
  ownedMats.push(mat);
  return mat;
}

function loadLocalScript(source) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = source;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load local face detection file: ${source}`));
    document.head.appendChild(script);
  });
}

async function loadFaceDetector() {
  if (state.faceDetector) return state.faceDetector;
  if (!state.faceDetectorPromise) {
    state.faceDetectorPromise = (async () => {
      await loadLocalScript('/node_modules/@mediapipe/face_detection/face_detection.js');
      if (!window.FaceDetection) {
        throw new Error('The local face detector could not be initialized.');
      }
      const detector = new window.FaceDetection({
        locateFile: (file) => `/node_modules/@mediapipe/face_detection/${file}`
      });
      detector.setOptions({ model: 'full', minDetectionConfidence: 0.5 });
      await detector.initialize();
      state.faceDetector = detector;
      return detector;
    })();
  }
  return state.faceDetectorPromise;
}

async function detectFaceRegions(image) {
  const detector = await loadFaceDetector();
  const dimensions = fitDimensions(image.naturalWidth, image.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = dimensions.width;
  canvas.height = dimensions.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Could not prepare the image for local face detection.');
  context.drawImage(image, 0, 0, dimensions.width, dimensions.height);

  let detections;
  detector.onResults((results) => {
    detections = results.detections;
  });
  await detector.send({ image: canvas });
  if (!detections) throw new Error('The local face detector did not return results.');

  const scaleX = image.naturalWidth / dimensions.width;
  const scaleY = image.naturalHeight / dimensions.height;
  return detections.map(({ boundingBox }) => {
    const faceWidth = boundingBox.width * dimensions.width;
    const faceHeight = boundingBox.height * dimensions.height;
    const faceX = (boundingBox.xCenter - boundingBox.width / 2) * dimensions.width;
    const faceY = (boundingBox.yCenter - boundingBox.height / 2) * dimensions.height;
    const left = Math.max(0, faceX - faceWidth * 0.1);
    const top = Math.max(0, faceY - faceHeight * 0.15);
    const right = Math.min(dimensions.width, faceX + faceWidth * 1.1);
    const bottom = Math.min(dimensions.height, faceY + faceHeight * 1.12);
    const x = Math.round(left * scaleX);
    const y = Math.round(top * scaleY);
    return {
      x,
      y,
      width: Math.max(1, Math.round(right * scaleX) - x),
      height: Math.max(1, Math.round(bottom * scaleY) - y)
    };
  });
}

function updateManualRegionCount() {
  elements.roiCount.textContent = `${state.manualRegions.length} custom region${state.manualRegions.length === 1 ? '' : 's'}`;
}

function mergeEnhancementRegions(regions) {
  const merged = [];
  for (const region of regions) {
    let candidate = { ...region };
    if (
      ![candidate.x, candidate.y, candidate.width, candidate.height].every(Number.isFinite) ||
      candidate.width <= 0 ||
      candidate.height <= 0
    ) {
      throw new Error('An enhancement region has invalid image coordinates.');
    }
    let index = 0;
    while (index < merged.length) {
      const existing = merged[index];
      const overlaps = candidate.x <= existing.x + existing.width &&
        candidate.x + candidate.width >= existing.x &&
        candidate.y <= existing.y + existing.height &&
        candidate.y + candidate.height >= existing.y;
      if (!overlaps) {
        index++;
        continue;
      }
      const left = Math.min(candidate.x, existing.x);
      const top = Math.min(candidate.y, existing.y);
      const right = Math.max(candidate.x + candidate.width, existing.x + existing.width);
      const bottom = Math.max(candidate.y + candidate.height, existing.y + existing.height);
      candidate = { x: left, y: top, width: right - left, height: bottom - top };
      merged.splice(index, 1);
      index = 0;
    }
    merged.push(candidate);
  }
  return merged;
}

function applyLocalDetailBoost(cv, gray, equalized, regions, sourceWidth, sourceHeight, ownedMats) {
  if (regions.length === 0) return;
  const localClahe = cv.createCLAHE
    ? cv.createCLAHE(5, new cv.Size(8, 8))
    : new cv.CLAHE(5, new cv.Size(8, 8));
  try {
    const locallyEnhanced = createMat(cv, ownedMats);
    localClahe.apply(gray, locallyEnhanced);
    const width = equalized.cols;
    const height = equalized.rows;
    const output = equalized.data;
    const detail = locallyEnhanced.data;
    for (const region of regions) {
      const left = Math.max(0, Math.floor(region.x / sourceWidth * width));
      const top = Math.max(0, Math.floor(region.y / sourceHeight * height));
      const right = Math.min(
        width,
        Math.ceil((region.x + region.width) / sourceWidth * width)
      );
      const bottom = Math.min(
        height,
        Math.ceil((region.y + region.height) / sourceHeight * height)
      );
      const regionWidth = right - left;
      const regionHeight = bottom - top;
      if (regionWidth <= 0 || regionHeight <= 0) continue;

      const feather = Math.max(1, Math.min(48, Math.round(Math.min(regionWidth, regionHeight) * 0.12)));
      for (let y = top; y < bottom; y++) {
        const edgeY = Math.min(y - top, bottom - 1 - y);
        for (let x = left; x < right; x++) {
          const edge = Math.min(edgeY, x - left, right - 1 - x);
          const weight = 0.72 * Math.min(1, edge / feather);
          if (weight === 0) continue;
          const index = y * width + x;
          const localValue = 255 * Math.pow(detail[index] / 255, 0.9);
          output[index] = Math.round(output[index] * (1 - weight) + localValue * weight);
        }
      }
    }
  } finally {
    localClahe.delete();
  }
}

function createRoiFocusMap(width, height, sourceWidth, sourceHeight, regions) {
  if (regions.length === 0) return null;

  const focus = new Float32Array(width * height);
  for (const region of regions) {
    const left = Math.max(0, Math.floor(region.x / sourceWidth * width));
    const top = Math.max(0, Math.floor(region.y / sourceHeight * height));
    const right = Math.min(width, Math.ceil((region.x + region.width) / sourceWidth * width));
    const bottom = Math.min(height, Math.ceil((region.y + region.height) / sourceHeight * height));
    const regionWidth = right - left;
    const regionHeight = bottom - top;
    if (regionWidth <= 0 || regionHeight <= 0) continue;

    const feather = Math.max(1, Math.min(48, Math.round(Math.min(regionWidth, regionHeight) * 0.12)));
    const startX = Math.max(0, left - feather);
    const endX = Math.min(width, right + feather);
    const startY = Math.max(0, top - feather);
    const endY = Math.min(height, bottom + feather);
    for (let y = startY; y < endY; y++) {
      for (let x = startX; x < endX; x++) {
        const distanceX = x < left ? left - x : x >= right ? x - right + 1 : 0;
        const distanceY = y < top ? top - y : y >= bottom ? y - bottom + 1 : 0;
        const distance = Math.max(distanceX, distanceY);
        const weight = distance === 0 ? 1 : 0.84 * Math.max(0, 1 - distance / feather);
        const index = y * width + x;
        if (weight > focus[index]) focus[index] = weight;
      }
    }
  }
  return focus;
}

function applyRoiEmphasis(equalized, focusMap) {
  if (!focusMap) return;
  const output = equalized.data;
  for (let index = 0; index < output.length; index++) {
    const focus = focusMap[index];
    if (focus === 0) {
      // Flatten the non-priority image so the tracer finds fewer, lighter marks.
      output[index] = Math.round(128 + (output[index] - 128) * 0.58);
      continue;
    }

    // Add a small lift and extra contrast inside the selected regions.
    output[index] = Math.max(
      0,
      Math.min(255, Math.round(128 + (output[index] - 128) * (1 + 0.14 * focus) + 4 * focus))
    );
  }
}

// Expensive intermediate results of renderMask for the current photo (see its stages).
const maskMemo = { image: null, regionKey: '', base: null, blurs: null };

function renderMask(
  cv,
  image,
  sigma,
  epsilon,
  minArea,
  polygonCoordinates,
  enhancementRegions = [],
  emphasizeRegions = false
) {
  const ownedMats = [];
  let clahe = null;
  try {
    const dimensions = fitDimensions(image.naturalWidth, image.naturalHeight);

    // Stage 1 (photo + detail regions): resize, equalize, boost, emphasis map, bilateral denoise.
    // Stage 2 (+ line scale): the two Gaussian blurs. Both are memoized, so threshold and speck
    // changes, the most common adjustments, only redo the cheap steps below.
    const regionKey = JSON.stringify([enhancementRegions, emphasizeRegions]);
    if (maskMemo.image !== image || maskMemo.regionKey !== regionKey) {
      maskMemo.image = image;
      maskMemo.regionKey = regionKey;
      maskMemo.blurs = null;
      maskMemo.base = null;
    }
    if (!maskMemo.base) {
      const sourceCanvas = document.createElement('canvas');
      sourceCanvas.width = dimensions.width;
      sourceCanvas.height = dimensions.height;
      const sourceContext = sourceCanvas.getContext('2d', { willReadFrequently: true });
      sourceContext.drawImage(image, 0, 0, dimensions.width, dimensions.height);

      const source = cv.imread(sourceCanvas);
      ownedMats.push(source);
      const upscaled = createMat(cv, ownedMats);
      cv.resize(
        source,
        upscaled,
        new cv.Size(dimensions.width * UPSCALE, dimensions.height * UPSCALE),
        0,
        0,
        cv.INTER_CUBIC
      );

      const gray = createMat(cv, ownedMats);
      cv.cvtColor(upscaled, gray, cv.COLOR_RGBA2GRAY);
      clahe = cv.createCLAHE
        ? cv.createCLAHE(3, new cv.Size(8, 8))
        : new cv.CLAHE(3, new cv.Size(8, 8));
      const equalized = createMat(cv, ownedMats);
      clahe.apply(gray, equalized);
      applyLocalDetailBoost(
        cv,
        gray,
        equalized,
        enhancementRegions,
        image.naturalWidth,
        image.naturalHeight,
        ownedMats
      );
      const roiFocusMap = emphasizeRegions
        ? createRoiFocusMap(
          equalized.cols,
          equalized.rows,
          image.naturalWidth,
          image.naturalHeight,
          enhancementRegions
        )
        : null;
      applyRoiEmphasis(equalized, roiFocusMap);

      const denoised = createMat(cv, ownedMats);
      cv.bilateralFilter(equalized, denoised, 9, 40, 9, cv.BORDER_DEFAULT);
      const normalized = createMat(cv, ownedMats);
      denoised.convertTo(normalized, cv.CV_32F, 1 / 255);
      maskMemo.base = {
        rows: normalized.rows,
        cols: normalized.cols,
        normalized: Float32Array.from(normalized.data32F),
        roiFocusMap
      };
    }
    const { rows, cols, roiFocusMap } = maskMemo.base;

    if (!maskMemo.blurs || maskMemo.blurs.sigma !== sigma) {
      const normalized = createMat(cv, ownedMats, rows, cols, cv.CV_32F);
      normalized.data32F.set(maskMemo.base.normalized);
      const blurScale = sigma * UPSCALE / 2;
      const firstBlur = createMat(cv, ownedMats);
      const secondBlur = createMat(cv, ownedMats);
      cv.GaussianBlur(
        normalized,
        firstBlur,
        new cv.Size(0, 0),
        blurScale,
        blurScale,
        cv.BORDER_DEFAULT
      );
      cv.GaussianBlur(
        normalized,
        secondBlur,
        new cv.Size(0, 0),
        blurScale * 1.6,
        blurScale * 1.6,
        cv.BORDER_DEFAULT
      );
      maskMemo.blurs = {
        sigma,
        first: Float32Array.from(firstBlur.data32F),
        second: Float32Array.from(secondBlur.data32F)
      };
    }

    const pixelCount = rows * cols;
    const inkData = new Uint8Array(pixelCount);
    const firstData = maskMemo.blurs.first;
    const secondData = maskMemo.blurs.second;
    for (let i = 0; i < pixelCount; i++) {
      const difference = (1 + DEFAULT_P) * firstData[i] - DEFAULT_P * secondData[i];
      const scaled = difference * 100;
      const focus = roiFocusMap ? roiFocusMap[i] : 0;
      // A lower threshold outside the ROIs suppresses weaker edges; a slightly
      // higher threshold inside lets the selected subject keep fine detail.
      const focusedEpsilon = epsilon - (1 - focus) * 4 + focus * 1.5;
      const thresholded = scaled >= focusedEpsilon
        ? 1
        : 1 + Math.tanh(DEFAULT_PHI * (scaled - focusedEpsilon));
      inkData[i] = thresholded < 0.5 ? 255 : 0;
    }

    let ink = createMat(
      cv,
      ownedMats,
      dimensions.height * UPSCALE,
      dimensions.width * UPSCALE,
      cv.CV_8UC1
    );
    ink.data.set(inkData);

    if (polygonCoordinates) {
      const polygon = cv.matFromArray(
        1,
        polygonCoordinates.length / 2,
        cv.CV_32SC2,
        polygonCoordinates
      );
      ownedMats.push(polygon);
      const polygons = new cv.MatVector();
      polygons.push_back(polygon);
      ownedMats.push(polygons);
      const polygonMask = createMat(
        cv,
        ownedMats,
        ink.rows,
        ink.cols,
        cv.CV_8UC1,
        new cv.Scalar(0)
      );
      cv.fillPoly(polygonMask, polygons, new cv.Scalar(255));
      const softenedMask = createMat(cv, ownedMats);
      cv.GaussianBlur(
        polygonMask,
        softenedMask,
        new cv.Size(0, 0),
        5 * UPSCALE,
        5 * UPSCALE,
        cv.BORDER_DEFAULT
      );
      const binaryMask = createMat(cv, ownedMats);
      cv.threshold(softenedMask, binaryMask, 127, 255, cv.THRESH_BINARY);
      const clippedInk = createMat(cv, ownedMats);
      cv.bitwise_and(ink, binaryMask, clippedInk);
      ink = clippedInk;
    }

    const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(2, 2));
    ownedMats.push(kernel);
    const closedInk = createMat(cv, ownedMats);
    cv.morphologyEx(ink, closedInk, cv.MORPH_CLOSE, kernel);

    const labels = createMat(cv, ownedMats);
    const stats = createMat(cv, ownedMats);
    const centroids = createMat(cv, ownedMats);
    cv.connectedComponentsWithStats(
      closedInk,
      labels,
      stats,
      centroids,
      8,
      cv.CV_32S
    );
    const minimumComponentArea = minArea * UPSCALE * UPSCALE / 4;
    // Decide once per component (reading stats per pixel crosses into WASM ~1.7M times)
    const keep = new Uint8Array(stats.rows);
    for (let label = 1; label < stats.rows; label++) {
      keep[label] = stats.intAt(label, cv.CC_STAT_AREA) >= minimumComponentArea ? 255 : 0;
    }
    const labelData = labels.data32S;
    const cleaned = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) cleaned[i] = keep[labelData[i]];

    return {
      data: cleaned,
      width: dimensions.width * UPSCALE,
      height: dimensions.height * UPSCALE,
      sourceWidth: image.naturalWidth,
      sourceHeight: image.naturalHeight
    };
  } finally {
    if (clahe) clahe.delete();
    for (const mat of ownedMats) mat.delete();
  }
}

function maskToRgba(mask) {
  const pixels = new Uint8Array(mask.data.length * 4);
  for (let i = 0, j = 0; i < mask.data.length; i++, j += 4) {
    const channel = mask.data[i] ? 0 : 255;
    pixels[j] = channel;
    pixels[j + 1] = channel;
    pixels[j + 2] = channel;
    pixels[j + 3] = 255;
  }
  return pixels;
}

function fitSvgToSource(svg, width, height, vectorWidth, vectorHeight, includeBackground) {
  const openingTag = /<svg\b[^>]*>/;
  if (!openingTag.test(svg)) {
    throw new Error('VTracer returned invalid SVG markup.');
  }
  const fittedTag = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${vectorWidth} ${vectorHeight}">`;
  let result = svg.replace(openingTag, fittedTag);
  if (includeBackground) {
    result = result.replace(
      fittedTag,
      `${fittedTag}\n<rect width="${vectorWidth}" height="${vectorHeight}" fill="#fff"/>`
    );
  }
  return result;
}

function parseSvg(svg) {
  const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (parsed.querySelector('parsererror') || parsed.documentElement.localName !== 'svg') {
    throw new Error('The generated SVG could not be opened on the drawing canvas.');
  }
  return document.importNode(parsed.documentElement, true);
}

function mountSvg(svgRoot) {
  stopAnimation();
  state.vectorSvg = svgRoot;
  state.vectorSvg.id = 'vector-svg';
  state.vectorSvg.classList.add('vector-art');
  elements.vectorViewport.replaceChildren(
    elements.referenceOverlay,
    state.vectorSvg,
    elements.drawingCanvas
  );
  elements.vectorViewport.hidden = false;
  elements.resultEmpty.hidden = true;
  elements.fullscreenToggle.hidden = false;
  // Undo/redo remount the artwork mid-session; the canvas must stay usable then.
  elements.drawingCanvas.hidden = !state.drawingMode;
  resizeVectorStage();
  refreshReferenceOverlay();
}

function resizeVectorStage() {
  if (!state.vectorSvg || elements.vectorPreview.clientWidth === 0) return;
  const viewBox = state.vectorSvg.viewBox.baseVal;
  if (!viewBox.width || !viewBox.height) return;
  const scale = Math.min(
    elements.vectorPreview.clientWidth / viewBox.width,
    elements.vectorPreview.clientHeight / viewBox.height
  );
  elements.vectorViewport.style.width = `${Math.max(1, viewBox.width * scale)}px`;
  elements.vectorViewport.style.height = `${Math.max(1, viewBox.height * scale)}px`;
  const canvasWidth = Math.ceil(viewBox.width);
  const canvasHeight = Math.ceil(viewBox.height);
  // Resizing a canvas wipes it, so only do it when needed and repaint pending strokes.
  if (elements.drawingCanvas.width !== canvasWidth || elements.drawingCanvas.height !== canvasHeight) {
    elements.drawingCanvas.width = canvasWidth;
    elements.drawingCanvas.height = canvasHeight;
  }
  drawCurrentStroke();
  clampZoomPan();
  applyZoom();
}

function clearResult() {
  stopAnimation();
  state.svg = null;
  state.vectorSvg = null;
  state.mask = null;
  state.baseCenterlines = null;
  state.additions = [];
  state.reveal = null;
  state.currentStroke = null;
  state.pendingStrokes = [];
  state.drawingModeAfterQueue = null;
  state.drawingMode = false;
  state.sourceRailCollapsed = false;
  elements.zoomControls.hidden = true;
  elements.drawToolbar.hidden = true;
  elements.vectorPreview.classList.remove('is-drawing');
  hideBrushCursor();
  resetZoom();
  if (state.webmUrl) {
    URL.revokeObjectURL(state.webmUrl);
    state.webmUrl = null;
  }
  elements.downloadWebM.hidden = true;
  elements.artworkActions.hidden = true;
  setReferenceControlsVisible(false);
  elements.vectorViewport.hidden = true;
  elements.fullscreenToggle.hidden = true;
  if (document.fullscreenElement) void document.exitFullscreen();
  elements.drawingCanvas.hidden = true;
  elements.referenceOverlay.hidden = true;
  elements.sourcePreviewStage.closest('.previews').classList.remove('source-rail-collapsed');
  elements.sourceRailToggle.hidden = true;
  elements.sourceRailHandle.hidden = true;
  elements.vectorViewport.replaceChildren(elements.referenceOverlay, elements.drawingCanvas);
  elements.resultEmpty.hidden = false;
  elements.dimensions.textContent = '';
  updateDrawingButtonLabel();
  history.clear();
  setArtworkMessage('Adjust the controls, then generate a clean, scalable SVG.');
  updateButtons();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function generateSvg() {
  if (!state.image || !state.cv || state.busy) return;

  state.busy = true;
  clearResult();
  updateButtons();
  setGenerating(true);
  setMessage('Processing image…');
  setStageLoading('Processing image…', { blocking: true, progress: null });
  refreshRoiCanvas();
  await nextPaint();
  try {
    const dimensions = fitDimensions(state.image.naturalWidth, state.image.naturalHeight);
    const polygon = parsePolygon(
      elements.polygon.value,
      state.image.naturalWidth,
      state.image.naturalHeight,
      dimensions.width,
      dimensions.height
    );
    // Reuse the detection the Lines preview already ran, so both use the same face regions
    if (previewFaceDetection) await previewFaceDetection;
    if (elements.enhanceFaces.checked && state.faceRegionsFor !== state.image) {
      setMessage('Detecting faces…');
      setStageLoading('Detecting faces… (the first run downloads the model)', {
        blocking: true,
        progress: null
      });
      await nextPaint();
      state.faceRegions = await detectFaceRegions(state.image);
      state.faceRegionsFor = state.image;
    }
    if (elements.enhanceFaces.checked) elements.roiStatus.textContent = faceStatusText();
    refreshRoiCanvas();
    const enhancementRegions = mergeEnhancementRegions([
      ...(elements.enhanceFaces.checked ? state.faceRegions : []),
      ...(elements.enableRoi.checked ? state.manualRegions : [])
    ]);
    const emphasizeRegions = elements.emphasizeRois.checked && enhancementRegions.length > 0;
    setMessage(emphasizeRegions
      ? 'Emphasizing selected regions and tracing…'
      : enhancementRegions.length > 0
        ? 'Enhancing selected details and tracing…'
        : 'Tracing image…');
    setStageLoading(elements.message.textContent, { blocking: true, progress: null });
    await nextPaint();
    const mask = renderMask(
      state.cv,
      state.image,
      Number(elements.sigma.value),
      Number(elements.epsilon.value),
      Number(elements.minArea.value),
      polygon,
      enhancementRegions,
      emphasizeRegions
    );
    const config = {
      ...MASK_TRACE_CONFIG,
      filterSpeckle: Math.floor(Number(elements.minArea.value) * UPSCALE * UPSCALE / 4)
    };
    const tracedSvg = traceBitmap(
      maskToRgba(mask),
      mask.width,
      mask.height,
      config
    );
    state.svg = fitSvgToSource(
      tracedSvg,
      mask.sourceWidth,
      mask.sourceHeight,
      mask.width,
      mask.height,
      false // the working artwork stays transparent; see exportSvgMarkup()
    );
    state.mask = mask;
    state.additions = [];
    state.baseCenterlines = null;
    mountSvg(parseSvg(state.svg));
    elements.artworkActions.hidden = false;
    setReferenceControlsVisible(true);
    elements.dimensions.textContent = `${mask.sourceWidth} × ${mask.sourceHeight}`;
    setMessage('SVG ready. Draw over it or choose an animation style to preview.');
    setArtworkMessage('Drawn strokes are vectorized when you lift the pen.');
    updateButtons();
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error), true);
  } finally {
    state.busy = false;
    setGenerating(false);
    clearStageLoading();
    updateButtons();
  }
}

function loadImage(file) {
  if (!file) return;
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    setMessage('Choose a PNG, JPEG, or WebP image.', true);
    return;
  }

  const imageUrl = URL.createObjectURL(file);
  const image = new Image();
  image.onload = () => {
    if (state.sourceUrl) URL.revokeObjectURL(state.sourceUrl);
    state.sourceUrl = imageUrl;
    state.image = image;
    state.manualRegions = [];
    state.faceRegions = [];
    state.faceRegionsFor = null;
    state.currentRoi = null;
    state.activeRoiEdit = null;
    clearBoundary();
    clearResult();
    elements.sourcePreview.src = imageUrl;
    elements.sourcePreview.hidden = false;
    elements.sourceEmpty.hidden = true;
    elements.uploadLabel.textContent = file.name;
    elements.dimensions.textContent = `${image.naturalWidth} × ${image.naturalHeight}`;
    elements.roiStatus.textContent = 'Draw rectangles on the source image. Move them by dragging inside, or resize them with their handles.';
    resizeRoiCanvas();
    setSourceView('photo');
    setMessage('Image loaded. Adjust the settings and generate your SVG.');
    updateButtons();
  };
  image.onerror = () => {
    URL.revokeObjectURL(imageUrl);
    setMessage('The selected file could not be decoded as an image.', true);
  };
  image.src = imageUrl;
}

function pointFromPointer(event) {
  const bounds = elements.drawingCanvas.getBoundingClientRect();
  const viewBox = state.vectorSvg.viewBox.baseVal;
  return {
    x: (event.clientX - bounds.left) / bounds.width * viewBox.width,
    y: (event.clientY - bounds.top) / bounds.height * viewBox.height,
    pressure: event.pointerType === 'mouse' ? 0.5 : Math.max(0.1, event.pressure)
  };
}

function nibWidth(start, end, width) {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const nib = 0.22 + 0.78 * Math.abs(Math.sin(angle - Math.PI / 4));
  const pressure = Math.max(0.35, ((start.pressure || 0.5) + (end.pressure || 0.5)));
  return width * nib * pressure;
}

function brushSettings(style) {
  const settings = BRUSH_STYLES[style];
  if (!settings) throw new Error(`Unknown brush style: ${style}`);
  return settings;
}

function drawBrushStroke(context, points, width, color, style, offsetX = 0, offsetY = 0) {
  if (points.length === 0) return;
  const settings = brushSettings(style);
  context.save();
  context.strokeStyle = color;
  context.fillStyle = color;
  context.globalAlpha = settings.opacity;
  context.lineCap = settings.cap;
  context.lineJoin = 'round';
  const adjustedPoint = (point, index) => {
    const jitter = settings.roughness * width;
    return {
      x: point.x + Math.sin(index * 12.9898) * jitter + offsetX,
      y: point.y + Math.cos(index * 78.233) * jitter + offsetY
    };
  };

  if (points.length === 1) {
    context.beginPath();
    const point = adjustedPoint(points[0], 0);
    const pointWidth = style === 'calligraphy'
      ? width * Math.max(0.35, points[0].pressure || 0.5)
      : width * settings.widthScale;
    context.arc(point.x, point.y, pointWidth / 2, 0, Math.PI * 2);
    context.fill();
    context.restore();
    return;
  }

  for (let index = 0; index < points.length - 1; index++) {
    const start = points[index];
    const end = points[index + 1];
    const startPoint = adjustedPoint(start, index);
    const endPoint = adjustedPoint(end, index + 1);
    const roughVariation = style === 'pencil'
      ? 0.8 + 0.2 * Math.abs(Math.sin(index * 1.71))
      : 1;
    context.lineWidth = style === 'calligraphy'
      ? nibWidth(start, end, width)
      : width * settings.widthScale * roughVariation;
    context.beginPath();
    context.moveTo(startPoint.x, startPoint.y);
    context.lineTo(endPoint.x, endPoint.y);
    context.stroke();
  }
  context.restore();
}

function smoothPath(points) {
  if (points.length === 0) return '';
  const format = (point) => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  if (points.length === 1) {
    return `M ${format(points[0])} l 0.01 0`;
  }
  if (points.length === 2) {
    return `M ${format(points[0])} L ${format(points[1])}`;
  }

  let path = `M ${format(points[0])}`;
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[index > 0 ? index - 1 : index];
    const p1 = points[index];
    const p2 = points[index + 1];
    const p3 = points[index + 2] || p2;
    path += ` C ${format({
      x: p1.x + (p2.x - p0.x) / 6,
      y: p1.y + (p2.y - p0.y) / 6
    })}, ${format({
      x: p2.x - (p3.x - p1.x) / 6,
      y: p2.y - (p3.y - p1.y) / 6
    })}, ${format(p2)}`;
  }
  return path;
}

/** Repaints the live canvas: strokes still waiting to be vectorized, then the one being drawn. */
function drawCurrentStroke() {
  const context = elements.drawingCanvas.getContext('2d');
  context.clearRect(0, 0, elements.drawingCanvas.width, elements.drawingCanvas.height);
  const strokes = state.pendingStrokes.filter((stroke) => !stroke.cancelled);
  if (state.currentStroke) strokes.push(state.currentStroke);
  for (const stroke of strokes) {
    if (stroke.kind === 'erase') drawEraseTrail(context, stroke);
    else drawBrushStroke(context, stroke.points, stroke.width, stroke.color, stroke.style);
  }
  refreshErasePreview();
}

function maximumBrushWidth(stroke) {
  const settings = brushSettings(stroke.style);
  if (stroke.style !== 'calligraphy') return stroke.width * settings.maxScale;
  if (stroke.points.length === 1) {
    return stroke.width * Math.max(0.35, stroke.points[0].pressure || 0.5);
  }
  let maxWidth = 0;
  for (let index = 0; index < stroke.points.length - 1; index++) {
    maxWidth = Math.max(
      maxWidth,
      nibWidth(stroke.points[index], stroke.points[index + 1], stroke.width)
    );
  }
  return maxWidth;
}

function strokeCrop(stroke, width, height) {
  const pad = Math.ceil(maximumBrushWidth(stroke) + 2);
  const points = stroke.points;
  const minX = Math.max(0, Math.floor(Math.min(...points.map((point) => point.x)) - pad));
  const minY = Math.max(0, Math.floor(Math.min(...points.map((point) => point.y)) - pad));
  const maxX = Math.min(width, Math.ceil(Math.max(...points.map((point) => point.x)) + pad));
  const maxY = Math.min(height, Math.ceil(Math.max(...points.map((point) => point.y)) + pad));
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  };
}

/** Vectorizes finished strokes one at a time, in order, while drawing continues. */
async function processStrokeQueue() {
  if (state.vectorizing) return;
  state.vectorizing = true;
  state.busy = true;
  updateButtons();
  // Most strokes trace in a few milliseconds; only show the chip for slow ones.
  const chipTimer = window.setTimeout(() => {
    setStageLoading(state.pendingStrokes[0]?.kind === 'erase' ? 'Erasing…' : 'Vectorizing stroke…');
  }, 250);
  try {
    while (state.pendingStrokes.length > 0) {
      await nextPaint();
      const stroke = state.pendingStrokes[0];
      const added = stroke.kind === 'erase' ? eraseFromArtwork(stroke) : await vectorizeStroke(stroke);
      state.pendingStrokes.shift();
      // Undone while it was being traced: take it back out (it stays redoable).
      if (added && stroke.cancelled) history.undo();
      drawCurrentStroke();
      updateButtons();
    }
  } finally {
    window.clearTimeout(chipTimer);
    state.vectorizing = false;
    state.busy = false;
    clearStageLoading();
    updateButtons();
  }
  if (state.drawingModeAfterQueue !== null) {
    const enabled = state.drawingModeAfterQueue;
    state.drawingModeAfterQueue = null;
    setDrawingMode(enabled);
  }
  updateButtons();
}

/** Traces one stroke into the artwork. Returns true when it was added (and pushed to history). */
async function vectorizeStroke(stroke) {
  try {
    const viewBox = state.vectorSvg.viewBox.baseVal;
    const crop = strokeCrop(
      stroke,
      Math.ceil(viewBox.width),
      Math.ceil(viewBox.height)
    );
    const canvas = document.createElement('canvas');
    canvas.width = crop.width;
    canvas.height = crop.height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.fillStyle = '#fff';
    context.fillRect(0, 0, crop.width, crop.height);
    drawBrushStroke(
      context,
      stroke.points,
      stroke.width,
      '#000',
      stroke.style,
      -crop.x,
      -crop.y
    );
    const imageData = context.getImageData(0, 0, crop.width, crop.height);
    const pixels = new Uint8Array(
      imageData.data.buffer,
      imageData.data.byteOffset,
      imageData.data.byteLength
    );
    const tracedSvg = traceBitmap(pixels, crop.width, crop.height, {
      binary: true,
      mode: 'spline',
      hierarchical: 'cutout',
      cornerThreshold: 60,
      lengthThreshold: 2,
      maxIterations: 10,
      spliceThreshold: 45,
      filterSpeckle: 1,
      colorPrecision: 6,
      layerDifference: 16,
      pathPrecision: 2
    });
    const parsed = new DOMParser().parseFromString(tracedSvg, 'image/svg+xml');
    if (parsed.querySelector('parsererror')) {
      throw new Error('VTracer returned invalid paths for the pen stroke.');
    }
    const paths = [...parsed.querySelectorAll('path')];
    if (paths.length === 0) {
      showToast('That stroke was too small to vectorize. Try a longer stroke.', true);
      return false;
    }

    state.strokeCounter += 1;
    const additionId = `added-stroke-${state.strokeCounter}`;
    const group = document.createElementNS(SVG_NS, 'g');
    group.id = additionId;
    group.setAttribute('transform', `translate(${crop.x} ${crop.y})`);
    group.setAttribute('fill', stroke.color);
    if (brushSettings(stroke.style).opacity < 1) {
      group.setAttribute('opacity', String(brushSettings(stroke.style).opacity));
    }
    for (const path of paths) {
      const vectorPath = document.importNode(path, true);
      vectorPath.setAttribute('fill', stroke.color);
      group.appendChild(vectorPath);
    }
    state.vectorSvg.appendChild(group);

    const addition = {
      id: additionId,
      markup: new XMLSerializer().serializeToString(group),
      centerline: {
        d: smoothPath(stroke.points),
        width: maximumBrushWidth(stroke) * 1.3
      }
    };
    state.additions.push(addition);
    state.svg = new XMLSerializer().serializeToString(state.vectorSvg);
    history.push({
      description: 'stroke',
      undo: () => removeAddition(addition.id),
      redo: () => restoreAddition(addition)
    });
    return true;
  } catch (error) {
    setArtworkMessage(error instanceof Error ? error.message : String(error), true);
    return false;
  }
}

/** Brush width in artwork (viewBox) units for the current size slider. */
/** ViewBox units per source-image pixel (brush and eraser sizes are in source pixels). */
function viewBoxScale() {
  const viewBox = state.vectorSvg.viewBox.baseVal;
  const sourceWidth = Number(state.vectorSvg.getAttribute('width')) || viewBox.width / UPSCALE;
  return viewBox.width / sourceWidth;
}

function currentBrushWidth() {
  return Number(elements.brushSize.value) * viewBoxScale();
}

function currentEraserRadius() {
  return Number(elements.eraserSize.value) / 2 * viewBoxScale();
}

// ---- Eraser -------------------------------------------------------------------
// Erase gestures go through the same queue as pen strokes, so they apply in the
// order they were made and undo/redo stay linear. Each applied erase stores
// before/after snapshots of the artwork, which makes undo exact.
function traceForEraser(pixels, width, height) {
  return traceBitmap(pixels, width, height, { ...MASK_TRACE_CONFIG, filterSpeckle: 4 });
}

const ERASE_TRAIL = 'rgba(255, 92, 92, 0.38)';

function drawEraseTrail(context, op) {
  context.save();
  context.fillStyle = ERASE_TRAIL;
  context.strokeStyle = ERASE_TRAIL;
  const radius = op.mode === 'whole' ? Math.max(1.5, op.radius * 0.35) : op.radius;
  const { points } = op;
  if (points.length === 1 || op.mode !== 'whole') {
    context.beginPath();
    context.arc(points[0].x, points[0].y, radius, 0, Math.PI * 2);
    context.fill();
  }
  if (points.length > 1) {
    context.lineWidth = radius * 2;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    context.moveTo(points[0].x, points[0].y);
    for (const point of points.slice(1)) context.lineTo(point.x, point.y);
    context.stroke();
  }
  context.restore();
}

/** In Whole mode, lines that will be removed fade out while you drag. */
function refreshErasePreview() {
  if (!state.vectorSvg) return;
  for (const element of state.vectorSvg.querySelectorAll('[data-erase-preview]')) {
    element.removeAttribute('data-erase-preview');
  }
  const ops = state.pendingStrokes.filter((op) => op.kind === 'erase' && !op.cancelled);
  if (state.currentStroke?.kind === 'erase') ops.push(state.currentStroke);
  for (const op of ops) {
    if (op.mode !== 'whole' || !op.previewHits) continue;
    for (const element of op.previewHits) element.setAttribute('data-erase-preview', '');
  }
}

/** Adds the paths touched by the newest part of a Whole-mode gesture to its preview. */
function extendErasePreview(op) {
  if (op.mode !== 'whole' || !state.vectorSvg) return;
  op.previewHits ??= new Set();
  const tail = { ...op, points: op.points.slice(-2) };
  for (const { path } of findTouchedPaths(state.vectorSvg, tail)) {
    op.previewHits.add(path.closest('g[id^="added-stroke"]') || path);
  }
}

function artworkSnapshot() {
  return { svg: state.svg, additions: state.additions.slice() };
}

function restoreArtworkSnapshot(snapshot) {
  state.svg = snapshot.svg;
  state.additions = snapshot.additions.slice();
  remountArtworkForEdit();
  commitArtworkEdit();
}

/** Applies one erase gesture. Returns true when the artwork changed (and history was recorded). */
function eraseFromArtwork(op) {
  if (!state.vectorSvg?.isConnected) return false;
  try {
    const before = artworkSnapshot();
    for (const element of state.vectorSvg.querySelectorAll('[data-erase-preview]')) {
      element.removeAttribute('data-erase-preview');
    }
    const { changed, removedStrokeIds } = applyErase(state.vectorSvg, op, traceForEraser);
    if (!changed) return false;
    if (removedStrokeIds.size > 0) {
      state.additions = state.additions.filter((addition) => !removedStrokeIds.has(addition.id));
    }
    state.svg = new XMLSerializer().serializeToString(state.vectorSvg);
    const after = artworkSnapshot();
    history.push({
      description: 'erase',
      undo: () => restoreArtworkSnapshot(before),
      redo: () => restoreArtworkSnapshot(after)
    });
    scheduleSaveSettings();
    return true;
  } catch (error) {
    setArtworkMessage(error instanceof Error ? error.message : String(error), true);
    return false;
  }
}

function setTool(tool) {
  if (tool !== 'brush' && tool !== 'eraser') return;
  if (state.currentStroke) cancelCurrentStroke();
  state.tool = tool;
  zoom.hand = false;
  refreshPanCursor();
  syncBrushControls();
}

function setEraserMode(mode) {
  if (elements.eraserSize.disabled) return;
  elements.eraserMode.value = mode;
  elements.eraserMode.dispatchEvent(new Event('change', { bubbles: true }));
  setTool('eraser');
}

// ---- Brush cursor ------------------------------------------------------------
// An outline the size of the brush (at the current zoom) follows mouse and pen
// hover, with a centre dot for precision. Touch input has no hover, so it is skipped.

function brushCursorAllowed() {
  return state.drawingMode && !panToolActive() && !zoom.pan && !zoom.pinch;
}

function updateBrushCursor() {
  const cursor = elements.brushCursor;
  if (!brushCursor.visible || !brushCursorAllowed() || !state.vectorSvg) {
    cursor.hidden = true;
    elements.vectorPreview.classList.remove('has-brush-cursor');
    return;
  }
  const viewBox = state.vectorSvg.viewBox.baseVal;
  const canvasBounds = elements.drawingCanvas.getBoundingClientRect();
  const previewBounds = elements.vectorPreview.getBoundingClientRect();
  const erasing = state.tool === 'eraser';
  const style = elements.brushStyle.value;
  const settings = brushSettings(style);
  const width = erasing
    ? currentEraserRadius() * 2
    : currentBrushWidth() * (style === 'calligraphy' ? 1 : settings.widthScale);
  const diameter = Math.max(2, width * canvasBounds.width / viewBox.width);
  cursor.classList.toggle('is-eraser', erasing);
  cursor.classList.toggle('is-whole', erasing && elements.eraserMode.value === 'whole');
  cursor.style.width = `${diameter}px`;
  cursor.style.height = `${diameter}px`;
  cursor.style.transform = `translate(${brushCursor.x - previewBounds.left - diameter / 2}px, ${
    brushCursor.y - previewBounds.top - diameter / 2}px)`;
  cursor.dataset.style = style;
  cursor.classList.toggle('is-small', diameter < 7);
  cursor.hidden = false;
  elements.vectorPreview.classList.add('has-brush-cursor');
}

function trackBrushCursor(event) {
  if (event.pointerType === 'touch') {
    hideBrushCursor();
    return;
  }
  brushCursor.x = event.clientX;
  brushCursor.y = event.clientY;
  brushCursor.visible = true;
  updateBrushCursor();
}

function hideBrushCursor() {
  brushCursor.visible = false;
  elements.brushCursor.hidden = true;
  elements.vectorPreview.classList.remove('has-brush-cursor');
}

function syncBrushControls() {
  const style = elements.brushStyle.value;
  const erasing = state.tool === 'eraser';
  elements.drawToolbar.classList.toggle('is-erasing', erasing);
  elements.eraserTool.classList.toggle('is-active', erasing);
  elements.eraserTool.setAttribute('aria-pressed', String(erasing));
  for (const button of elements.eraserModeButtons) {
    const active = button.dataset.eraserMode === elements.eraserMode.value;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }
  elements.eraserSizeValue.value = `${elements.eraserSize.value} px`;
  const ring = Math.round(4 + (Number(elements.eraserSize.value) - 2) / 78 * 12);
  elements.eraserSizeRing.style.width = `${ring}px`;
  elements.eraserSizeRing.style.height = `${ring}px`;
  for (const button of elements.brushButtons) {
    const active = !erasing && button.dataset.brush === style;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
  }
  elements.brushSizeValue.value = `${elements.brushSize.value} px`;
  const size = Number(elements.brushSize.value);
  const dot = Math.round(3 + (size - 1) / 23 * 11);
  elements.brushSizeDot.style.width = `${dot}px`;
  elements.brushSizeDot.style.height = `${dot}px`;
  elements.brushSizeDot.style.background = elements.brushColor.value;
  updateDrawingButtonIcon();
  updateBrushCursor();
}

function setBrushStyle(style) {
  if (!BRUSH_STYLES[style] || elements.brushStyle.disabled) return;
  elements.brushStyle.value = style;
  elements.brushStyle.dispatchEvent(new Event('change', { bubbles: true }));
  setTool('brush');
}

/** [ and ] resize whichever tool is active. */
function stepBrushSize(direction) {
  const slider = state.tool === 'eraser' ? elements.eraserSize : elements.brushSize;
  if (slider.disabled) return;
  const size = Number(slider.value);
  // Larger sizes step faster so the whole range is a few presses away
  const step = size >= 40 ? 4 : size >= 12 ? 2 : 1;
  const next = Math.min(Number(slider.max), Math.max(Number(slider.min), size + direction * step));
  if (next === size) return;
  slider.value = String(next);
  slider.dispatchEvent(new Event('input', { bubbles: true }));
  slider.dispatchEvent(new Event('change', { bubbles: true }));
}

function startStroke(event) {
  if (!state.drawingMode || (state.busy && !state.vectorizing) || event.button !== 0) return;
  event.preventDefault();
  try {
    elements.drawingCanvas.setPointerCapture(event.pointerId);
  } catch {
    // The pointer already ended; the gesture still works while it stays over the canvas.
  }
  if (state.tool === 'eraser') {
    state.currentStroke = {
      kind: 'erase',
      mode: elements.eraserMode.value === 'whole' ? 'whole' : 'cut',
      radius: currentEraserRadius(),
      points: [pointFromPointer(event)]
    };
    extendErasePreview(state.currentStroke);
    drawCurrentStroke();
    return;
  }
  state.currentStroke = {
    points: [pointFromPointer(event)],
    width: currentBrushWidth(),
    color: elements.brushColor.value,
    style: elements.brushStyle.value
  };
  drawCurrentStroke();
}

function continueStroke(event) {
  if (!state.currentStroke) return;
  event.preventDefault();
  const point = pointFromPointer(event);
  const previous = state.currentStroke.points[state.currentStroke.points.length - 1];
  if (Math.hypot(point.x - previous.x, point.y - previous.y) < 0.7) return;
  state.currentStroke.points.push(point);
  if (state.currentStroke.kind === 'erase') extendErasePreview(state.currentStroke);
  drawCurrentStroke();
}

function finishStroke(event) {
  if (!state.currentStroke) return;
  if (event && elements.drawingCanvas.hasPointerCapture(event.pointerId)) {
    elements.drawingCanvas.releasePointerCapture(event.pointerId);
  }
  const stroke = state.currentStroke;
  state.currentStroke = null;
  state.pendingStrokes.push(stroke);
  drawCurrentStroke();
  updateButtons();
  void processStrokeQueue();
}

function setDrawingMode(enabled) {
  if (!state.svg) return;
  if (state.vectorizing) {
    // Finish tracing the strokes already drawn first, then switch.
    state.drawingModeAfterQueue = enabled;
    return;
  }
  if (state.busy) return;
  stopAnimation();
  state.drawingMode = enabled;
  mountSvg(parseSvg(state.svg));
  applyDrawingUi(enabled);
  if (enabled) {
    // Keep keyboard focus off the toggle button so Space pans instead of
    // re-pressing it, and shortcuts reach the canvas.
    elements.vectorPreview.focus({ preventScroll: true });
  }
}

/** Shows or hides the drawing chrome (canvas, toolbar, zoom) without remounting the artwork. */
function applyDrawingUi(enabled) {
  state.drawingMode = enabled;
  elements.drawingCanvas.hidden = !enabled;
  elements.zoomControls.hidden = !enabled;
  elements.drawToolbar.hidden = !enabled;
  elements.vectorPreview.classList.toggle('is-drawing', enabled);
  if (!enabled) {
    cancelCurrentStroke();
    hideBrushCursor();
    zoom.hand = false;
    setSpaceHeld(false);
    resetZoom();
  }
  // Keep the reference drawer available whenever artwork exists so its
  // opacity/source controls do not appear to disappear between draw sessions.
  setReferenceControlsVisible(Boolean(state.svg));
  elements.sourceRailToggle.hidden = !enabled && !state.sourceRailCollapsed;
  if (enabled) {
    setSourceRailCollapsed(elements.showReference.checked);
  } else if (!elements.showReference.checked) {
    state.sourceRailCollapsed = false;
    elements.sourcePreviewStage.closest('.previews').classList.remove('source-rail-collapsed');
    elements.sourceRailHandle.hidden = true;
  }
  updateDrawingButtonLabel();
  setArtworkMessage(
    enabled
      ? 'Use the pen or mouse on the artwork. Every completed stroke becomes a vector.'
      : 'Drawn strokes are vectorized when you lift the pen.'
  );
}

/** Re-mounts the plain artwork (ending any preview) so stroke groups can be added or removed. */
function remountArtworkForEdit() {
  stopAnimation();
  player.session = null;
  mountSvg(parseSvg(state.svg));
}

function commitArtworkEdit() {
  state.svg = new XMLSerializer().serializeToString(state.vectorSvg);
  updateButtons();
  scheduleSaveSettings();
}

function removeAddition(id) {
  remountArtworkForEdit();
  state.vectorSvg.querySelector(`#${id}`)?.remove();
  state.additions = state.additions.filter((addition) => addition.id !== id);
  commitArtworkEdit();
}

function restoreAddition(addition) {
  remountArtworkForEdit();
  const parsed = new DOMParser().parseFromString(
    `<svg xmlns="${SVG_NS}">${addition.markup}</svg>`,
    'image/svg+xml'
  );
  const group = parsed.documentElement.firstElementChild;
  if (group) state.vectorSvg.appendChild(document.importNode(group, true));
  state.additions.push(addition);
  commitArtworkEdit();
}

function undoLastStroke() {
  if (!state.svg) return;
  if (state.currentStroke) {
    cancelCurrentStroke();
    return;
  }
  if (state.vectorizing) {
    // Queued strokes are simply dropped; the one being traced right now is
    // marked and removed as soon as it lands.
    const index = state.pendingStrokes.findLastIndex((stroke) => !stroke.cancelled);
    if (index > 0) state.pendingStrokes.splice(index, 1);
    else if (index === 0) state.pendingStrokes[0].cancelled = true;
    drawCurrentStroke();
    updateButtons();
    if (index >= 0) return;
  }
  if (state.busy || !history.canUndo()) return;
  const kind = history.peek()?.description;
  history.undo();
  showToast(kind === 'erase' ? 'Erase undone. Redo with Ctrl+Shift+Z.' : 'Stroke removed. Redo with Ctrl+Shift+Z.');
}

function redoLastStroke() {
  if (!state.svg || state.busy || !history.canRedo()) return;
  const kind = history.redoStack[history.redoStack.length - 1]?.description;
  history.redo();
  showToast(kind === 'erase' ? 'Erase redone.' : 'Stroke restored.');
}

function getBaseCenterlines() {
  if (state.baseCenterlines) return state.baseCenterlines;
  if (!state.mask) return [];

  const binaryMap = new Uint8Array(state.mask.data.length);
  for (let i = 0; i < state.mask.data.length; i++) {
    binaryMap[i] = state.mask.data[i] ? 0 : 255;
  }
  const result = Vectorizer.vectorize(
    binaryMap,
    state.mask.width,
    state.mask.height,
    {
      simplification: 2.2,
      minStrokeLength: 16,
      bezierSmoothing: true,
      defaultStrokeWidth: 8
    }
  );
  state.baseCenterlines = result.paths.map((path) => ({
    d: path.d,
    width: Math.max(12, path.strokeWidth * 2)
  }));
  return state.baseCenterlines;
}

function prepareReveal() {
  if (state.drawingMode) applyDrawingUi(false);
  const style = elements.animationStyle.value;
  const centerlines = [];
  if (style === 'pen-sketch' || style === 'sequential') {
    centerlines.push(
      ...getBaseCenterlines(),
      ...state.additions.map((addition) => addition.centerline)
    );
    if (centerlines.length === 0) {
      throw new Error('No pen paths were found to animate in this artwork.');
    }
  }

  const { root, reveal } = createRevealSvg(state.svg, centerlines, style);
  mountSvg(root);
  initializeReveal(reveal);
  state.reveal = reveal;
  return root;
}

/** Canvas-rendered styles (ink reveals, Fourier epicycles, Ninja duel, Earthbender) share one playback and recording path. */
function isCanvasStyle(style) {
  return isInkStyle(style) || isFourierStyle(style) || isNinjaStyle(style) || isEarthStyle(style);
}

async function createCanvasReveal(style) {
  if (isEarthStyle(style)) {
    setStageLoading('Earthbender: preparing…', { progress: 0 });
    await nextPaint();
    return createEarthReveal(state.svg, style, {
      onProgress: (label, fraction) => {
        if (!state.recordAbort) setStageLoading(`Earthbender: ${label}`, { progress: fraction });
      }
    });
  }
  if (isNinjaStyle(style)) {
    setStageLoading('Ninja duel: preparing…', { progress: 0 });
    await nextPaint();
    return createNinjaReveal(state.svg, style, {
      onProgress: (label, fraction) => {
        if (!state.recordAbort) setStageLoading(`Ninja duel: ${label}`, { progress: fraction });
      }
    });
  }
  if (!isFourierStyle(style)) return createInkReveal(state.svg, style);
  setStageLoading('Fourier: preparing…', { progress: 0 });
  await nextPaint();
  return createFourierReveal(state.svg, style, {
    onProgress: (label, fraction) => {
      if (!state.recordAbort) setStageLoading(`Fourier: ${label}`, { progress: fraction });
    }
  });
}

/** Mounts the plain artwork with a canvas on top for a canvas style, sized to the on-screen viewport. */
function prepareInkReveal(reveal) {
  if (state.drawingMode) applyDrawingUi(false);
  mountSvg(parseSvg(state.svg));
  const canvas = document.createElement('canvas');
  canvas.className = 'ink-reveal-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  elements.vectorViewport.appendChild(canvas);
  const rect = elements.vectorViewport.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(2, Math.round((rect.width || reveal.width) * dpr));
  canvas.width = width;
  canvas.height = Math.max(2, Math.round(width * reveal.height / reveal.width));
  state.reveal = null;
  return { reveal, context: canvas.getContext('2d') };
}

// ---- Animation playback ----------------------------------------------------
// One "session" is the prepared reveal for the current artwork + style (an SVG reveal or a canvas
// reveal mounted over the artwork). The timeline is duration + hold; every style can draw any time
// on request, so the scrubber seeks directly. Ink styles with spring physics settle approximately
// when seeking, since their motion is integrated from frame to frame.
const PLAY_ICON = 'M8 5.5a1 1 0 0 1 1.53-.85l9 6.5a1 1 0 0 1 0 1.7l-9 6.5A1 1 0 0 1 8 18.5z';
const PAUSE_ICON = 'M7 5.5h3.5v13H7zM13.5 5.5H17v13h-3.5z';

function animationDuration() {
  return Number(elements.animationDuration.value);
}

function holdDuration() {
  return Number(elements.animationHold.value);
}

function timelineLength() {
  return animationDuration() + holdDuration();
}

function formatClock(seconds) {
  const s = Math.max(0, seconds);
  const minutes = Math.floor(s / 60);
  return `${minutes}:${(s - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

function sessionValid(session = player.session) {
  return Boolean(session && session.svg === state.svg &&
    session.style === elements.animationStyle.value && session.node.isConnected);
}

/** Prepares (or reuses) the reveal for the current artwork and style and mounts it. */
async function ensureSession() {
  if (sessionValid()) return player.session;
  if (player.preparing) return player.preparing;
  const style = elements.animationStyle.value;
  player.preparing = (async () => {
    let session;
    if (isCanvasStyle(style)) {
      const reveal = await createCanvasReveal(style);
      const { context } = prepareInkReveal(reveal);
      session = { kind: 'canvas', style, svg: state.svg, reveal, context, node: context.canvas };
    } else {
      const root = prepareReveal();
      session = { kind: 'svg', style, svg: state.svg, reveal: state.reveal, node: root };
    }
    player.session = session;
    player.time = 0;
    return session;
  })();
  try {
    return await player.preparing;
  } finally {
    player.preparing = null;
  }
}

/** ensureSession() for user actions: blocks other actions and reports errors. Returns success. */
async function prepareSessionInteractive() {
  if (sessionValid()) return true;
  if (state.busy) return false;
  state.busy = true;
  updateButtons();
  setArtworkMessage('Preparing the selected animation…');
  try {
    await nextPaint();
    await ensureSession();
    return true;
  } catch (error) {
    setArtworkMessage(error instanceof Error ? error.message : String(error), true);
    return false;
  } finally {
    state.busy = false;
    clearStageLoading();
    updateButtons();
  }
}

function renderAt(time) {
  const session = player.session;
  if (!sessionValid(session)) return;
  const duration = animationDuration();
  player.time = Math.max(0, Math.min(timelineLength(), time));
  if (session.kind === 'canvas') {
    session.reveal.render(session.context, player.time, duration);
  } else {
    setRevealProgress(session.reveal, Math.min(player.time, duration), duration);
  }
  updatePlaybackUi();
}

function updatePlaybackUi() {
  const total = timelineLength();
  const active = sessionValid();
  const time = active ? Math.min(player.time, total) : 0;
  elements.playbackScrubber.max = String(total);
  elements.playbackScrubber.value = String(time);
  elements.playbackTime.value = `${formatClock(time)} / ${formatClock(total)}`;
  const label = player.playing ? 'Pause animation' : 'Play animation preview';
  elements.playAnimation.setAttribute('aria-label', label);
  elements.playAnimation.dataset.tooltip = player.playing ? 'Pause (Space)' : 'Play animation preview (Space)';
  const path = elements.playAnimation.querySelector('path');
  if (path) path.setAttribute('d', player.playing ? PAUSE_ICON : PLAY_ICON);
  elements.playbackStop.disabled = !active || state.busy;
}

function stopAnimation() {
  if (state.animationFrameId !== null) {
    cancelAnimationFrame(state.animationFrameId);
    state.animationFrameId = null;
  }
  player.playing = false;
  updatePlaybackUi();
}

function playbackTick(now) {
  if (!player.playing) return;
  const total = timelineLength();
  let time = player.startTime + Math.max(0, now - player.startedAt) / 1000;
  if (time >= total) {
    if (elements.playbackLoop.checked && total > 0) {
      time %= total;
      player.startTime = time;
      player.startedAt = now;
    } else {
      player.playing = false;
      state.animationFrameId = null;
      renderAt(total);
      setArtworkMessage(`${animationLabel()} animation complete.`);
      return;
    }
  }
  renderAt(time);
  state.animationFrameId = requestAnimationFrame(playbackTick);
}

function startPlayback() {
  if (player.time >= timelineLength() - 1e-3) player.time = 0;
  player.playing = true;
  player.startTime = player.time;
  player.startedAt = performance.now();
  renderAt(player.time);
  setArtworkMessage(`Playing ${animationLabel().toLowerCase()}…`);
  state.animationFrameId = requestAnimationFrame(playbackTick);
}

function pauseAnimation() {
  if (!player.playing) return;
  stopAnimation();
  setArtworkMessage(`Paused at ${formatClock(player.time)}.`);
}

/** Play/pause toggle (the play button and the Space key). */
async function playReveal() {
  if (!state.svg) return;
  if (player.playing) {
    pauseAnimation();
    return;
  }
  if (state.busy) return;
  if (!(await prepareSessionInteractive())) return;
  startPlayback();
}

/** Stops playback and puts the plain artwork back. */
function stopPlayback() {
  stopAnimation();
  player.session = null;
  player.time = 0;
  if (state.svg && !state.busy) {
    mountSvg(parseSvg(state.svg));
    setArtworkMessage('Showing the artwork.');
  }
  updatePlaybackUi();
}

// ---- Duration controls -----------------------------------------------------
const DURATION_MIN = 2;
const DURATION_MAX = 120;
const SVG_STYLE_DURATIONS = { 'pen-sketch': 8, sequential: 12, printer: 6, diagonal: 4 };

function naturalDuration(style) {
  const seconds = isFourierStyle(style)
    ? FOURIER_NATURAL_DURATION
    : isNinjaStyle(style)
      ? NINJA_NATURAL_DURATION
      : isEarthStyle(style)
        ? EARTH_NATURAL_DURATION
        : inkNaturalDuration(style) ?? SVG_STYLE_DURATIONS[style] ?? 6;
  return Math.round(seconds);
}

function durationAuto() {
  return elements.durationAuto.getAttribute('aria-pressed') === 'true';
}

function setDuration(seconds, { auto = false } = {}) {
  const value = Math.round(Math.min(DURATION_MAX, Math.max(DURATION_MIN, Number(seconds) || DURATION_MIN)));
  elements.animationDuration.value = String(value);
  elements.animationDurationNumber.value = String(value);
  elements.animationDurationValue.value = `${value} s${auto ? ' · auto' : ''}`;
  elements.durationAuto.setAttribute('aria-pressed', String(auto));
  for (const chip of elements.durationPresets) {
    chip.classList.toggle('is-active', !auto && Number(chip.dataset.duration) === value);
  }
  timelineChanged();
  scheduleSaveSettings();
}

/** Keeps a paused preview and the scrubber in step with duration/hold changes. */
function timelineChanged() {
  if (sessionValid() && !player.playing) renderAt(Math.min(player.time, timelineLength()));
  else updatePlaybackUi();
}

// ---- Style picker: family + variant -----------------------------------------
// The hidden #animation-style select (grouped by family) stays the single source of truth.
const lastVariantByFamily = new Map();

function styleGroups() {
  return [...elements.animationStyle.querySelectorAll('optgroup')];
}

function buildStylePicker() {
  elements.animationFamily.replaceChildren(
    ...styleGroups().map((group, index) => new Option(group.label, String(index)))
  );
  syncStylePicker();
}

/** Mirrors the hidden select into the family/variant pickers, the blurb and the style settings. */
function syncStylePicker() {
  const option = elements.animationStyle.options[elements.animationStyle.selectedIndex];
  const group = option.parentElement;
  const options = [...group.querySelectorAll('option')];
  elements.animationFamily.value = String(styleGroups().indexOf(group));
  elements.animationVariant.replaceChildren(...options.map((o) => new Option(o.textContent, o.value)));
  elements.animationVariant.value = option.value;
  elements.animationVariantControl.hidden = options.length < 2;
  elements.animationVariantLabel.textContent = group.dataset.variantLabel || 'Variant';
  elements.styleBlurb.textContent = option.dataset.blurb || '';
  lastVariantByFamily.set(group.label, option.value);
  elements.fourierSettings.hidden = !isFourierStyle(option.value);
  elements.fourierDepthControl.hidden = !option.value.startsWith('fourier-3d');
  elements.ninjaSettings.hidden = !isNinjaStyle(option.value);
  elements.earthSettings.hidden = !isEarthStyle(option.value);
}

function selectStyle(value) {
  if (elements.animationStyle.value === value) return;
  elements.animationStyle.value = value;
  elements.animationStyle.dispatchEvent(new Event('change'));
}

// ---- Fourier settings ----------------------------------------------------------
function readFourierControls() {
  elements.fourierCirclesValue.value = elements.fourierCircles.value;
  elements.fourierDepthValue.value = Number(elements.fourierDepth.value).toFixed(2);
  setFourierOptions({
    numCircles: Number(elements.fourierCircles.value),
    depthSpread: Number(elements.fourierDepth.value),
    followCam: elements.fourierFollow.checked,
    fadeTrail: elements.fourierTrail.checked,
    vignette: elements.fourierVignette.checked
  });
  timelineChanged();
}

function resetFourierControls() {
  elements.fourierCircles.value = String(FOURIER_DEFAULTS.numCircles);
  elements.fourierDepth.value = String(FOURIER_DEFAULTS.depthSpread);
  elements.fourierFollow.checked = FOURIER_DEFAULTS.followCam;
  elements.fourierTrail.checked = FOURIER_DEFAULTS.fadeTrail;
  elements.fourierVignette.checked = FOURIER_DEFAULTS.vignette;
  readFourierControls();
  scheduleSaveSettings();
}

// ---- Ninja duel settings -------------------------------------------------------
function readNinjaControls() {
  elements.ninjaDensityValue.value = `${Number(elements.ninjaDensity.value).toFixed(1)}×`;
  elements.ninjaDramaValue.value = Number(elements.ninjaDrama.value).toFixed(2);
  setNinjaOptions({
    comboDensity: Number(elements.ninjaDensity.value),
    cameraDrama: Number(elements.ninjaDrama.value),
    impactFrames: elements.ninjaImpact.checked,
    smokeCover: elements.ninjaSmoke.checked
  });
  timelineChanged();
}

function resetNinjaControls() {
  elements.ninjaDensity.value = String(NINJA_DEFAULTS.comboDensity);
  elements.ninjaDrama.value = String(NINJA_DEFAULTS.cameraDrama);
  elements.ninjaImpact.checked = NINJA_DEFAULTS.impactFrames;
  elements.ninjaSmoke.checked = NINJA_DEFAULTS.smokeCover;
  readNinjaControls();
  scheduleSaveSettings();
}

// ---- Earthbender settings -------------------------------------------------------
function readEarthControls() {
  elements.earthDensityValue.value = `${Number(elements.earthDensity.value).toFixed(1)}×`;
  elements.earthHeightValue.value = `${Number(elements.earthHeight.value).toFixed(1)}×`;
  elements.earthDramaValue.value = Number(elements.earthDrama.value).toFixed(2);
  setEarthOptions({
    beatDensity: Number(elements.earthDensity.value),
    wallHeight: Number(elements.earthHeight.value),
    cameraDrama: Number(elements.earthDrama.value),
    impactFrames: elements.earthImpact.checked,
    debris: elements.earthDebris.checked
  });
  timelineChanged();
}

function resetEarthControls() {
  elements.earthDensity.value = String(EARTH_DEFAULTS.beatDensity);
  elements.earthHeight.value = String(EARTH_DEFAULTS.wallHeight);
  elements.earthDrama.value = String(EARTH_DEFAULTS.cameraDrama);
  elements.earthImpact.checked = EARTH_DEFAULTS.impactFrames;
  elements.earthDebris.checked = EARTH_DEFAULTS.debris;
  readEarthControls();
  scheduleSaveSettings();
}

// ---- Live line preview & auto-generate ------------------------------------------
// Adjusting a setting renders the line-art mask (no tracing, so it is quick) into the
// Original card's "Lines" view; auto-generate traces a moment after adjusting stops.
let linePreviewTimer = null;
let autoGenerateTimer = null;

function setSourceView(view, { render = true } = {}) {
  state.sourceView = view;
  const lines = view === 'lines';
  elements.viewPhoto.classList.toggle('is-active', !lines);
  elements.viewPhoto.setAttribute('aria-pressed', String(!lines));
  elements.viewLines.classList.toggle('is-active', lines);
  elements.viewLines.setAttribute('aria-pressed', String(lines));
  elements.linePreview.hidden = !lines;
  if (lines && render) renderLinePreview();
}

function renderLinePreview() {
  window.clearTimeout(linePreviewTimer);
  elements.sourcePreviewStage.classList.remove('is-updating');
  if (!state.image || !state.cv) return;
  if (state.busy) {
    linePreviewTimer = window.setTimeout(renderLinePreview, 300);
    return;
  }
  try {
    const dimensions = fitDimensions(state.image.naturalWidth, state.image.naturalHeight);
    let polygon;
    try {
      polygon = parsePolygon(
        elements.polygon.value,
        state.image.naturalWidth,
        state.image.naturalHeight,
        dimensions.width,
        dimensions.height
      );
    } catch (error) {
      // Generate would fail on this boundary, so don't show a preview it can't produce
      setMessage(`${error instanceof Error ? error.message : String(error)} Fix the boundary to update the preview.`, true);
      return;
    }
    // Detect faces for the preview too; it re-renders once detection finishes
    ensurePreviewFaceRegions();
    const regions = mergeEnhancementRegions([
      ...(elements.enhanceFaces.checked ? state.faceRegions : []),
      ...(elements.enableRoi.checked ? state.manualRegions : [])
    ]);
    const mask = renderMask(
      state.cv,
      state.image,
      Number(elements.sigma.value),
      Number(elements.epsilon.value),
      Number(elements.minArea.value),
      polygon,
      regions,
      elements.emphasizeRois.checked && regions.length > 0
    );
    const source = document.createElement('canvas');
    source.width = mask.width;
    source.height = mask.height;
    source.getContext('2d').putImageData(
      new ImageData(new Uint8ClampedArray(maskToRgba(mask).buffer), mask.width, mask.height),
      0,
      0
    );
    linePreviewSource = source;
    paintLinePreview();
  } catch (error) {
    setMessage(error instanceof Error ? error.message : String(error), true);
  }
}

// The mask is 2x the traced size; letting CSS shrink it uses a fast filter that thins
// and greys fine lines. Downsample it once with high-quality smoothing to the on-screen
// pixel size instead, so line weights look like the antialiased SVG.
let linePreviewSource = null;

function paintLinePreview() {
  const source = linePreviewSource;
  if (!source) return;
  const canvas = elements.linePreview;
  const bounds = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const scale = bounds.width > 0 && bounds.height > 0
    ? Math.min(1, Math.min(bounds.width / source.width, bounds.height / source.height) * ratio)
    : 1;
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
}

let previewFaceDetection = null;

function faceStatusText() {
  return state.faceRegions.length > 0
    ? `Detected ${state.faceRegions.length} face region${state.faceRegions.length === 1 ? '' : 's'}.`
    : 'No faces detected; only custom regions will be enhanced.';
}

function ensurePreviewFaceRegions() {
  if (!elements.enhanceFaces.checked || state.faceRegionsFor === state.image || previewFaceDetection) return;
  const image = state.image;
  elements.roiStatus.textContent = 'Detecting faces for the preview…';
  previewFaceDetection = detectFaceRegions(image)
    .then((regions) => {
      if (state.image !== image || !elements.enhanceFaces.checked) return;
      state.faceRegions = regions;
      state.faceRegionsFor = image;
      elements.roiStatus.textContent = faceStatusText();
      refreshRoiCanvas();
      if (state.sourceView === 'lines') renderLinePreview();
    })
    .catch((error) => {
      setMessage(error instanceof Error ? error.message : String(error), true);
    })
    .finally(() => {
      previewFaceDetection = null;
    });
}

/** Called whenever a tracing setting changes. */
function settingsAdjusted({ preview = true } = {}) {
  if (!state.image || !state.cv) return;
  if (preview && elements.livePreview.checked) {
    // The debounced render below draws it; showing the view now just flips the card
    if (state.sourceView !== 'lines') setSourceView('lines', { render: false });
    elements.sourcePreviewStage.classList.add('is-updating');
    window.clearTimeout(linePreviewTimer);
    linePreviewTimer = window.setTimeout(renderLinePreview, 160);
  }
  if (elements.autoGenerate.checked) {
    window.clearTimeout(autoGenerateTimer);
    autoGenerateTimer = window.setTimeout(autoGenerateNow, 900);
  }
}

function autoGenerateNow() {
  if (!elements.autoGenerate.checked || !state.image || !state.cv) return;
  if (state.busy) {
    autoGenerateTimer = window.setTimeout(autoGenerateNow, 600);
    return;
  }
  if (state.additions.length > 0 || history.canUndo()) {
    setMessage('Auto-regenerate is paused because you have edited the artwork. Click Generate SVG to start over.');
    return;
  }
  void generateSvg();
}

// ---- Persisted settings ------------------------------------------------------------
const SETTINGS_KEY = 'lineart-studio:settings:v1';
const PERSISTED_CONTROLS = [
  'sigma', 'epsilon', 'min-area', 'boundary-mode', 'background', 'live-preview', 'auto-generate',
  'enhance-faces', 'emphasize-rois', 'paper-backdrop', 'brush-style', 'brush-size', 'brush-color', 'eraser-size', 'eraser-mode', 'animation-style',
  'animation-duration', 'animation-hold', 'playback-loop', 'fourier-circles', 'fourier-depth',
  'fourier-follow', 'fourier-trail', 'fourier-vignette', 'ninja-density', 'ninja-drama', 'ninja-impact', 'ninja-smoke',
  'earth-density', 'earth-height', 'earth-drama', 'earth-impact', 'earth-debris', 'reference-opacity'
];
let saveSettingsTimer = null;

function scheduleSaveSettings() {
  window.clearTimeout(saveSettingsTimer);
  saveSettingsTimer = window.setTimeout(saveSettings, 300);
}

function saveSettings() {
  window.clearTimeout(saveSettingsTimer);
  saveSettingsTimer = null;
  const values = {};
  for (const id of PERSISTED_CONTROLS) {
    const control = document.getElementById(id);
    if (control) values[id] = control.type === 'checkbox' ? control.checked : control.value;
  }
  values.durationAuto = durationAuto();
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(values));
  } catch {
    // storage unavailable (private mode, blocked): settings just won't persist
  }
}

/** Restores saved control values, firing each control's own handler so outputs stay in sync. */
function loadSettings() {
  let values = null;
  try {
    values = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null');
  } catch {
    values = null;
  }
  if (!values || typeof values !== 'object') return;
  for (const id of PERSISTED_CONTROLS) {
    const control = document.getElementById(id);
    if (!control || !(id in values)) continue;
    if (control.type === 'checkbox') {
      control.checked = Boolean(values[id]);
      control.dispatchEvent(new Event('change'));
    } else {
      const value = String(values[id]);
      if (control.tagName === 'SELECT' && ![...control.options].some((o) => o.value === value)) continue;
      control.value = value;
      control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input'));
    }
  }
  if (values.durationAuto) setDuration(naturalDuration(elements.animationStyle.value), { auto: true });
}

// ---- Recording ---------------------------------------------------------------
function formatRemaining(seconds) {
  if (seconds < 60) return `${Math.max(1, Math.ceil(seconds))} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.round(seconds - minutes * 60)).padStart(2, '0')}`;
}

function reportRecording(label, progress, startedAt) {
  const elapsed = (performance.now() - startedAt) / 1000;
  const eta = progress > 0.02 && elapsed > 1
    ? ` · about ${formatRemaining((elapsed * (1 - progress)) / progress)} left`
    : '';
  const text = `Recording ${label.toLowerCase()}… ${Math.round(progress * 100)}%${eta}`;
  setArtworkMessage(text);
  setStageLoading(text, { progress });
}

function cancelRecording() {
  if (state.recordAbort) {
    state.recordAbort.abort();
    setStageLoading('Cancelling…', { progress: null });
  }
}

async function recordAnimation() {
  if (!state.svg || state.busy) return;
  const label = animationLabel();
  const style = elements.animationStyle.value;
  const duration = animationDuration();
  const hold = holdDuration();
  stopAnimation();
  state.busy = true;
  const controller = new AbortController();
  state.recordAbort = controller;
  updateButtons();
  elements.downloadWebM.hidden = true;
  if (state.webmUrl) {
    URL.revokeObjectURL(state.webmUrl);
    state.webmUrl = null;
  }
  setArtworkMessage(`Preparing the ${label.toLowerCase()} recording…`);
  setStageLoading(`Preparing ${label.toLowerCase()} recording…`, { progress: null });
  elements.stageCancel.hidden = false;
  // let the message paint; the timeout keeps recording from stalling when the tab is hidden (no animation frames run)
  await nextPaint();

  try {
    const session = await ensureSession();
    renderAt(duration);
    const startedAt = performance.now();
    const onProgress = (progress) => reportRecording(label, progress, startedAt);
    let blob;
    if (session.kind === 'canvas') {
      // A fresh reveal, so the stateful ink styles record from a clean start
      const reveal = await createCanvasReveal(style);
      blob = await recordInkWebM(reveal, duration, hold, onProgress, { signal: controller.signal });
    } else {
      blob = await recordWebM(session.node, session.reveal, duration, hold, onProgress, { signal: controller.signal });
    }
    renderAt(timelineLength());
    state.webmUrl = URL.createObjectURL(blob);
    elements.downloadWebM.href = state.webmUrl;
    elements.downloadWebM.download = `lineart-${style}-${duration}s.webm`;
    elements.downloadWebM.hidden = false;
    setArtworkMessage(`WebM ready: ${elements.downloadWebM.download}`);
    showToast('WebM recording is ready to download.');
  } catch (error) {
    if (error?.name === 'AbortError') {
      setArtworkMessage('Recording cancelled.');
      showToast('Recording cancelled.');
    } else {
      setArtworkMessage(error instanceof Error ? error.message : String(error), true);
    }
  } finally {
    state.recordAbort = null;
    state.busy = false;
    elements.stageCancel.hidden = true;
    clearStageLoading();
    updateButtons();
  }
}

elements.imageUpload.addEventListener('change', (event) => {
  loadImage(event.currentTarget.files?.[0]);
});

elements.enhanceFaces.addEventListener('change', () => {
  if (!elements.enhanceFaces.checked) {
    state.faceRegions = [];
    state.faceRegionsFor = null;
    elements.roiStatus.textContent = 'Draw rectangles on the source image. Move them by dragging inside, or resize them with their handles.';
  } else {
    elements.roiStatus.textContent = 'Face detection runs locally when you generate the SVG.';
  }
  refreshRoiCanvas();
});
elements.enableRoi.addEventListener('change', () => {
  state.currentRoi = null;
  state.activeRoiEdit = null;
  elements.roiStatus.textContent = elements.enableRoi.checked
    ? 'Drag on empty image space to add a region. Drag inside to move it, or use its handles to resize it.'
    : state.manualRegions.length > 0
      ? 'Custom regions are saved but will not be enhanced while this is off.'
      : 'Custom regions are off. Enable this option to draw, move, and resize detail regions.';
  refreshRoiCanvas();
});
elements.emphasizeRois.addEventListener('change', () => {
  if (elements.emphasizeRois.checked) {
    elements.roiStatus.textContent = 'Selected regions will receive denser detail while the rest of the image fades back.';
  } else if (elements.enableRoi.checked) {
    elements.roiStatus.textContent = 'Drag on empty image space to add a region. Drag inside to move it, or use its handles to resize it.';
  }
});
elements.clearRois.addEventListener('click', clearManualRegions);
elements.roiCanvas.addEventListener('pointerdown', startRoiSelection);
elements.roiCanvas.addEventListener('pointermove', (event) => {
  if (state.currentRoi || state.activeRoiEdit || !elements.enableRoi.checked || state.busy) return;
  const point = roiPointFromPointer(event);
  elements.roiCanvas.style.cursor = roiCursor(point ? roiAtPoint(point) : null);
});
elements.roiCanvas.addEventListener('pointermove', continueRoiSelection);
elements.roiCanvas.addEventListener('pointerup', finishRoiSelection);
elements.roiCanvas.addEventListener('pointercancel', finishRoiSelection);
elements.clearBoundary.addEventListener('click', clearBoundary);
elements.boundaryMode.addEventListener('change', () => {
  if (state.boundaryPoints.length >= 3) state.boundaryClosed = true;
  elements.boundaryHelp.textContent = elements.boundaryMode.value === 'points'
    ? 'Click to place points, drag handles to refine them, and click the first point to close the spline. Outside is removed.'
    : 'Draw around the subject on the source image; it closes when you lift the pointer. To fix part of the edge, draw a stroke that starts and ends on the boundary and it replaces that section.';
  syncBoundaryText();
  refreshBoundaryCanvas();
});
elements.polygon.addEventListener('input', () => {
  state.boundaryPoints = [];
  state.boundaryClosed = false;
  state.currentBoundaryStroke = null;
  refreshBoundaryCanvas();
  updateButtons();
  settingsAdjusted({ preview: state.sourceView === 'lines' });
});
elements.boundaryCanvas.addEventListener('pointerdown', startBoundaryEdit);
elements.boundaryCanvas.addEventListener('pointermove', continueBoundaryEdit);
elements.boundaryCanvas.addEventListener('pointerup', finishBoundaryEdit);
elements.boundaryCanvas.addEventListener('pointercancel', finishBoundaryEdit);

for (const [input, output, suffix] of [
  [elements.sigma, elements.sigmaValue, ''],
  [elements.epsilon, elements.epsilonValue, ''],
  [elements.minArea, elements.minAreaValue, ' px']
]) {
  input.addEventListener('input', () => {
    output.value = `${input.value}${suffix}`;
    settingsAdjusted();
  });
}
for (const input of [elements.enhanceFaces, elements.enableRoi, elements.emphasizeRois]) {
  input.addEventListener('change', () => {
    updateButtons();
    settingsAdjusted();
  });
}
// Export-only: never regenerates, so drawn strokes are safe.
elements.background.addEventListener('change', () => {
  if (state.svg) {
    showToast(elements.background.checked
      ? 'Downloads will include a white background.'
      : 'Downloads will have a transparent background.');
  }
});
elements.paperBackdrop.addEventListener('change', applyPaperBackdrop);
elements.togglePaper.addEventListener('click', () => setPaperBackdrop(!elements.paperBackdrop.checked));
elements.toggleOverlay.addEventListener('click', () => setOverlayVisible(!elements.showReference.checked));

elements.brushSize.addEventListener('input', syncBrushControls);
elements.brushColor.addEventListener('input', syncBrushControls);
elements.brushStyle.addEventListener('change', syncBrushControls);
for (const button of elements.brushButtons) {
  button.querySelector('path').setAttribute('d', BRUSH_ICON_PATHS[button.dataset.brush]);
  button.addEventListener('click', () => {
    setHandTool(false);
    setBrushStyle(button.dataset.brush);
  });
}
// Toolbar buttons don't keep focus after a mouse click, so Space still pans
// and shortcuts still reach the canvas.
elements.drawToolbar.addEventListener('pointerdown', (event) => {
  if (event.target.closest('button')) event.preventDefault();
});
elements.drawUndo.addEventListener('click', undoLastStroke);
elements.handTool.addEventListener('click', () => setHandTool(!zoom.hand));
elements.eraserTool.addEventListener('click', () => setTool(state.tool === 'eraser' ? 'brush' : 'eraser'));
elements.eraserSize.addEventListener('input', syncBrushControls);
elements.eraserMode.addEventListener('change', syncBrushControls);
for (const button of elements.eraserModeButtons) {
  button.addEventListener('click', () => setEraserMode(button.dataset.eraserMode));
}
elements.drawRedo.addEventListener('click', redoLastStroke);
elements.drawDone.addEventListener('click', () => setDrawingMode(false));
syncBrushControls();
elements.animationDuration.addEventListener('input', () => {
  setDuration(elements.animationDuration.value);
});
// The number box commits on Enter/blur so typing "45" doesn't jump through 4 first
elements.animationDurationNumber.addEventListener('change', () => {
  setDuration(elements.animationDurationNumber.value);
});
elements.animationDurationNumber.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') elements.animationDurationNumber.blur();
});
for (const chip of elements.durationPresets) {
  chip.addEventListener('click', () => setDuration(chip.dataset.duration));
}
elements.durationAuto.addEventListener('click', () => {
  if (durationAuto()) setDuration(animationDuration());
  else setDuration(naturalDuration(elements.animationStyle.value), { auto: true });
});
elements.animationHold.addEventListener('input', () => {
  elements.animationHoldValue.value = `${elements.animationHold.value} s`;
  timelineChanged();
});
elements.animationStyle.addEventListener('change', () => {
  // A different style needs a new reveal: return to the artwork rather than leave a stale frame up
  if (player.session) stopPlayback();
  syncStylePicker();
  if (durationAuto()) setDuration(naturalDuration(elements.animationStyle.value), { auto: true });
});
elements.playbackStop.addEventListener('click', stopPlayback);
elements.playbackScrubber.addEventListener('pointerdown', () => {
  player.resumeAfterScrub = player.playing;
  if (player.playing) stopAnimation();
});
elements.playbackScrubber.addEventListener('input', async () => {
  const time = Number(elements.playbackScrubber.value);
  if (player.playing) stopAnimation();
  if (!sessionValid() && !(await prepareSessionInteractive())) return;
  renderAt(time);
});
elements.playbackScrubber.addEventListener('change', () => {
  if (player.resumeAfterScrub) {
    player.resumeAfterScrub = false;
    startPlayback();
  } else if (sessionValid()) {
    setArtworkMessage(`Paused at ${formatClock(player.time)}.`);
  }
});
elements.stageCancel.addEventListener('click', cancelRecording);
window.addEventListener('keydown', (event) => {
  if (isTypingTarget(event.target)) return;
  // Undo / redo: Ctrl+Z, Ctrl+Shift+Z, Ctrl+Y (Cmd on macOS)
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const key = event.key.toLowerCase();
    if (key === 'z' && !event.shiftKey) {
      event.preventDefault();
      undoLastStroke();
    } else if ((key === 'z' && event.shiftKey) || key === 'y') {
      event.preventDefault();
      redoLastStroke();
    }
    return;
  }
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.toLowerCase() === 'd' && !event.shiftKey && state.svg && !event.repeat) {
    event.preventDefault();
    setDrawingMode(!state.drawingMode);
    return;
  }
  if (event.key.toLowerCase() === 'e' && !state.drawingMode && state.svg && !event.repeat) {
    event.preventDefault();
    // The drawing-mode shortcut handler would see this same E and toggle back
    event.stopImmediatePropagation();
    setDrawingMode(true);
    if (state.drawingMode) setTool('eraser');
    return;
  }
  if (event.key.toLowerCase() === 'b' && !event.shiftKey && state.svg) {
    event.preventDefault();
    setPaperBackdrop(!elements.paperBackdrop.checked);
    return;
  }
  if (event.key.toLowerCase() === 'o' && !event.shiftKey && state.svg) {
    event.preventDefault();
    setOverlayVisible(!elements.showReference.checked);
    return;
  }
  if (event.key.toLowerCase() === 'r' && !event.shiftKey && !state.drawingMode && state.svg && !state.busy) {
    event.preventDefault();
    recordAnimation();
  } else if (event.key === 'Escape' && state.recordAbort) {
    cancelRecording();
  } else if (event.code === 'Space' && !state.drawingMode && state.svg &&
    !event.target.closest?.('button, a, select, input')) {
    event.preventDefault();
    playReveal();
  }
});
elements.traceButton.addEventListener('click', generateSvg);
elements.downloadButton.addEventListener('click', () => {
  if (state.svg) {
    downloadBlob(new Blob([exportSvgMarkup()], { type: 'image/svg+xml' }), 'lineart.svg');
  }
});
elements.toggleDrawing.addEventListener('click', () => {
  setDrawingMode(!state.drawingMode);
});
elements.sourceRailToggle.addEventListener('click', () => {
  setSourceRailCollapsed(!state.sourceRailCollapsed);
});
elements.sourceRailHandle.addEventListener('click', () => {
  setSourceRailCollapsed(false);
});
// Zoom: wheel / trackpad pinch (ctrl+wheel) zoom the canvas only.
// A trackpad two-finger drag arrives as plain wheel events; it pans, the way
// design tools behave. Pinch (ctrl+wheel) and a mouse wheel zoom. Browsers don't
// say which device sent a wheel event, so classify the first event of each
// gesture: mouse notches are large whole steps with no sideways movement.
const wheelGesture = { trackpad: false, until: 0 };
function isTrackpadScroll(event) {
  const now = performance.now();
  if (now > wheelGesture.until) {
    wheelGesture.trackpad = event.deltaMode === 0 && (
      event.deltaX !== 0 || !Number.isInteger(event.deltaY) || Math.abs(event.deltaY) < 40
    );
  }
  wheelGesture.until = now + 150;
  return wheelGesture.trackpad;
}

elements.vectorPreview.addEventListener('wheel', (event) => {
  if (!state.drawingMode) return;
  event.preventDefault();
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
  if (!event.ctrlKey && isTrackpadScroll(event)) {
    zoom.x -= event.deltaX * unit;
    zoom.y -= event.deltaY * unit;
    clampZoomPan();
    applyZoom();
    return;
  }
  const speed = event.ctrlKey ? 0.01 : 0.0018;
  zoomAt(zoom.scale * Math.exp(-event.deltaY * unit * speed), event.clientX, event.clientY);
}, { passive: false });

// Pan: middle mouse, Space + drag, or two fingers. Registered in the capture
// phase so a pan/pinch never starts a pen stroke.
elements.vectorPreview.addEventListener('pointerdown', (event) => {
  if (!state.drawingMode || event.target.closest('button, .zoom-controls, .draw-toolbar')) return;
  zoom.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (event.pointerType === 'touch' && zoom.pointers.size >= 2) {
    event.stopPropagation();
    event.preventDefault();
    cancelCurrentStroke();
    zoom.pan = null;
    const { distance, x, y } = pinchMetrics();
    zoom.pinch = { distance, x, y };
    return;
  }
  if (event.button === 1 || (event.button === 0 && panToolActive())) {
    event.stopPropagation();
    event.preventDefault();
    zoom.pan = { id: event.pointerId, x: event.clientX, y: event.clientY };
    try {
      elements.vectorPreview.setPointerCapture(event.pointerId);
    } catch {
      // The pointer ended before capture; panning still works while it moves over the preview.
    }
    elements.vectorPreview.classList.add('is-panning');
  }
}, true);

elements.vectorPreview.addEventListener('pointermove', (event) => {
  const tracked = zoom.pointers.get(event.pointerId);
  if (tracked) {
    tracked.x = event.clientX;
    tracked.y = event.clientY;
  }
  if (zoom.pinch && zoom.pointers.size >= 2) {
    event.stopPropagation();
    const next = pinchMetrics();
    zoomAt(zoom.scale * next.distance / zoom.pinch.distance, next.x, next.y);
    zoom.x += next.x - zoom.pinch.x;
    zoom.y += next.y - zoom.pinch.y;
    clampZoomPan();
    applyZoom();
    zoom.pinch = next;
  } else if (zoom.pan && zoom.pan.id === event.pointerId) {
    event.stopPropagation();
    zoom.x += event.clientX - zoom.pan.x;
    zoom.y += event.clientY - zoom.pan.y;
    zoom.pan.x = event.clientX;
    zoom.pan.y = event.clientY;
    clampZoomPan();
    applyZoom();
  }
}, true);

function endZoomPointer(event) {
  zoom.pointers.delete(event.pointerId);
  if (zoom.pinch && zoom.pointers.size < 2) zoom.pinch = null;
  if (zoom.pan && zoom.pan.id === event.pointerId) {
    zoom.pan = null;
    elements.vectorPreview.classList.remove('is-panning');
    updateBrushCursor();
  }
}
elements.vectorPreview.addEventListener('pointerup', endZoomPointer, true);
elements.vectorPreview.addEventListener('pointercancel', endZoomPointer, true);

elements.zoomIn.addEventListener('click', () => zoomAtPreviewCenter(1.25));
elements.zoomOut.addEventListener('click', () => zoomAtPreviewCenter(1 / 1.25));
elements.zoomReset.addEventListener('click', resetZoom);

function panToolActive() {
  return zoom.space || zoom.hand;
}

function refreshPanCursor() {
  elements.vectorPreview.classList.toggle('is-space', panToolActive());
  elements.handTool.classList.toggle('is-active', zoom.hand);
  elements.handTool.setAttribute('aria-pressed', String(zoom.hand));
  updateBrushCursor();
}

function setSpaceHeld(held) {
  zoom.space = held;
  refreshPanCursor();
}

function setHandTool(active) {
  zoom.hand = active;
  refreshPanCursor();
}
window.addEventListener('keydown', (event) => {
  if (!state.drawingMode || isTypingTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.code === 'Space' && !event.target.closest?.('button')) {
    event.preventDefault();
    if (!event.repeat) setSpaceHeld(true);
  } else if (event.key === '[') {
    event.preventDefault();
    stepBrushSize(-1);
  } else if (event.key === ']') {
    event.preventDefault();
    stepBrushSize(1);
  } else if (event.key.toLowerCase() === 'e' && !event.repeat) {
    event.preventDefault();
    if (event.shiftKey) setEraserMode(elements.eraserMode.value === 'whole' ? 'cut' : 'whole');
    else setTool(state.tool === 'eraser' ? 'brush' : 'eraser');
  } else if (event.key.toLowerCase() === 'h' && !event.shiftKey && !event.repeat) {
    event.preventDefault();
    setHandTool(!zoom.hand);
  } else if (['1', '2', '3', '4'].includes(event.key) && !event.shiftKey) {
    event.preventDefault();
    setHandTool(false);
    setBrushStyle(elements.brushButtons[Number(event.key) - 1]?.dataset.brush);
  } else if (event.key === 'Escape' && !document.fullscreenElement && !state.recordAbort) {
    event.preventDefault();
    setDrawingMode(false);
  } else if (event.key === '+' || event.key === '=') {
    zoomAtPreviewCenter(1.25);
  } else if (event.key === '-' || event.key === '_') {
    zoomAtPreviewCenter(1 / 1.25);
  } else if (event.key === '0') {
    resetZoom();
  }
});
window.addEventListener('keyup', (event) => {
  if (event.code === 'Space') setSpaceHeld(false);
});
window.addEventListener('blur', () => setSpaceHeld(false));

// Drag & drop an image onto the upload card. Dragging a file anywhere over the
// window highlights the card (and reopens a collapsed controls drawer) so the
// drop target is obvious; dropping elsewhere is ignored instead of making the
// browser navigate away to the image.
function dragHasFiles(event) {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}
let windowDragDepth = 0;
function clearDropHints() {
  windowDragDepth = 0;
  elements.uploadCard.classList.remove('is-drop-ready', 'is-dragover');
}
window.addEventListener('dragenter', (event) => {
  if (!dragHasFiles(event)) return;
  event.preventDefault();
  windowDragDepth += 1;
  elements.uploadCard.classList.add('is-drop-ready');
  if (state.drawerCollapsed) setDrawerCollapsed(false, true);
});
window.addEventListener('dragover', (event) => {
  if (!dragHasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = elements.uploadCard.contains(event.target) ? 'copy' : 'none';
  elements.uploadCard.classList.toggle('is-dragover', elements.uploadCard.contains(event.target));
});
window.addEventListener('dragleave', () => {
  windowDragDepth = Math.max(0, windowDragDepth - 1);
  if (windowDragDepth === 0) clearDropHints();
});
window.addEventListener('drop', (event) => {
  if (!dragHasFiles(event)) return;
  event.preventDefault();
  const onCard = elements.uploadCard.contains(event.target);
  clearDropHints();
  if (!onCard) return;
  const files = Array.from(event.dataTransfer.files);
  const file = files.find((item) => item.type.startsWith('image/')) ?? files[0];
  if (state.busy) {
    setMessage('Wait for the current job to finish before loading another image.', true);
    return;
  }
  loadImage(file);
});
window.addEventListener('dragend', clearDropHints);

let actionsHome = null;
function toggleVectorFullscreen() {
  if (document.fullscreenElement === elements.vectorCard) {
    void document.exitFullscreen();
  } else if (elements.vectorCard.requestFullscreen) {
    void elements.vectorCard.requestFullscreen().catch(() => {});
  }
}
elements.fullscreenToggle.addEventListener('click', toggleVectorFullscreen);
document.addEventListener('fullscreenchange', () => {
  const active = document.fullscreenElement === elements.vectorCard;
  const label = active ? 'Exit full screen' : 'Enter full screen';
  elements.fullscreenToggle.setAttribute('aria-label', label);
  elements.fullscreenToggle.dataset.tooltip = `${active ? 'Exit full screen (Esc)' : 'Full screen (F)'}`;
  document.getElementById('fullscreen-icon-path').setAttribute('d', active
    ? 'M7 5h2v4H5V7h2V5zm8 0h2v2h2v2h-4V5zM5 15h4v4H7v-2H5v-2zm10 0h4v2h-2v2h-2v-4z'
    : 'M5 5h5v2H7v3H5V5zm9 0h5v5h-2V7h-3V5zM5 14h2v3h3v2H5v-5zm12 0h2v5h-5v-2h3v-3z');
  // Carry the drawing/overlay/animation tools into the full-screen view so
  // they stay reachable, then return them to the workspace on exit.
  if (active) {
    actionsHome = document.createComment('artwork-actions');
    elements.artworkActions.before(actionsHome);
    elements.vectorCard.append(elements.artworkActions);
  } else if (actionsHome) {
    actionsHome.replaceWith(elements.artworkActions);
    actionsHome = null;
  }
  resizeVectorStage();
  window.setTimeout(resizeVectorStage, 120);
});
window.addEventListener('keydown', (event) => {
  if (event.key.toLowerCase() !== 'f' || event.ctrlKey || event.metaKey || event.altKey) return;
  if (elements.fullscreenToggle.hidden) return;
  if (event.target.closest?.('input, textarea, select, [contenteditable]')) return;
  toggleVectorFullscreen();
});
elements.closeDrawer.addEventListener('click', () => setDrawerCollapsed(true));
elements.openDrawer.addEventListener('click', () => setDrawerCollapsed(false));
elements.showReference.addEventListener('change', () => {
  refreshReferenceOverlay();
  setSourceRailCollapsed(elements.showReference.checked, { notify: true });
});
elements.railToastUndo.addEventListener('click', () => {
  setSourceRailCollapsed(false);
});
elements.referenceOpacity.addEventListener('input', () => {
  elements.referenceOpacityValue.value = `${elements.referenceOpacity.value}%`;
  refreshReferenceOverlay();
});
elements.referenceUpload.addEventListener('change', (event) => {
  loadReferenceImage(event.currentTarget.files?.[0]);
});
elements.useSourceReference.addEventListener('click', useSourceReference);
elements.controlsDrawer.addEventListener('mouseleave', () => {
  if (state.drawerAutoOpened) setDrawerCollapsed(true);
});
elements.undoDrawing.addEventListener('click', undoLastStroke);
elements.redoDrawing.addEventListener('click', redoLastStroke);
elements.playAnimation.addEventListener('click', playReveal);
elements.recordWebM.addEventListener('click', recordAnimation);
elements.drawingCanvas.addEventListener('pointerdown', startStroke);
elements.drawingCanvas.addEventListener('pointermove', continueStroke);
elements.drawingCanvas.addEventListener('pointerover', trackBrushCursor);
elements.drawingCanvas.addEventListener('pointermove', trackBrushCursor);
elements.drawingCanvas.addEventListener('pointerleave', hideBrushCursor);
elements.drawingCanvas.addEventListener('pointerup', finishStroke);
elements.drawingCanvas.addEventListener('pointercancel', finishStroke);
elements.animationFamily.addEventListener('change', () => {
  const group = styleGroups()[Number(elements.animationFamily.value)];
  if (!group) return;
  selectStyle(lastVariantByFamily.get(group.label) || group.querySelector('option').value);
});
elements.animationVariant.addEventListener('change', () => selectStyle(elements.animationVariant.value));
for (const control of [elements.fourierCircles, elements.fourierDepth]) {
  control.addEventListener('input', readFourierControls);
}
for (const control of [elements.fourierFollow, elements.fourierTrail, elements.fourierVignette]) {
  control.addEventListener('change', readFourierControls);
}
elements.fourierReset.addEventListener('click', resetFourierControls);
for (const control of [elements.ninjaDensity, elements.ninjaDrama]) {
  control.addEventListener('input', readNinjaControls);
}
for (const control of [elements.ninjaImpact, elements.ninjaSmoke]) {
  control.addEventListener('change', readNinjaControls);
}
elements.ninjaReset.addEventListener('click', resetNinjaControls);
for (const control of [elements.earthDensity, elements.earthHeight, elements.earthDrama]) {
  control.addEventListener('input', readEarthControls);
}
for (const control of [elements.earthImpact, elements.earthDebris]) {
  control.addEventListener('change', readEarthControls);
}
elements.earthReset.addEventListener('click', resetEarthControls);
elements.viewPhoto.addEventListener('click', () => setSourceView('photo'));
elements.viewLines.addEventListener('click', () => setSourceView('lines'));
elements.livePreview.addEventListener('change', () => {
  if (!elements.livePreview.checked && state.sourceView === 'lines') setSourceView('photo');
});
elements.autoGenerate.addEventListener('change', () => {
  if (elements.autoGenerate.checked) settingsAdjusted({ preview: false });
});
// Any control change is saved (debounced); file inputs and the boundary text are per-image
document.addEventListener('input', (event) => {
  if (PERSISTED_CONTROLS.includes(event.target.id)) scheduleSaveSettings();
});
document.addEventListener('change', (event) => {
  if (PERSISTED_CONTROLS.includes(event.target.id)) scheduleSaveSettings();
});
// Flush a pending (debounced) save when the page goes away
window.addEventListener('pagehide', () => {
  if (saveSettingsTimer !== null) saveSettings();
});
history.subscribe(() => updateButtons());

updateDrawingButtonIcon();
buildStylePicker();
loadSettings();
syncStylePicker();
readFourierControls();
readNinjaControls();
readEarthControls();
if (!durationAuto()) setDuration(elements.animationDuration.value);
updateButtons();
window.addEventListener('resize', () => {
  if (window.matchMedia('(max-width: 760px)').matches && state.drawerCollapsed) {
    state.drawerCollapsed = false;
    state.drawerAutoOpened = false;
    elements.appLayout.classList.remove('is-drawer-collapsed');
    elements.openDrawer.setAttribute('aria-expanded', 'true');
    elements.openDrawer.hidden = true;
  }
  resizeVectorStage();
  resizeRoiCanvas();
});
function revealDrawerAtEdge(event) {
  if (state.drawerCollapsed && event.clientX <= 20) setDrawerCollapsed(false, true);
}

window.addEventListener('mousemove', revealDrawerAtEdge);
window.addEventListener('pointermove', revealDrawerAtEdge);

Promise.all([
  loadOpenCv(),
  initVTracer({ module_or_path: new URL('../node_modules/vtracer-wasm/vtracer.wasm', import.meta.url) })
]).then(([cv]) => {
  state.cv = cv;
  elements.engineStatus.textContent = 'Ready';
  elements.engineStatus.classList.add('is-ready');
  updateButtons();
}).catch((error) => {
  elements.engineStatus.textContent = 'Image tools unavailable';
  elements.engineStatus.classList.add('is-error');
  setMessage(error instanceof Error ? error.message : String(error), true);
});
