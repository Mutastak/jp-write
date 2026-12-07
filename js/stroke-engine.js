/**
 * JP Write — Stroke Evaluation Engine
 * Dependency-free ES module for sampling KanjiVG SVG paths (109x109 viewBox)
 * and evaluating user-drawn strokes with strict direction, position, shape, and length checks.
 */

const DEFAULT_NUM_POINTS = 24;
const SVG_NS = 'http://www.w3.org/2000/svg';

const STRICTNESS_PRESETS = {
  lenient: {
    maxRmse: 22,
    maxEndpointDist: 30,
    minSegCos: 0.35,
    minOverallCos: 0.25,
    minLenRatio: 0.45,
    maxLenRatio: 2.0,
    maxCentroidDist: 28,
  },
  normal: {
    maxRmse: 15,
    maxEndpointDist: 22,
    minSegCos: 0.5,
    minOverallCos: 0.4,
    minLenRatio: 0.55,
    maxLenRatio: 1.7,
    maxCentroidDist: 20,
  },
  strict: {
    maxRmse: 10,
    maxEndpointDist: 15,
    minSegCos: 0.65,
    minOverallCos: 0.55,
    minLenRatio: 0.68,
    maxLenRatio: 1.45,
    maxCentroidDist: 14,
  },
};

const pathSampleCache = new Map();
let cachedSvgPathEl = null;

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Total arc length of a polyline.
 * @param {Array<{x: number, y: number}>} points
 * @returns {number}
 */
export function polylineLength(points) {
  if (!points || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += dist(points[i - 1], points[i]);
  }
  return total;
}

/**
 * Normalize raw canvas/pointer coordinates into the 0..109 KanjiVG coordinate space.
 * @param {Array<{x: number, y: number}>} points
 * @param {number} width
 * @param {number} height
 * @returns {Array<{x: number, y: number}>}
 */
export function normalizePoints(points, width, height) {
  if (!points || !points.length || !width || !height) return [];
  const sx = 109 / width;
  const sy = 109 / height;
  return points.map((p) => ({ x: p.x * sx, y: p.y * sy }));
}

/**
 * Resample a polyline into `numPoints` evenly spaced `{x, y}` points along its arc length.
 * @param {Array<{x: number, y: number}>} points
 * @param {number} [numPoints=24]
 * @returns {Array<{x: number, y: number}>}
 */
export function resamplePolyline(points, numPoints = DEFAULT_NUM_POINTS) {
  if (!points || points.length === 0) return [];
  const n = Math.max(1, Math.floor(numPoints));
  if (n === 1) return [{ x: points[0].x, y: points[0].y }];

  const totalLen = polylineLength(points);
  if (totalLen < 1e-6) {
    const p0 = { x: points[0].x, y: points[0].y };
    return Array.from({ length: n }, () => ({ x: p0.x, y: p0.y }));
  }

  const step = totalLen / (n - 1);
  const resampled = [{ x: points[0].x, y: points[0].y }];

  let prev = points[0];
  let accum = 0;
  let i = 1;

  while (i < points.length && resampled.length < n - 1) {
    const curr = points[i];
    const segLen = dist(prev, curr);
    if (accum + segLen >= step) {
      const t = segLen > 1e-9 ? (step - accum) / segLen : 0;
      const nx = prev.x + t * (curr.x - prev.x);
      const ny = prev.y + t * (curr.y - prev.y);
      const np = { x: nx, y: ny };
      resampled.push(np);
      prev = np;
      accum = 0;
    } else {
      accum += segLen;
      prev = curr;
      i++;
    }
  }

  const last = points[points.length - 1];
  while (resampled.length < n) {
    resampled.push({ x: last.x, y: last.y });
  }

  return resampled;
}

// --- Pure-JS SVG Path Parser (fallback for Node.js & non-DOM environments) ---

function tokenizeSvgPath(d) {
  return d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
}

function sampleCubicBezier(p0, p1, p2, p3, steps = 28) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    const x = mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x;
    const y = mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y;
    pts.push({ x, y });
  }
  return pts;
}

function sampleQuadBezier(p0, p1, p2, steps = 24) {
  const pts = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x;
    const y = mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y;
    pts.push({ x, y });
  }
  return pts;
}

