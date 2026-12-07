import {
  evaluateStroke,
  normalizePoints,
  sampleSvgPath,
} from './stroke-engine.js';
import {
  buildQueue,
  getDeckCounts,
  gradeCard,
  loadLocalStats,
  mergeStats,
  saveLocalStats,
  shouldRequeue,
} from './srs.js';
import {
  isSyncConfigured,
  loadSyncConfig,
  saveSyncConfig,
  syncWithGitHub,
} from './github-sync.js';
import { playCharAudio, setAudioCacheVersion, stopAudio } from './audio.js';

const SETTINGS_KEY = 'jp_write_settings_v1';
const APP_VERSION = 'v1.8';
const SVG_NS = 'http://www.w3.org/2000/svg';

const REASON_MESSAGES = {
  direction: 'Інший напрямок риски',
  position: 'Почни з іншої точки',
  length: 'Інша довжина риски',
  shape: 'Інша форма риски',
};

// ==================== State ====================

const appState = {
  deck: null,
  strokes: null,
  stats: null,
  settings: loadSettings(),
  syncBusy: false,

  // Active session
  mode: 'weak_due',
  freePractice: false,
  returnView: 'home',
  libraryTab: 'kanji',
  libraryQuery: '',
  detailItem: null,
  detailAnimCancel: null,
  queue: [],
  queueIndex: 0,
  sessionCompleted: 0,
  sessionStrokesAttempted: 0,
  sessionStrokesAccepted: 0,
  sessionMistakes: 0,
  sessionWeakMap: new Map(), // char -> { item, mistakes }

  // Active card
  cardStep: 'review', // 'intro' | 'trace' | 'recall' | 'review'
  currentStrokeIndex: 0,
  strokeAttempts: 0,
  cardMistakes: 0,
  cardUsedHint: false,
  cardShowedAnswer: false,
  cardReadingRevealed: true,
  cardCompleted: false,

  // Drawing & animation
  isDrawing: false,
  activePointerId: null,
  rawPoints: [],
  fadeAnimFrame: null,
  autoAdvanceTimer: null,
  feedbackTimer: null,
  strokeAnimCancel: null,
};

// ==================== DOM References ====================

const $ = (id) => document.getElementById(id);

const els = {
  viewHome: $('view-home'),
  viewLibrary: $('view-library'),
  viewPractice: $('view-practice'),
  viewSummary: $('view-summary'),

  // Home
  btnOpenLibrary: $('btn-open-library'),
  badgeLibrary: $('badge-library'),
  btnSyncPill: $('btn-sync-pill'),
  syncPillText: $('sync-pill-text'),
  btnSettings: $('btn-settings'),
  statLearned: $('stat-learned'),
  statDue: $('stat-due'),
  statWeak: $('stat-weak'),
  badgeWeakDue: $('badge-weak-due'),
  badgeKanji: $('badge-kanji'),
  badgeHiragana: $('badge-hiragana'),
  badgeKatakana: $('badge-katakana'),
  descKanji: $('desc-kanji'),
  descHiragana: $('desc-hiragana'),
  descKatakana: $('desc-katakana'),
  deckMetaText: $('deck-meta-text'),
  modeGrid: $('mode-grid'),

  // Practice
  btnBack: $('btn-back'),
  stageBadge: $('stage-badge'),
  progressText: $('practice-progress-text'),
  progressFill: $('practice-progress-fill'),
  promptKicker: $('prompt-kicker'),
  promptPrimary: $('prompt-primary'),
  btnToggleReading: $('btn-toggle-reading'),
  promptReading: $('prompt-reading'),
  btnPromptAudio: $('btn-prompt-audio'),
  promptExampleRow: $('prompt-example-row'),
  promptExampleJp: $('prompt-example-jp'),
  promptExampleUa: $('prompt-example-ua'),
  promptMnemonicRow: $('prompt-mnemonic-row'),
  promptMnemonicText: $('prompt-mnemonic-text'),

  drawBox: $('draw-box'),
  svgStencil: $('svg-stencil'),
  svgActiveGuide: $('svg-active-guide'),
  svgCompleted: $('svg-completed'),
  svgAnimation: $('svg-animation'),
  drawCanvas: $('draw-canvas'),
  strokeCounter: $('stroke-counter'),
  strokeFeedback: $('stroke-feedback'),
  completeOverlay: $('complete-overlay'),
  completeBadgeText: $('complete-badge-text'),

  introActions: $('intro-actions'),
  btnReplayIntro: $('btn-replay-intro'),
  btnStartTrace: $('btn-start-trace'),
  nextActions: $('next-actions'),
  btnNextCard: $('btn-next-card'),
  practiceActions: $('practice-actions'),
  btnAudio: $('btn-audio'),
  btnHint: $('btn-hint'),
  btnAnimate: $('btn-animate'),
  btnClear: $('btn-clear'),

  // Summary
  summarySubtitle: $('summary-subtitle'),
  summaryCompleted: $('summary-completed'),
  summaryAccuracy: $('summary-accuracy'),
  summaryMistakes: $('summary-mistakes'),
  summaryWeakSection: $('summary-weak-section'),
  summaryWeakList: $('summary-weak-list'),
  summarySyncStatus: $('summary-sync-status'),
  btnSummaryHome: $('btn-summary-home'),
  btnSummaryAgain: $('btn-summary-again'),

  // Settings Modal
  modalSettings: $('modal-settings'),
  btnCloseSettings: $('btn-close-settings'),
  toggleAutoHint: $('toggle-autohint'),
  toggleKanjiReading: $('toggle-kanji-reading'),
  inputGhRepo: $('input-gh-repo'),
  inputGhBranch: $('input-gh-branch'),
  inputGhToken: $('input-gh-token'),
  btnSaveSync: $('btn-save-sync'),
  settingsSyncStatus: $('settings-sync-status'),
  btnExportStats: $('btn-export-stats'),
  btnImportStats: $('btn-import-stats'),
  inputImportFile: $('input-import-file'),

  // Library & Character Detail
  btnLibraryBack: $('btn-library-back'),
  libraryTabs: $('library-tabs'),
  inputLibrarySearch: $('input-library-search'),
  libraryGrid: $('library-grid'),
  modalCharDetail: $('modal-char-detail'),
  detailCharGlyph: $('detail-char-glyph'),
  detailTitle: $('detail-title'),
  detailSubtitle: $('detail-subtitle'),
  btnDetailAudio: $('btn-detail-audio'),
  btnCloseDetail: $('btn-close-detail'),
  svgDetailStencil: $('svg-detail-stencil'),
  svgDetailAnim: $('svg-detail-anim'),
  detailStrokesCount: $('detail-strokes-count'),
  btnDetailReplay: $('btn-detail-replay'),
  detailExtraInfo: $('detail-extra-info'),
  detailExampleJp: $('detail-example-jp'),
  detailExampleUa: $('detail-example-ua'),
  detailMnemonic: $('detail-mnemonic'),
  detailStatusPill: $('detail-status-pill'),
  detailStatDue: $('detail-stat-due'),
  detailStatInterval: $('detail-stat-interval'),
  detailStatReps: $('detail-stat-reps'),
  detailStatLapses: $('detail-stat-lapses'),
  btnDetailPractice: $('btn-detail-practice'),

  toast: $('toast'),
};