function parseSvgPathToDensePoints(d) {
  const tokens = tokenizeSvgPath(d);
  const pts = [];
  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCtrlX = 0;
  let lastCtrlY = 0;
  let lastCmd = '';

  const isCommand = (tok) => /^[a-zA-Z]$/.test(tok);
  const readNum = () => parseFloat(tokens[idx++]);

  while (idx < tokens.length) {
    if (isCommand(tokens[idx])) {
      cmd = tokens[idx++];
    }

    switch (cmd) {
      case 'M':
      case 'm': {
        const rel = cmd === 'm';
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        cx = x;
        cy = y;
        startX = x;
        startY = y;
        pts.push({ x, y });
        lastCmd = cmd;
        // Subsequent coordinate pairs are implicit L / l
        cmd = rel ? 'l' : 'L';
        break;
      }
      case 'L':
      case 'l': {
        const rel = cmd === 'l';
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        cx = x;
        cy = y;
        pts.push({ x, y });
        lastCmd = cmd;
        break;
      }
      case 'H':
      case 'h': {
        const rel = cmd === 'h';
        const x = readNum() + (rel ? cx : 0);
        cx = x;
        pts.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'V':
      case 'v': {
        const rel = cmd === 'v';
        const y = readNum() + (rel ? cy : 0);
        cy = y;
        pts.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      case 'C':
      case 'c': {
        const rel = cmd === 'c';
        const x1 = readNum() + (rel ? cx : 0);
        const y1 = readNum() + (rel ? cy : 0);
        const x2 = readNum() + (rel ? cx : 0);
        const y2 = readNum() + (rel ? cy : 0);
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        const seg = sampleCubicBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y });
        for (const p of seg) pts.push(p);
        lastCtrlX = x2;
        lastCtrlY = y2;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      case 'S':
      case 's': {
        const rel = cmd === 's';
        const hasPrevCubic = lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
        const x1 = hasPrevCubic ? 2 * cx - lastCtrlX : cx;
        const y1 = hasPrevCubic ? 2 * cy - lastCtrlY : cy;
        const x2 = readNum() + (rel ? cx : 0);
        const y2 = readNum() + (rel ? cy : 0);
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        const seg = sampleCubicBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x: x2, y: y2 }, { x, y });
        for (const p of seg) pts.push(p);
        lastCtrlX = x2;
        lastCtrlY = y2;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      case 'Q':
      case 'q': {
        const rel = cmd === 'q';
        const x1 = readNum() + (rel ? cx : 0);
        const y1 = readNum() + (rel ? cy : 0);
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        const seg = sampleQuadBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y });
        for (const p of seg) pts.push(p);
        lastCtrlX = x1;
        lastCtrlY = y1;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      case 'T':
      case 't': {
        const rel = cmd === 't';
        const hasPrevQuad = lastCmd === 'Q' || lastCmd === 'q' || lastCmd === 'T' || lastCmd === 't';
        const x1 = hasPrevQuad ? 2 * cx - lastCtrlX : cx;
        const y1 = hasPrevQuad ? 2 * cy - lastCtrlY : cy;
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        const seg = sampleQuadBezier({ x: cx, y: cy }, { x: x1, y: y1 }, { x, y });
        for (const p of seg) pts.push(p);
        lastCtrlX = x1;
        lastCtrlY = y1;
        cx = x;
        cy = y;
        lastCmd = cmd;
        break;
      }
      case 'A':
      case 'a': {
        const rel = cmd === 'a';
        // Read rx, ry, xAxisRotation, largeArcFlag, sweepFlag, x, y
        readNum();
        readNum();
        readNum();
        readNum();
        readNum();
        const x = readNum() + (rel ? cx : 0);
        const y = readNum() + (rel ? cy : 0);
        cx = x;
        cy = y;
        pts.push({ x, y });
        lastCmd = cmd;
        break;
      }
      case 'Z':
      case 'z': {
        cx = startX;
        cy = startY;
        pts.push({ x: cx, y: cy });
        lastCmd = cmd;
        break;
      }
      default: {
        // Skip unrecognized token safely
        idx++;
        break;
      }
    }
  }

  return pts;
}

function getOffscreenSvgPath() {
  if (cachedSvgPathEl) return cachedSvgPathEl;
  if (typeof document === 'undefined' || typeof document.createElementNS !== 'function') {
    return null;
  }
  const path = document.createElementNS(SVG_NS, 'path');
  if (typeof path.getTotalLength !== 'function' || typeof path.getPointAtLength !== 'function') {
    return null;
  }
  cachedSvgPathEl = path;
  return cachedSvgPathEl;
}