const ctx = els.drawCanvas.getContext('2d');

// ==================== Settings ====================

function loadSettings() {
  const defaults = {
    strictness: 'normal',
    autoHint: true,
    showKanjiReading: true,
  };
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      strictness: ['lenient', 'normal', 'strict'].includes(parsed.strictness)
        ? parsed.strictness
        : defaults.strictness,
      autoHint: typeof parsed.autoHint === 'boolean' ? parsed.autoHint : defaults.autoHint,
      showKanjiReading:
        typeof parsed.showKanjiReading === 'boolean'
          ? parsed.showKanjiReading
          : defaults.showKanjiReading,
    };
  } catch {
    return defaults;
  }
}

function saveSettings() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(appState.settings));
  } catch {
    // Ignore storage quota errors
  }
}

// ==================== Utilities ====================

let toastTimer = null;
function showToast(message, duration = 2600) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function switchView(target) {
  els.viewHome.hidden = target !== 'home';
  els.viewLibrary.hidden = target !== 'library';
  els.viewPractice.hidden = target !== 'practice';
  els.viewSummary.hidden = target !== 'summary';

  els.viewHome.classList.toggle('view--active', target === 'home');
  els.viewLibrary.classList.toggle('view--active', target === 'library');
  els.viewPractice.classList.toggle('view--active', target === 'practice');
  els.viewSummary.classList.toggle('view--active', target === 'summary');

  if (target === 'practice') {
    requestAnimationFrame(() => resizeCanvas());
  }
}

function clearSvgGroup(group) {
  while (group.firstChild) {
    group.removeChild(group.firstChild);
  }
}

function createSvgPath(d, className) {
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  path.setAttribute('class', className);
  return path;
}

function createStartDot(d) {
  const pts = sampleSvgPath(d, 4);
  if (!pts.length) return null;
  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', pts[0].x.toFixed(2));
  circle.setAttribute('cy', pts[0].y.toFixed(2));
  circle.setAttribute('r', '3.2');
  circle.setAttribute('class', 'stroke-start-dot');
  return circle;
}

// ==================== Canvas Setup & Drawing ====================

function resizeCanvas() {
  const rect = els.drawBox.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  els.drawCanvas.width = Math.round(rect.width * dpr);
  els.drawCanvas.height = Math.round(rect.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function clearCanvas() {
  if (appState.fadeAnimFrame) {
    cancelAnimationFrame(appState.fadeAnimFrame);
    appState.fadeAnimFrame = null;
  }
  const rect = els.drawBox.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width || els.drawCanvas.width, rect.height || els.drawCanvas.height);
}

function drawPolyline(points, color, alpha = 1, lineWidth = 10) {
  if (!points.length) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (points.length === 1) {
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
  ctx.restore();
}

function flashRejectedStroke(points) {
  clearCanvas();
  const rect = els.drawBox.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  const strokeWidth = Math.max(7, width * 0.042);
  const start = performance.now();
  const duration = 360;

  els.drawBox.classList.add('draw-box--error');
  setTimeout(() => els.drawBox.classList.remove('draw-box--error'), 320);

  function frame(now) {
    const progress = Math.min(1, (now - start) / duration);
    const alpha = 1 - progress;
    ctx.clearRect(0, 0, width, height);
    if (alpha > 0.02) {
      drawPolyline(points, '#f87171', alpha * 0.9, strokeWidth);
      appState.fadeAnimFrame = requestAnimationFrame(frame);
    } else {
      appState.fadeAnimFrame = null;
    }
  }
  appState.fadeAnimFrame = requestAnimationFrame(frame);
}

function getCanvasPoint(event) {
  const rect = els.drawBox.getBoundingClientRect();
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
}

function handlePointerDown(event) {
  if (appState.cardStep === 'intro' || appState.cardCompleted) return;
  if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;

  cancelStrokeAnimation();
  clearCanvas();

  appState.isDrawing = true;
  appState.activePointerId = event.pointerId;
  els.drawCanvas.setPointerCapture?.(event.pointerId);

  const pt = getCanvasPoint(event);
  appState.rawPoints = [pt];

  const rect = els.drawBox.getBoundingClientRect();
  const strokeWidth = Math.max(7, rect.width * 0.042);
  drawPolyline(appState.rawPoints, '#e2e8f0', 0.95, strokeWidth);
}

function handlePointerMove(event) {
  if (!appState.isDrawing || event.pointerId !== appState.activePointerId) return;
  const pt = getCanvasPoint(event);
  const prev = appState.rawPoints[appState.rawPoints.length - 1];
  if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1.8) return;

  appState.rawPoints.push(pt);

  const rect = els.drawBox.getBoundingClientRect();
  const strokeWidth = Math.max(7, rect.width * 0.042);
  ctx.clearRect(0, 0, rect.width, rect.height);
  drawPolyline(appState.rawPoints, '#e2e8f0', 0.95, strokeWidth);
}

function handlePointerCancel(event) {
  if (!appState.isDrawing || event.pointerId !== appState.activePointerId) return;
  appState.isDrawing = false;
  appState.activePointerId = null;
  appState.rawPoints = [];
  clearCanvas();
}

function handlePointerUp(event) {
  if (!appState.isDrawing || event.pointerId !== appState.activePointerId) return;
  appState.isDrawing = false;
  appState.activePointerId = null;

  const drawn = appState.rawPoints;
  appState.rawPoints = [];

  const rect = els.drawBox.getBoundingClientRect();
  if (drawn.length < 2) {
    clearCanvas();
    return;
  }

  // Ignore accidental tiny taps (< 3px total movement)
  let totalDist = 0;
  for (let i = 1; i < drawn.length; i++) {
    totalDist += Math.hypot(drawn[i].x - drawn[i - 1].x, drawn[i].y - drawn[i - 1].y);
  }
  if (totalDist < 4) {
    clearCanvas();
    return;
  }

  const card = getCurrentCard();
  const refPaths = getCardStrokes(card);
  const refPath = refPaths[appState.currentStrokeIndex];
  if (!refPath) {
    clearCanvas();
    return;
  }

  const normPoints = normalizePoints(drawn, rect.width, rect.height);
  const effectiveStrictness =
    appState.cardStep === 'trace' && appState.settings.strictness === 'strict'
      ? 'normal'
      : appState.settings.strictness;

  const result = evaluateStroke(normPoints, refPath, effectiveStrictness);

  if (appState.cardStep !== 'trace') {
    appState.sessionStrokesAttempted += 1;
  }

  if (result.accepted) {
    clearCanvas();
    hideFeedback();
    if (appState.cardStep !== 'trace') {
      appState.sessionStrokesAccepted += 1;
    }

    // Snap cleanly to calligraphic KanjiVG SVG path
    els.svgCompleted.appendChild(createSvgPath(refPath, 'stroke-completed'));

    appState.currentStrokeIndex += 1;
    appState.strokeAttempts = 0;
    updateStrokeCounter(refPaths.length);

    if (appState.currentStrokeIndex >= refPaths.length) {
      onCharacterComplete();
    } else if (appState.cardStep === 'trace') {
      renderActiveGuide(refPaths[appState.currentStrokeIndex], true);
    } else {
      clearSvgGroup(els.svgActiveGuide);
    }
  } else {
    flashRejectedStroke(drawn);
    appState.strokeAttempts += 1;

    if (appState.cardStep !== 'trace') {
      appState.cardMistakes += 1;
      appState.sessionMistakes += 1;
    }

    const msg = REASON_MESSAGES[result.reason] || 'Спробуй ще раз';
    showFeedback(msg, false);

    // Auto-hint after 2 failed attempts on the same stroke
    if (appState.settings.autoHint && appState.strokeAttempts >= 2) {
      renderActiveGuide(refPath, true);
      showFeedback('Підказка: проведи за підсвіченою рискою', true);
    }
  }
}

// ==================== SVG Guides & Stroke-Order Animation ====================

function renderStencil(paths) {
  clearSvgGroup(els.svgStencil);
  for (const d of paths) {
    els.svgStencil.appendChild(createSvgPath(d, 'stroke-stencil'));
  }
}

function renderActiveGuide(pathD, pulse = true) {
  clearSvgGroup(els.svgActiveGuide);
  if (!pathD) return;

  const guide = createSvgPath(pathD, 'stroke-active-guide');
  els.svgActiveGuide.appendChild(guide);

  if (pulse) {
    const animPath = createSvgPath(pathD, 'stroke-active-pulse');
    els.svgActiveGuide.appendChild(animPath);
    try {
      const len = animPath.getTotalLength();
      animPath.style.setProperty('--path-len', `${len.toFixed(1)}`);
      animPath.style.strokeDasharray = `${len.toFixed(1)}`;
    } catch {
      // Fallback if SVG length unavailable
    }
  }

  const dot = createStartDot(pathD);
  if (dot) els.svgActiveGuide.appendChild(dot);
}

function cancelStrokeAnimation() {
  if (appState.strokeAnimCancel) {
    appState.strokeAnimCancel();
    appState.strokeAnimCancel = null;
  }
  clearSvgGroup(els.svgAnimation);
}

function animateStrokesIntoGroup(group, paths, { autoClearAfter = false } = {}) {
  clearSvgGroup(group);
  if (!paths || !paths.length) return () => {};

  let cancelled = false;
  const timers = [];
  const activeAnims = [];
  const placedLabels = [];

  function pickLabelPosition(pts) {
    const startPt = pts[0];
    const nextPt = pts[Math.min(2, pts.length - 1)] || startPt;
    const dx = nextPt.x - startPt.x;
    const dy = nextPt.y - startPt.y;
    const dLen = Math.hypot(dx, dy) || 1;
    // Unit vector along stroke and perpendicular to stroke
    const ux = dx / dLen;
    const uy = dy / dLen;
    const px = -uy;
    const py = ux;

    // Candidate positions around start point (prefer slightly ahead + perpendicular, then 8 radial fallbacks)
    const r = 7.5;
    const candidates = [
      { x: startPt.x + ux * 4 + px * 6, y: startPt.y + uy * 4 + py * 6 },
      { x: startPt.x + ux * 4 - px * 6, y: startPt.y + uy * 4 - py * 6 },
      { x: startPt.x - ux * 6 + px * 4, y: startPt.y - uy * 6 + py * 4 },
      { x: startPt.x + r, y: startPt.y - r },
      { x: startPt.x - r, y: startPt.y - r },
      { x: startPt.x - r, y: startPt.y + r },
      { x: startPt.x + r, y: startPt.y + r },
      { x: startPt.x, y: startPt.y - 9 },
      { x: startPt.x - 9, y: startPt.y },
      { x: startPt.x + 9, y: startPt.y },
      { x: startPt.x, y: startPt.y + 9 },
    ].map((c) => ({
      x: Math.min(101, Math.max(7, c.x)),
      y: Math.min(103, Math.max(10, c.y)),
    }));

    let best = candidates[0];
    let bestMinDist = -1;
    for (const c of candidates) {
      let minDist = Infinity;
      for (const p of placedLabels) {
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < minDist) minDist = d;
      }
      if (minDist >= 10) {
        best = c;
        break;
      }
      if (minDist > bestMinDist) {
        bestMinDist = minDist;
        best = c;
      }
    }
    placedLabels.push(best);
    return best;
  }

  const cancel = () => {
    cancelled = true;
    timers.forEach((t) => clearTimeout(t));
    activeAnims.forEach((a) => {
      try {
        a.cancel();
      } catch {
        // ignore
      }
    });
    clearSvgGroup(group);
  };

  let delay = 90;
  paths.forEach((d, idx) => {
    // Estimate stroke length ahead of time so each stroke finishes before the next starts
    const pts = sampleSvgPath(d, 12);
    let estLen = 40;
    if (pts.length >= 2) {
      estLen = 0;
      for (let i = 1; i < pts.length; i++) {
        estLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      }
    }
    const duration = Math.max(300, Math.min(680, Math.round(estLen * 7.5)));

    const t = setTimeout(() => {
      if (cancelled) return;

      // Draw animated stroke path from start -> end using Web Animations API (never batched/skipped)
      const p = createSvgPath(d, 'stroke-anim-path');
      group.appendChild(p);

      let len = estLen;
      try {
        len = p.getTotalLength() || estLen;
      } catch {
        len = estLen;
      }

      p.style.strokeDasharray = `${len}`;
      p.style.strokeDashoffset = `${len}`;

      if (typeof p.animate === 'function') {
        const anim = p.animate(
          [{ strokeDashoffset: len }, { strokeDashoffset: 0 }],
          { duration, easing: 'ease-in-out', fill: 'forwards' }
        );
        activeAnims.push(anim);
      } else {
        // Fallback with forced reflow
        p.getBoundingClientRect();
        p.style.transition = `stroke-dashoffset ${duration}ms ease-in-out`;
        p.style.strokeDashoffset = '0';
      }

      // Show starting dot & collision-free stroke order number (1, 2, 3...) at stroke start
      if (pts.length) {
        const startPt = pts[0];
        const dot = document.createElementNS(SVG_NS, 'circle');
        dot.setAttribute('cx', startPt.x.toFixed(2));
        dot.setAttribute('cy', startPt.y.toFixed(2));
        dot.setAttribute('r', '2.2');
        dot.setAttribute('class', 'stroke-start-dot');
        group.appendChild(dot);

        const pos = pickLabelPosition(pts);
        const num = document.createElementNS(SVG_NS, 'text');
        num.setAttribute('x', pos.x.toFixed(1));
        num.setAttribute('y', pos.y.toFixed(1));
        num.setAttribute('text-anchor', 'middle');
        num.setAttribute('dominant-baseline', 'central');
        num.setAttribute('class', 'stroke-order-num');
        num.textContent = String(idx + 1);
        group.appendChild(num);
      }

      if (autoClearAfter && idx === paths.length - 1) {
        const endT = setTimeout(() => {
          if (!cancelled) clearSvgGroup(group);
        }, duration + 900);
        timers.push(endT);
      }
    }, delay);

    timers.push(t);
    delay += duration + 130;
  });

  return cancel;
}