/**
 * Convert a KanjiVG SVG path `d` string (109x109 viewBox) into `numPoints` evenly spaced `{x, y}` points.
 * Uses native SVG DOM geometry in the browser, with a pure-JS Bezier fallback in Node.
 * @param {string} d
 * @param {number} [numPoints=24]
 * @returns {Array<{x: number, y: number}>}
 */
export function sampleSvgPath(d, numPoints = DEFAULT_NUM_POINTS) {
  if (!d || typeof d !== 'string') return [];
  const n = Math.max(2, Math.floor(numPoints));
  const cacheKey = `${n}:${d}`;
  const cached = pathSampleCache.get(cacheKey);
  if (cached) {
    return cached.map((p) => ({ x: p.x, y: p.y }));
  }

  let points = null;
  const pathEl = getOffscreenSvgPath();
  if (pathEl) {
    try {
      pathEl.setAttribute('d', d);
      const totalLen = pathEl.getTotalLength();
      if (Number.isFinite(totalLen) && totalLen > 0) {
        points = [];
        for (let i = 0; i < n; i++) {
          const pt = pathEl.getPointAtLength((totalLen * i) / (n - 1));
          points.push({ x: pt.x, y: pt.y });
        }
      }
    } catch {
      points = null;
    }
  }

  if (!points) {
    const dense = parseSvgPathToDensePoints(d);
    points = resamplePolyline(dense, n);
  }

  pathSampleCache.set(cacheKey, points);
  return points.map((p) => ({ x: p.x, y: p.y }));
}

function computeCentroid(points) {
  let sx = 0;
  let sy = 0;
  for (const p of points) {
    sx += p.x;
    sy += p.y;
  }
  return { x: sx / points.length, y: sy / points.length };
}

function computeRmse(a, b) {
  let sumSq = 0;
  for (let i = 0; i < a.length; i++) {
    const dx = a[i].x - b[i].x;
    const dy = a[i].y - b[i].y;
    sumSq += dx * dx + dy * dy;
  }
  return Math.sqrt(sumSq / a.length);
}

function computeSegmentDirectionCosine(userPts, refPts) {
  let weightedCos = 0;
  let totalWeight = 0;
  for (let i = 0; i < userPts.length - 1; i++) {
    const ux = userPts[i + 1].x - userPts[i].x;
    const uy = userPts[i + 1].y - userPts[i].y;
    const rx = refPts[i + 1].x - refPts[i].x;
    const ry = refPts[i + 1].y - refPts[i].y;
    const uLen = Math.hypot(ux, uy);
    const rLen = Math.hypot(rx, ry);
    if (uLen > 1e-4 && rLen > 1e-4) {
      const cos = (ux * rx + uy * ry) / (uLen * rLen);
      weightedCos += cos * rLen;
      totalWeight += rLen;
    }
  }
  return totalWeight > 0 ? weightedCos / totalWeight : 0;
}

function computeOverallDirectionCosine(userPts, refPts) {
  const uStart = userPts[0];
  const uEnd = userPts[userPts.length - 1];
  const rStart = refPts[0];
  const rEnd = refPts[refPts.length - 1];

  const ux = uEnd.x - uStart.x;
  const uy = uEnd.y - uStart.y;
  const rx = rEnd.x - rStart.x;
  const ry = rEnd.y - rStart.y;
  const uLen = Math.hypot(ux, uy);
  const rLen = Math.hypot(rx, ry);

  if (uLen < 1e-4 || rLen < 1e-4) {
    return { cos: 1, rChord: rLen, uChord: uLen };
  }
  return {
    cos: (ux * rx + uy * ry) / (uLen * rLen),
    rChord: rLen,
    uChord: uLen,
  };
}

/**
 * Evaluate a user-drawn stroke (in 0..109 coordinates) against a reference KanjiVG SVG path.
 *
 * @param {Array<{x: number, y: number}>} userPoints
 * @param {string} refPathD
 * @param {'lenient'|'normal'|'strict'} [strictness='normal']
 * @returns {{ accepted: boolean, score: number, reason: 'ok'|'direction'|'position'|'shape'|'length' }}
 */