function playStrokeOrderAnimation(paths) {
  cancelStrokeAnimation();
  if (!paths || !paths.length) return;
  appState.strokeAnimCancel = animateStrokesIntoGroup(els.svgAnimation, paths, {
    autoClearAfter: appState.cardStep !== 'intro',
  });
}

function showFeedback(text, isHint = false) {
  els.strokeFeedback.textContent = text;
  els.strokeFeedback.classList.toggle('stroke-feedback--hint', isHint);
  els.strokeFeedback.hidden = false;
  clearTimeout(appState.feedbackTimer);
  appState.feedbackTimer = setTimeout(() => {
    els.strokeFeedback.hidden = true;
  }, 1900);
}

function hideFeedback() {
  clearTimeout(appState.feedbackTimer);
  els.strokeFeedback.hidden = true;
}

function updateStrokeCounter(total) {
  els.strokeCounter.textContent = `${appState.currentStrokeIndex} / ${total}`;
}

// ==================== Practice Session Flow ====================

function getCurrentCard() {
  return appState.queue[appState.queueIndex] || null;
}

function getCardStrokes(card) {
  if (!card || !appState.strokes) return [];
  return appState.strokes[card.char] || [];
}

function startSession(mode) {
  if (!appState.deck || !appState.strokes) {
    showToast('Колода ще завантажується…');
    return;
  }

  let queue = buildQueue(appState.deck, appState.stats, mode, 15);
  // Filter to cards that have stroke data
  queue = queue.filter((item) => Array.isArray(appState.strokes[item.char]) && appState.strokes[item.char].length > 0);

  if (!queue.length) {
    showToast(
      mode === 'weak_due'
        ? 'На сьогодні все повторено! Обери колоду нижче для нових знаків 🎉'
        : 'Немає карток для цього режиму'
    );
    return;
  }

  appState.mode = mode;
  appState.freePractice = false;
  appState.returnView = 'home';
  appState.queue = queue.map((item) => ({ ...item, requeueCount: 0 }));
  appState.queueIndex = 0;
  appState.sessionCompleted = 0;
  appState.sessionStrokesAttempted = 0;
  appState.sessionStrokesAccepted = 0;
  appState.sessionMistakes = 0;
  appState.sessionWeakMap = new Map();

  switchView('practice');
  loadCard(0);
}

function loadCard(index) {
  clearTimeout(appState.autoAdvanceTimer);
  cancelStrokeAnimation();
  clearCanvas();
  hideFeedback();

  appState.queueIndex = index;
  const card = getCurrentCard();
  if (!card) {
    finishSession();
    return;
  }

  appState.currentStrokeIndex = 0;
  appState.strokeAttempts = 0;
  appState.cardMistakes = 0;
  appState.cardUsedHint = false;
  appState.cardShowedAnswer = false;
  appState.cardCompleted = false;
  appState.cardReadingRevealed = appState.settings.showKanjiReading;

  // Determine step: free practice starts straight in recall; new cards start with Learning Intro -> Trace -> Recall
  if (appState.freePractice) {
    appState.cardStep = 'recall';
  } else {
    const stage = card.cardState?.stage || 'new';
    if (stage === 'new') {
      appState.cardStep = 'intro';
    } else if (stage === 'learning') {
      appState.cardStep = 'recall';
    } else {
      appState.cardStep = 'review';
    }
  }

  renderProgress();
  renderPrompt(card);
  enterCardStep(appState.cardStep);
}

function enterCardStep(step) {
  clearTimeout(appState.autoAdvanceTimer);
  cancelStrokeAnimation();
  clearCanvas();
  hideFeedback();

  const card = getCurrentCard();
  const paths = getCardStrokes(card);

  appState.cardStep = step;
  appState.currentStrokeIndex = 0;
  appState.strokeAttempts = 0;
  appState.cardCompleted = false;

  clearSvgGroup(els.svgCompleted);
  clearSvgGroup(els.svgActiveGuide);
  clearSvgGroup(els.svgStencil);

  els.drawBox.classList.remove('draw-box--complete', 'draw-box--error');
  els.completeOverlay.hidden = true;
  els.nextActions.hidden = true;

  updateStrokeCounter(paths.length);

  // Stage badge text
  if (step === 'intro') {
    els.stageBadge.textContent = 'Навчання: Знайомство';
    els.stageBadge.dataset.stage = 'intro';
    els.introActions.hidden = false;
    els.practiceActions.hidden = true;
    renderStencil(paths);
    playStrokeOrderAnimation(paths);
  } else if (step === 'trace') {
    els.stageBadge.textContent = 'Навчання: Обведення';
    els.stageBadge.dataset.stage = 'trace';
    els.introActions.hidden = true;
    els.practiceActions.hidden = false;
    renderStencil(paths);
    renderActiveGuide(paths[0], true);
  } else if (step === 'recall') {
    els.stageBadge.textContent = appState.freePractice
      ? 'Вільна практика (поза SRS)'
      : 'Навчання: По пам\'яті';
    els.stageBadge.dataset.stage = 'recall';
    els.introActions.hidden = true;
    els.practiceActions.hidden = false;
  } else {
    els.stageBadge.textContent = 'Повторення SRS';
    els.stageBadge.dataset.stage = 'review';
    els.introActions.hidden = true;
    els.practiceActions.hidden = false;
  }

  // Show mnemonic during intro/trace or if kanji has one on new cards
  const showMnemonic =
    Boolean(card.mnemonic_ua) && (step === 'intro' || step === 'trace');
  els.promptMnemonicRow.hidden = !showMnemonic;
  if (showMnemonic) {
    els.promptMnemonicText.textContent = card.mnemonic_ua;
  }
}

function renderProgress() {
  if (appState.freePractice) {
    els.progressText.textContent = 'Вільний режим';
    els.progressFill.style.width = '100%';
    return;
  }
  const total = appState.queue.length;
  const current = Math.min(appState.queueIndex + 1, total);
  els.progressText.textContent = `${current} / ${total}`;
  const pct = total ? Math.round((appState.queueIndex / total) * 100) : 0;
  els.progressFill.style.width = `${pct}%`;
}

function renderPrompt(card) {
  if (card.category === 'kanji') {
    els.promptKicker.textContent = 'Канджі';
    els.promptPrimary.textContent = card.meaning_ua || card.char;

    // Toggleable reading pill
    if (card.reading_kana) {
      els.btnToggleReading.hidden = false;
      updateReadingPill(card);
    } else {
      els.btnToggleReading.hidden = true;
    }

    // Example
    if (card.example_jp) {
      els.promptExampleRow.hidden = false;
      els.promptExampleJp.textContent = card.example_jp;
      els.promptExampleUa.textContent = card.example_ua || '';
    } else {
      els.promptExampleRow.hidden = true;
    }
  } else {
    const label = card.category === 'hiragana' ? 'Хірагана' : 'Катакана';
    els.promptKicker.textContent = card.group ? `${label} · ряд ${card.group}` : label;
    els.promptPrimary.textContent = card.reading_ua || card.char;
    els.btnToggleReading.hidden = true;
    els.promptExampleRow.hidden = true;
  }
}

function updateReadingPill(card) {
  if (appState.cardReadingRevealed) {
    els.promptReading.textContent = card.reading_kana;
    els.btnToggleReading.classList.remove('reading-pill--hidden');
  } else {
    els.promptReading.textContent = 'Показати читання';
    els.btnToggleReading.classList.add('reading-pill--hidden');
  }
}

function onCharacterComplete() {
  appState.cardCompleted = true;
  clearSvgGroup(els.svgActiveGuide);
  els.drawBox.classList.add('draw-box--complete');

  // Highlight completed strokes in emerald
  els.svgCompleted.querySelectorAll('path').forEach((p) => {
    p.classList.add('stroke-completed--celebrate');
  });

  // If finishing Learning Step 2 (trace), transition to Step 3 (recall)
  if (appState.cardStep === 'trace') {
    els.completeBadgeText.textContent = 'Чудово! Тепер по пам\'яті';
    els.completeOverlay.hidden = false;
    appState.autoAdvanceTimer = setTimeout(() => {
      enterCardStep('recall');
    }, 950);
    return;
  }

  // Free practice mode: never touch SRS stats, allow unlimited repetition
  if (appState.freePractice) {
    els.completeBadgeText.textContent =
      appState.cardMistakes === 0 ? 'Ідеально! (поза SRS)' : 'Зараховано! (поза SRS)';
    els.btnNextCard.textContent = 'Ще раз ↺';
    els.completeOverlay.hidden = false;
    els.nextActions.hidden = false;
    return;
  }

  // Finishing recall or review -> grade SRS!
  const card = getCurrentCard();
  const result = {
    mistakes: appState.cardMistakes,
    usedHint: appState.cardUsedHint,
    showedAnswer: appState.cardShowedAnswer,
  };

  const updatedCardState = gradeCard(card.cardState, result);
  appState.stats.cards[card.char] = updatedCardState;
  appState.stats.updated_at = updatedCardState.updated_at;
  saveLocalStats(appState.stats);

  appState.sessionCompleted += 1;

  if (appState.cardMistakes > 0 || appState.cardShowedAnswer) {
    const existing = appState.sessionWeakMap.get(card.char);
    appState.sessionWeakMap.set(card.char, {
      item: card,
      mistakes: (existing?.mistakes || 0) + Math.max(1, appState.cardMistakes),
    });
  }

  if (shouldRequeue(result) && (card.requeueCount || 0) < 2) {
    appState.queue.push({
      ...card,
      cardState: updatedCardState,
      requeueCount: (card.requeueCount || 0) + 1,
    });
    els.completeBadgeText.textContent = 'Повторимо ще раз пізніше';
  } else {
    els.completeBadgeText.textContent =
      appState.cardMistakes === 0 ? 'Ідеально!' : 'Зараховано!';
  }

  els.btnNextCard.textContent = 'Далі →';
  els.completeOverlay.hidden = false;
  els.nextActions.hidden = false;

  appState.autoAdvanceTimer = setTimeout(() => {
    advanceToNextCard();
  }, 1200);
}

function advanceToNextCard() {
  clearTimeout(appState.autoAdvanceTimer);
  if (appState.freePractice) {
    loadCard(0);
    return;
  }
  if (appState.queueIndex + 1 >= appState.queue.length) {
    finishSession();
  } else {
    loadCard(appState.queueIndex + 1);
  }
}

async function finishSession() {
  stopAudio();
  cancelStrokeAnimation();
  clearTimeout(appState.autoAdvanceTimer);

  const accuracy =
    appState.sessionStrokesAttempted > 0
      ? Math.round((appState.sessionStrokesAccepted / appState.sessionStrokesAttempted) * 100)
      : 100;

  els.summaryCompleted.textContent = String(appState.sessionCompleted);
  els.summaryAccuracy.textContent = `${accuracy}%`;
  els.summaryMistakes.textContent = String(appState.sessionMistakes);

  if (accuracy >= 90) {
    els.summarySubtitle.textContent = 'Впевнена рука й точний порядок рисок!';
  } else if (accuracy >= 70) {
    els.summarySubtitle.textContent = 'Гарний прогрес — продовжуй у тому ж темпі!';
  } else {
    els.summarySubtitle.textContent = 'Помилки допомагають краще запам\'ятати знаки.';
  }

  // Weak characters list
  const weakItems = Array.from(appState.sessionWeakMap.values());
  if (weakItems.length > 0) {
    els.summaryWeakSection.hidden = false;
    els.summaryWeakList.innerHTML = '';
    for (const { item } of weakItems) {
      const chip = document.createElement('div');
      chip.className = 'weak-chip';

      const charSpan = document.createElement('span');
      charSpan.className = 'weak-chip__char';
      charSpan.lang = 'ja';
      charSpan.textContent = item.char;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'weak-chip__meta';
      metaSpan.textContent = item.meaning_ua || item.reading_ua || '';

      chip.appendChild(charSpan);
      chip.appendChild(metaSpan);
      els.summaryWeakList.appendChild(chip);
    }
  } else {
    els.summaryWeakSection.hidden = true;
  }

  switchView('summary');
  refreshHomeStats();

  // Auto-sync to GitHub if configured
  const cfg = loadSyncConfig();
  if (isSyncConfigured(cfg)) {
    els.summarySyncStatus.hidden = false;
    els.summarySyncStatus.textContent = 'Синхронізація з GitHub…';
    const res = await runGitHubSync(true);
    els.summarySyncStatus.textContent = res.ok
      ? '✓ Прогрес синхронізовано з GitHub'
      : `⚠ Не вдалося синхронізувати: ${res.message}`;
  } else {
    els.summarySyncStatus.hidden = true;
  }
}

// ==================== Home Stats & Sync ====================