export function evaluateStroke(userPoints, refPathD, strictness = 'normal') {
  const cfg = STRICTNESS_PRESETS[strictness] || STRICTNESS_PRESETS.normal;

  if (!userPoints || userPoints.length < 2) {
    return { accepted: false, score: 0, reason: 'length' };
  }

  const refPts = Array.isArray(refPathD)
    ? resamplePolyline(refPathD, DEFAULT_NUM_POINTS)
    : sampleSvgPath(refPathD, DEFAULT_NUM_POINTS);

  if (refPts.length < 2) {
    return { accepted: false, score: 0, reason: 'shape' };
  }

  const userLen = polylineLength(userPoints);
  const refLen = polylineLength(refPts);

  // Reject tiny accidental taps immediately
  if (userLen < 2.5) {
    return { accepted: false, score: 0, reason: 'length' };
  }

  const userPts = resamplePolyline(userPoints, DEFAULT_NUM_POINTS);

  // 1. Direction check (checked first so reversed strokes report 'direction', not 'position')
  const segCos = computeSegmentDirectionCosine(userPts, refPts);
  const { cos: overallCos, rChord } = computeOverallDirectionCosine(userPts, refPts);

  const rmseForward = computeRmse(userPts, refPts);
  const refReversed = [...refPts].reverse();
  const rmseReversed = computeRmse(userPts, refReversed);

  // For non-closed strokes (chord >= 8 in 109x109), overall start->end direction is strongly informative.
  // For looped strokes (like の, め, ぬ), allow slightly more speed variation along the curve while still rejecting reversed loops.
  const isOpenStroke = rChord >= 8 && rChord >= refLen * 0.25;
  const effectiveMinSegCos = isOpenStroke
    ? cfg.minSegCos
    : Math.max(0.25, cfg.minSegCos - 0.15);

  if (
    segCos < effectiveMinSegCos ||
    (isOpenStroke && overallCos < cfg.minOverallCos) ||
    (rmseReversed < rmseForward * 0.85 && segCos < 0.45)
  ) {
    const dirScore = Math.max(0, Math.round(((segCos + 1) / 2) * 45));
    return { accepted: false, score: dirScore, reason: 'direction' };
  }

  // 2. Length ratio check (with graceful bounds for very short dot strokes like シ/ツ/ソ/ン)
  const isShortDot = refLen < 18;
  const minAllowedLen = isShortDot
    ? Math.max(3, refLen * (cfg.minLenRatio * 0.85))
    : refLen * cfg.minLenRatio;
  const maxAllowedLen = isShortDot
    ? Math.max(refLen + 14, refLen * (cfg.maxLenRatio * 1.15))
    : refLen * cfg.maxLenRatio;

  if (userLen < minAllowedLen || userLen > maxAllowedLen) {
    const ratio = refLen > 0 ? userLen / refLen : 0;
    const lenScore = Math.max(0, Math.round((1 - Math.min(1, Math.abs(1 - ratio))) * 55));
    return { accepted: false, score: lenScore, reason: 'length' };
  }

  // 3. Start & end position check
  const startDist = dist(userPts[0], refPts[0]);
  const endDist = dist(userPts[userPts.length - 1], refPts[refPts.length - 1]);
  const centroidDist = dist(computeCentroid(userPts), computeCentroid(refPts));

  if (
    startDist > cfg.maxEndpointDist ||
    endDist > cfg.maxEndpointDist ||
    centroidDist > cfg.maxCentroidDist
  ) {
    const worstPos = Math.max(startDist, endDist, centroidDist);
    const posScore = Math.max(0, Math.round((1 - Math.min(1, worstPos / 55)) * 60));
    return { accepted: false, score: posScore, reason: 'position' };
  }

  // 4. Shape RMSE check
  if (rmseForward > cfg.maxRmse) {
    const shapeScore = Math.max(0, Math.round((1 - Math.min(1, rmseForward / 40)) * 65));
    return { accepted: false, score: shapeScore, reason: 'shape' };
  }

  // Compute combined 0..100 score for accepted stroke
  const dirComponent = Math.max(0, Math.min(1, (segCos + 1) / 2));
  const shapeComponent = Math.max(0, 1 - rmseForward / (cfg.maxRmse * 1.6));
  const posComponent = Math.max(0, 1 - (startDist + endDist) / (2 * cfg.maxEndpointDist * 1.6));
  const lenRatio = refLen > 0 ? userLen / refLen : 1;
  const lenComponent = Math.max(0, 1 - Math.abs(1 - lenRatio) / 1.2);

  const score = Math.round(
    (0.35 * shapeComponent + 0.3 * dirComponent + 0.2 * posComponent + 0.15 * lenComponent) * 100
  );

  return {
    accepted: true,
    score: Math.max(60, Math.min(100, score)),
    reason: 'ok',
  };
}