function refreshHomeStats() {
  if (!appState.deck || !appState.stats) return;
  const counts = getDeckCounts(appState.deck, appState.stats);

  els.statLearned.textContent = String(counts.all.learned);
  els.statDue.textContent = String(counts.all.due);
  els.statWeak.textContent = String(counts.all.weak);

  if (counts.all.due > 0) {
    els.badgeWeakDue.textContent = `${counts.all.due} на сьогодні`;
  } else if (counts.all.weak > 0) {
    els.badgeWeakDue.textContent = `${counts.all.weak} слабких`;
  } else {
    els.badgeWeakDue.textContent = 'Усе повторено ✓';
  }

  els.badgeKanji.textContent = `${counts.kanji.learned} / ${counts.kanji.total}`;
  els.descKanji.textContent =
    counts.kanji.due > 0
      ? `На сьогодні: ${counts.kanji.due} · зі значенням і прикладами`
      : 'Вивчені знаки зі значенням і прикладами';

  els.badgeHiragana.textContent = `${counts.hiragana.learned} / ${counts.hiragana.total}`;
  els.descHiragana.textContent =
    counts.hiragana.due > 0
      ? `На сьогодні: ${counts.hiragana.due} · базова абетка`
      : 'Базова силабічна абетка';

  els.badgeKatakana.textContent = `${counts.katakana.learned} / ${counts.katakana.total}`;
  els.descKatakana.textContent =
    counts.katakana.due > 0
      ? `На сьогодні: ${counts.katakana.due} · іншомовні слова`
      : 'Слова іншомовного походження';

  const updated = appState.deck.updated_at
    ? new Date(appState.deck.updated_at).toLocaleDateString('uk-UA')
    : '';
  els.badgeLibrary.textContent = `${counts.all.total} знаків`;
  els.deckMetaText.textContent = `У колоді: ${counts.all.total} знаків${updated ? ` · оновлено ${updated}` : ''} · ${APP_VERSION}`;
}

function updateSyncPill(status, label) {
  els.btnSyncPill.dataset.status = status;
  els.syncPillText.textContent = label;
}

async function runGitHubSync(silent = false) {
  const cfg = loadSyncConfig();
  if (!isSyncConfigured(cfg)) {
    updateSyncPill('local', 'Локально');
    if (!silent) openSettingsModal();
    return { ok: false, message: 'Не налаштовано GitHub Sync' };
  }
  if (appState.syncBusy) {
    return { ok: false, message: 'Синхронізація вже триває' };
  }

  appState.syncBusy = true;
  updateSyncPill('syncing', 'Синхронізація…');

  try {
    const res = await syncWithGitHub(appState.stats, cfg);
    if (res.ok && res.stats) {
      // Re-merge with latest in-memory stats in case the user completed a card while sync was in flight
      appState.stats = saveLocalStats(mergeStats(appState.stats, res.stats));
      refreshHomeStats();
      updateSyncPill('synced', 'Синхронізовано');
      if (!silent) showToast('Прогрес синхронізовано з GitHub');
    } else {
      updateSyncPill('error', 'Помилка sync');
      if (!silent) showToast(`Помилка синхронізації: ${res.message}`);
    }
    return res;
  } catch (err) {
    updateSyncPill('error', 'Помилка sync');
    const msg = err?.message || 'Помилка мережі';
    if (!silent) showToast(`Помилка синхронізації: ${msg}`);
    return { ok: false, message: msg };
  } finally {
    appState.syncBusy = false;
  }
}

// ==================== Character Library & Detail ====================

function getCardStatusInfo(cardState) {
  if (!cardState || cardState.stage === 'new') {
    return { key: 'new', label: 'Новий', dotClass: 'status-dot--new', pillClass: '' };
  }
  const nowMs = Date.now();
  const dueMs = Date.parse(cardState.due || '') || 0;
  const isDue = dueMs > 0 && dueMs <= nowMs;
  const isWeak =
    cardState.stage === 'learning' ||
    cardState.reps === 0 ||
    cardState.last_mistakes >= 2 ||
    (cardState.lapses > 0 && cardState.last_mistakes > 0);

  if (isWeak) {
    return { key: 'weak', label: 'Слабкий', dotClass: 'status-dot--weak', pillClass: 'detail-status-pill--weak' };
  }
  if (isDue) {
    return { key: 'due', label: 'На сьогодні', dotClass: 'status-dot--due', pillClass: 'detail-status-pill--due' };
  }
  return { key: 'ok', label: 'Вивчено', dotClass: 'status-dot--ok', pillClass: 'detail-status-pill--ok' };
}

function formatDueRelative(cardState) {
  if (!cardState || cardState.stage === 'new' || !cardState.due) {
    return 'Не розпочато';
  }
  const dueMs = Date.parse(cardState.due);
  if (Number.isNaN(dueMs)) return '—';
  const diffDays = Math.ceil((dueMs - Date.now()) / (24 * 60 * 60 * 1000));
  const dateStr = new Date(dueMs).toLocaleDateString('uk-UA', { day: 'numeric', month: 'short' });
  if (diffDays <= 0) return `Сьогодні (${dateStr})`;
  if (diffDays === 1) return `Завтра (${dateStr})`;
  return `Через ${diffDays} дн. (${dateStr})`;
}

function openLibrary(tab) {
  if (tab) appState.libraryTab = tab;
  els.libraryTabs.querySelectorAll('.segmented__btn').forEach((btn) => {
    btn.classList.toggle('segmented__btn--active', btn.dataset.libTab === appState.libraryTab);
  });
  renderLibraryGrid();
  switchView('library');
}

function renderLibraryGrid() {
  if (!appState.deck) return;
  const cat = appState.libraryTab;
  const list = Array.isArray(appState.deck[cat]) ? appState.deck[cat] : [];
  const q = appState.libraryQuery.trim().toLowerCase();
  const cardsMap = (appState.stats && appState.stats.cards) || {};

  const filtered = q
    ? list.filter((item) => {
        const hay = [item.char, item.reading_ua, item.reading_kana, item.meaning_ua, item.group]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : list;

  els.libraryGrid.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('p');
    empty.className = 'library-empty';
    empty.textContent = 'Нічого не знайдено';
    els.libraryGrid.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    const status = getCardStatusInfo(cardsMap[item.char]);
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'char-tile';

    const dot = document.createElement('span');
    dot.className = `status-dot char-tile__dot ${status.dotClass}`;
    dot.title = status.label;

    const glyph = document.createElement('span');
    glyph.className = 'char-tile__glyph';
    glyph.lang = 'ja';
    glyph.textContent = item.char;

    const meta = document.createElement('span');
    meta.className = 'char-tile__meta';
    meta.textContent = cat === 'kanji' ? (item.meaning_ua || item.reading_kana || '') : (item.reading_ua || '');

    tile.append(dot, glyph, meta);
    tile.addEventListener('click', () => openCharDetail(item, cat));
    els.libraryGrid.appendChild(tile);
  }
}

function cancelDetailAnimation() {
  if (appState.detailAnimCancel) {
    appState.detailAnimCancel();
    appState.detailAnimCancel = null;
  }
  clearSvgGroup(els.svgDetailAnim);
}

function playDetailAnimation(paths) {
  cancelDetailAnimation();
  if (!paths || !paths.length) return;
  appState.detailAnimCancel = animateStrokesIntoGroup(els.svgDetailAnim, paths, {
    autoClearAfter: false,
  });
}

function openCharDetail(item, category) {
  appState.detailItem = { ...item, category };
  const paths = (appState.strokes && appState.strokes[item.char]) || [];
  const cardState = (appState.stats && appState.stats.cards && appState.stats.cards[item.char]) || null;
  const status = getCardStatusInfo(cardState);

  els.detailCharGlyph.textContent = item.char;
  if (category === 'kanji') {
    els.detailTitle.textContent = item.meaning_ua || item.char;
    els.detailSubtitle.textContent = item.reading_kana ? `Читання: ${item.reading_kana}` : 'Канджі';
  } else {
    const label = category === 'hiragana' ? 'Хірагана' : 'Катакана';
    els.detailTitle.textContent = item.reading_ua || item.char;
    els.detailSubtitle.textContent = item.group ? `${label} · ряд ${item.group}` : label;
  }

  // Stroke stencil & animation
  clearSvgGroup(els.svgDetailStencil);
  for (const d of paths) {
    els.svgDetailStencil.appendChild(createSvgPath(d, 'stroke-stencil'));
  }
  els.detailStrokesCount.textContent = `${paths.length} ${paths.length === 1 ? 'риска' : paths.length < 5 ? 'риски' : 'рисок'}`;

  // Extra info (example & mnemonic for kanji)
  const hasExtra = Boolean(item.example_jp || item.mnemonic_ua);
  els.detailExtraInfo.hidden = !hasExtra;
  if (hasExtra) {
    els.detailExampleJp.textContent = item.example_jp || '';
    els.detailExampleUa.textContent = item.example_ua || '';
    els.detailMnemonic.textContent = item.mnemonic_ua ? `💡 ${item.mnemonic_ua}` : '';
  }

  // SRS stats
  els.detailStatusPill.textContent = status.label;
  els.detailStatusPill.className = `detail-status-pill ${status.pillClass}`;
  els.detailStatDue.textContent = formatDueRelative(cardState);
  els.detailStatInterval.textContent = cardState && cardState.interval ? `${cardState.interval} дн.` : '—';
  els.detailStatReps.textContent = String(cardState ? cardState.total_reviews || cardState.reps || 0 : 0);
  const lapses = cardState ? cardState.lapses || 0 : 0;
  const ease = cardState && cardState.ease ? Number(cardState.ease).toFixed(2) : '2.50';
  els.detailStatLapses.textContent = `${lapses} · ${ease}`;

  els.modalCharDetail.hidden = false;
  playDetailAnimation(paths);
}

function closeCharDetail() {
  cancelDetailAnimation();
  stopAudio();
  els.modalCharDetail.hidden = true;
}

function startFreePractice(item) {
  if (!item || !appState.strokes || !appState.strokes[item.char]?.length) {
    showToast('Немає даних рисок для цього знака');
    return;
  }
  closeCharDetail();
  appState.freePractice = true;
  appState.returnView = 'library';
  appState.queue = [{ ...item, cardState: appState.stats?.cards?.[item.char] || null, requeueCount: 0 }];
  appState.queueIndex = 0;
  appState.sessionCompleted = 0;
  appState.sessionStrokesAttempted = 0;
  appState.sessionStrokesAccepted = 0;
  appState.sessionMistakes = 0;
  appState.sessionWeakMap = new Map();

  switchView('practice');
  loadCard(0);
}

// ==================== Settings Modal ====================

function openSettingsModal() {
  // Sync UI with current settings
  document.querySelectorAll('.segmented__btn').forEach((btn) => {
    btn.classList.toggle(
      'segmented__btn--active',
      btn.dataset.strictness === appState.settings.strictness
    );
  });
  els.toggleAutoHint.checked = appState.settings.autoHint;
  els.toggleKanjiReading.checked = appState.settings.showKanjiReading;

  const cfg = loadSyncConfig();
  els.inputGhRepo.value =
    cfg.owner && cfg.repo ? `${cfg.owner}/${cfg.repo}` : '';
  els.inputGhBranch.value = cfg.branch || 'main';
  els.inputGhToken.value = cfg.token || '';
  els.settingsSyncStatus.textContent = '';
  els.settingsSyncStatus.className = 'sync-status-msg';

  els.modalSettings.hidden = false;
}

function closeSettingsModal() {
  els.modalSettings.hidden = true;
}

function exportStatsJson() {
  const dataStr = JSON.stringify(appState.stats, null, 2);
  const blob = new Blob([dataStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `jp-write-stats-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast('Файл stats.json збережено');
}

async function importStatsJson(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.cards !== 'object') {
      throw new Error('Невірний формат файлу stats.json');
    }
    appState.stats = saveLocalStats(mergeStats(appState.stats, parsed));
    refreshHomeStats();
    showToast('Прогрес імпортовано та об\'єднано');
  } catch (err) {
    showToast(`Помилка імпорту: ${err.message}`);
  } finally {
    els.inputImportFile.value = '';
  }
}

// ==================== Event Listeners ====================

function bindEvents() {
  // Home mode cards
  els.modeGrid.addEventListener('click', (e) => {
    const card = e.target.closest('.mode-card[data-mode]');
    if (!card) return;
    startSession(card.dataset.mode);
  });

  els.btnOpenLibrary.addEventListener('click', () => openLibrary());
  els.btnLibraryBack.addEventListener('click', () => {
    refreshHomeStats();
    switchView('home');
  });
  els.libraryTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.segmented__btn[data-lib-tab]');
    if (!btn) return;
    openLibrary(btn.dataset.libTab);
  });
  els.inputLibrarySearch.addEventListener('input', () => {
    appState.libraryQuery = els.inputLibrarySearch.value;
    renderLibraryGrid();
  });

  // Character detail modal
  els.btnCloseDetail.addEventListener('click', closeCharDetail);
  els.modalCharDetail.addEventListener('click', (e) => {
    if (e.target.dataset.closeDetail === 'true') closeCharDetail();
  });
  els.btnDetailAudio.addEventListener('click', () => {
    if (appState.detailItem) playCharAudio(appState.detailItem);
  });
  els.btnDetailReplay.addEventListener('click', () => {
    if (appState.detailItem) {
      playDetailAnimation(appState.strokes?.[appState.detailItem.char] || []);
    }
  });
  els.btnDetailPractice.addEventListener('click', () => {
    if (appState.detailItem) startFreePractice(appState.detailItem);
  });

  els.btnSyncPill.addEventListener('click', () => runGitHubSync(false));
  els.btnSettings.addEventListener('click', openSettingsModal);

  // Practice navigation
  els.btnBack.addEventListener('click', () => {
    stopAudio();
    cancelStrokeAnimation();
    clearTimeout(appState.autoAdvanceTimer);
    const dest = appState.returnView || 'home';
    const wasFree = appState.freePractice;
    appState.freePractice = false;
    appState.returnView = 'home';
    refreshHomeStats();
    if (dest === 'library') {
      renderLibraryGrid();
      switchView('library');
    } else {
      switchView('home');
    }
    if (!wasFree && appState.sessionCompleted > 0 && isSyncConfigured(loadSyncConfig())) {
      runGitHubSync(true);
    }
  });

  // Prompt audio & reading toggle
  els.btnPromptAudio.addEventListener('click', () => {
    const card = getCurrentCard();
    if (card) playCharAudio(card);
  });

  els.btnToggleReading.addEventListener('click', () => {
    const card = getCurrentCard();
    if (!card || !card.reading_kana) return;
    appState.cardReadingRevealed = !appState.cardReadingRevealed;
    updateReadingPill(card);
  });

  // Intro step controls
  els.btnReplayIntro.addEventListener('click', () => {
    const card = getCurrentCard();
    if (card) playStrokeOrderAnimation(getCardStrokes(card));
  });

  els.btnStartTrace.addEventListener('click', () => {
    enterCardStep('trace');
  });

  // Next button
  els.btnNextCard.addEventListener('click', advanceToNextCard);

  // Practice bottom bar
  els.btnAudio.addEventListener('click', () => {
    const card = getCurrentCard();
    if (card) playCharAudio(card);
  });

  els.btnHint.addEventListener('click', () => {
    const card = getCurrentCard();
    if (!card || appState.cardCompleted) return;
    const paths = getCardStrokes(card);
    const refPath = paths[appState.currentStrokeIndex];
    if (!refPath) return;

    if (appState.cardStep !== 'trace') {
      appState.cardUsedHint = true;
    }
    renderActiveGuide(refPath, true);
    showFeedback('Підказка: проведи за підсвіченою рискою', true);
  });

  els.btnAnimate.addEventListener('click', () => {
    const card = getCurrentCard();
    if (!card) return;
    if (appState.cardStep !== 'trace' && !appState.cardCompleted) {
      appState.cardShowedAnswer = true;
    }
    playStrokeOrderAnimation(getCardStrokes(card));
  });

  els.btnClear.addEventListener('click', () => {
    if (appState.cardCompleted) return;
    cancelStrokeAnimation();
    clearCanvas();
    hideFeedback();
    clearSvgGroup(els.svgCompleted);
    appState.currentStrokeIndex = 0;
    appState.strokeAttempts = 0;

    const card = getCurrentCard();
    const paths = getCardStrokes(card);
    updateStrokeCounter(paths.length);
    if (appState.cardStep === 'trace') {
      renderActiveGuide(paths[0], true);
    } else {
      clearSvgGroup(els.svgActiveGuide);
    }
  });

  // Canvas pointer events
  els.drawCanvas.addEventListener('pointerdown', handlePointerDown);
  els.drawCanvas.addEventListener('pointermove', handlePointerMove);
  els.drawCanvas.addEventListener('pointerup', handlePointerUp);
  els.drawCanvas.addEventListener('pointercancel', handlePointerCancel);

  // Summary actions
  els.btnSummaryHome.addEventListener('click', () => {
    refreshHomeStats();
    switchView('home');
  });
  els.btnSummaryAgain.addEventListener('click', () => {
    startSession(appState.mode);
  });

  // Settings modal
  els.btnCloseSettings.addEventListener('click', closeSettingsModal);
  els.modalSettings.addEventListener('click', (e) => {
    if (e.target.dataset.closeModal === 'true') closeSettingsModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!els.modalSettings.hidden) closeSettingsModal();
      if (!els.modalCharDetail.hidden) closeCharDetail();
    }
  });

  // Strictness segmented control
  document.querySelectorAll('.segmented__btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.settings.strictness = btn.dataset.strictness;
      saveSettings();
      document.querySelectorAll('.segmented__btn').forEach((b) => {
        b.classList.toggle('segmented__btn--active', b === btn);
      });
    });
  });

  els.toggleAutoHint.addEventListener('change', () => {
    appState.settings.autoHint = els.toggleAutoHint.checked;
    saveSettings();
  });

  els.toggleKanjiReading.addEventListener('change', () => {
    appState.settings.showKanjiReading = els.toggleKanjiReading.checked;
    saveSettings();
  });

  // GitHub Sync save & sync
  els.btnSaveSync.addEventListener('click', async () => {
    const repoRaw = els.inputGhRepo.value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '');
    const parts = repoRaw.split('/').filter(Boolean);
    const owner = parts[0] || '';
    const repo = parts[1] || '';
    const branch = els.inputGhBranch.value.trim() || 'main';
    const token = els.inputGhToken.value.trim();

    if (!owner || !repo || !token) {
      els.settingsSyncStatus.textContent = 'Вкажіть owner/repo та Personal Access Token.';
      els.settingsSyncStatus.className = 'sync-status-msg sync-status-msg--err';
      return;
    }

    saveSyncConfig({ owner, repo, branch, token });
    els.btnSaveSync.disabled = true;
    els.settingsSyncStatus.textContent = 'Синхронізація…';
    els.settingsSyncStatus.className = 'sync-status-msg';

    const res = await runGitHubSync(true);
    els.btnSaveSync.disabled = false;

    if (res.ok) {
      els.settingsSyncStatus.textContent = '✓ Збережено та синхронізовано!';
      els.settingsSyncStatus.className = 'sync-status-msg sync-status-msg--ok';
    } else {
      els.settingsSyncStatus.textContent = `⚠ ${res.message}`;
      els.settingsSyncStatus.className = 'sync-status-msg sync-status-msg--err';
    }
  });

  // Export / Import
  els.btnExportStats.addEventListener('click', exportStatsJson);
  els.btnImportStats.addEventListener('click', () => els.inputImportFile.click());
  els.inputImportFile.addEventListener('change', (e) => {
    importStatsJson(e.target.files?.[0]);
  });

  // Resize handling
  window.addEventListener('resize', () => {
    if (!els.viewPractice.hidden) resizeCanvas();
  });
}

// ==================== Bootstrap ====================

async function init() {
  bindEvents();
  appState.stats = loadLocalStats();

  // Register Service Worker for offline PWA
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // Ignore SW registration failure on unsupported schemes
    });
  }

  try {
    const [deckRes, strokesRes] = await Promise.all([
      fetch('./data/deck.json'),
      fetch('./data/strokes.json'),
    ]);
    if (!deckRes.ok || !strokesRes.ok) {
      throw new Error('Не вдалося завантажити файли колоди');
    }
    appState.deck = await deckRes.json();
    appState.strokes = await strokesRes.json();
    setAudioCacheVersion(`${APP_VERSION}-${appState.deck.updated_at || ''}`);

    // Seed from static data/stats.json if it has cards
    try {
      const seedRes = await fetch('./data/stats.json');
      if (seedRes.ok) {
        const seedStats = await seedRes.json();
        if (seedStats?.cards && Object.keys(seedStats.cards).length > 0) {
          appState.stats = saveLocalStats(mergeStats(appState.stats, seedStats));
        }
      }
    } catch {
      // Optional seed file
    }

    refreshHomeStats();

    // Update sync pill & background sync if configured
    if (isSyncConfigured(loadSyncConfig())) {
      runGitHubSync(true);
    } else {
      updateSyncPill('local', 'Локально');
    }
  } catch (err) {
    els.deckMetaText.textContent = `Помилка завантаження: ${err.message}`;
    showToast('Не вдалося завантажити дані колоди');
  }
}

init();
