/**
 * JP Write — SM-2 Spaced Repetition & Learning Stage Engine
 * Manages card progression (new -> learning -> review), automatic grading,
 * session queue building, localStorage persistence, and remote stat merging.
 */

const STORAGE_KEY = 'jp_write_stats_v1';
const DAY_MS = 24 * 60 * 60 * 1000;
export const DAY_ROLLOVER_HOUR = 5;
const MIN_EASE = 1.3;
const DEFAULT_EASE = 2.5;

let memoryFallback = null;

function toIso(dateInput) {
  if (!dateInput) return new Date().toISOString();
  if (dateInput instanceof Date) return dateInput.toISOString();
  const d = new Date(dateInput);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function toTimestamp(iso) {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Return the timestamp (ms) of the 05:00 local-time start of the study day
 * containing `dateInput`. Times between 00:00 and 04:59 belong to the previous
 * calendar day's study day.
 *
 * @param {Date|string|number} [dateInput]
 * @returns {number}
 */
export function getStudyDayStartMs(dateInput = new Date()) {
  const d = dateInput instanceof Date ? new Date(dateInput.getTime()) : new Date(dateInput);
  const safe = Number.isNaN(d.getTime()) ? new Date() : d;
  const start = new Date(
    safe.getFullYear(),
    safe.getMonth(),
    safe.getDate(),
    DAY_ROLLOVER_HOUR,
    0,
    0,
    0
  );
  if (safe.getHours() < DAY_ROLLOVER_HOUR) {
    start.setDate(start.getDate() - 1);
  }
  return start.getTime();
}

/**
 * Return the integer difference in study days between `dueDate` and `now`.
 * <= 0 means due today (or overdue), 1 means tomorrow, etc.
 *
 * @param {Date|string|number} dueDate
 * @param {Date|string|number} [now]
 * @returns {number}
 */
export function getStudyDayDiff(dueDate, now = new Date()) {
  const dueStart = getStudyDayStartMs(dueDate);
  const nowStart = getStudyDayStartMs(now);
  return Math.round((dueStart - nowStart) / DAY_MS);
}

/**
 * Create a default empty stats document.
 */
export function createEmptyStats() {
  return {
    version: 1,
    updated_at: null,
    cards: {},
  };
}

/**
 * Create a default card state for a new character.
 * @param {Date|string} [now]
 */
export function createNewCard(now = new Date()) {
  const nowIso = toIso(now);
  return {
    stage: 'new',
    reps: 0,
    interval: 0,
    ease: DEFAULT_EASE,
    due: nowIso,
    lapses: 0,
    last_mistakes: 0,
    total_reviews: 0,
    updated_at: nowIso,
  };
}

/**
 * Compute SM-2 quality (1, 3, or 5) from practice performance.
 * - 0 mistakes & no hint/show -> 5
 * - 1-2 mistakes or single stroke hint -> 3
 * - showed full sign or >= 3 mistakes -> 1
 *
 * @param {{ mistakes?: number, usedHint?: boolean, showedAnswer?: boolean }} result
 * @returns {1 | 3 | 5}
 */
export function computeQuality({ mistakes = 0, usedHint = false, showedAnswer = false } = {}) {
  if (showedAnswer || mistakes >= 3) return 1;
  if (mistakes >= 1 || usedHint) return 3;
  return 5;
}

/**
 * Returns true if the card should be requeued in the current session.
 * @param {{ mistakes?: number, usedHint?: boolean, showedAnswer?: boolean }} result
 * @returns {boolean}
 */
export function shouldRequeue(result) {
  return computeQuality(result) === 1;
}

/**
 * Grade a card using SM-2 + learning stages (`new` -> `learning` -> `review`).
 * Pure function: returns a new cardState object matching `data/stats.json`.
 *
 * @param {object|null|undefined} cardState
 * @param {{ mistakes?: number, usedHint?: boolean, showedAnswer?: boolean, now?: Date|string }} result
 * @returns {object}
 */
export function gradeCard(
  cardState,
  { mistakes = 0, usedHint = false, showedAnswer = false, now = new Date() } = {}
) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const nowIso = new Date(nowMs).toISOString();

  const prev = cardState
    ? {
        stage: cardState.stage || 'new',
        reps: Number(cardState.reps) || 0,
        interval: Number(cardState.interval) || 0,
        ease: Number(cardState.ease) || DEFAULT_EASE,
        due: cardState.due || nowIso,
        lapses: Number(cardState.lapses) || 0,
        last_mistakes: Number(cardState.last_mistakes) || 0,
        total_reviews: Number(cardState.total_reviews) || 0,
        updated_at: cardState.updated_at || nowIso,
      }
    : createNewCard(nowIso);

  const quality = computeQuality({ mistakes, usedHint, showedAnswer });
  const totalReviews = prev.total_reviews + 1;

  let stage = prev.stage;
  let reps = prev.reps;
  let interval = prev.interval;
  let ease = prev.ease;
  let lapses = prev.lapses;

  if (quality === 1) {
    // Failed: lapse, reset interval to 1 day, requeue in session
    lapses += 1;
    reps = 0;
    interval = 1;
    ease = Math.max(MIN_EASE, Math.round((prev.ease - 0.2) * 100) / 100);
    if (stage === 'new') {
      stage = 'learning';
    }
  } else {
    // Passed (quality 3 or 5)
    const rawEase = prev.ease + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
    ease = Math.max(MIN_EASE, Math.round(rawEase * 100) / 100);

    if (stage === 'new') {
      // Completed intro -> trace -> recall cleanly: graduate to review (due tomorrow)
      stage = 'review';
      reps = 1;
      interval = 1;
    } else if (stage === 'learning') {
      // Recovered from a lapse -> return to review
      stage = 'review';
      reps = Math.max(1, prev.reps + 1);
      interval = quality === 5 ? 3 : 1;
    } else {
      // Already in review
      reps = prev.reps + 1;
      if (prev.reps === 0) {
        interval = 1;
      } else if (prev.reps === 1) {
        interval = quality === 5 ? 6 : 3;
      } else if (quality === 5) {
        const grown = Math.round(prev.interval * ease * 10) / 10;
        interval = Math.max(prev.interval + 1, grown);
      } else {
        // quality === 3 (hard): modest growth
        interval = Math.max(1, Math.round(prev.interval * 1.2 * 10) / 10);
      }
    }
  }

  const dueDate = new Date(getStudyDayStartMs(nowMs));
  dueDate.setDate(dueDate.getDate() + Math.max(1, Math.round(interval)));
  const due = dueDate.toISOString();

  return {
    stage,
    reps,
    interval,
    ease,
    due,
    lapses,
    last_mistakes: mistakes,
    total_reviews: totalReviews,
    updated_at: nowIso,
  };
}

function isCardWeak(card) {
  if (!card || card.stage === 'new') return false;
  return (
    card.stage === 'learning' ||
    card.reps === 0 ||
    card.last_mistakes >= 2 ||
    (card.lapses > 0 && card.last_mistakes > 0)
  );
}

export function isCardDue(card, now = Date.now()) {
  if (!card || card.stage === 'new' || !card.due) return false;
  const dueMs = toTimestamp(card.due);
  if (!dueMs) return false;
  return getStudyDayStartMs(dueMs) <= getStudyDayStartMs(now);
}

function weaknessScore(card, nowMs) {
  if (!card) return 0;
  const dueMs = toTimestamp(card.due);
  const overdueDays = dueMs ? Math.max(0, -getStudyDayDiff(dueMs, nowMs)) : 0;
  return (
    card.lapses * 20 +
    card.last_mistakes * 8 +
    Math.max(0, DEFAULT_EASE - (card.ease || DEFAULT_EASE)) * 15 +
    Math.min(30, overdueDays * 3)
  );
}

/**
 * Build a practice queue for the requested mode.
 *
 * @param {object} deck - Parsed `data/deck.json`
 * @param {object} stats - Parsed `data/stats.json`
 * @param {'hiragana'|'katakana'|'kanji'|'weak_due'} mode
 * @param {number} [limit=20]
 * @param {Date|string} [now]
 * @returns {Array<object>}
 */
export function buildQueue(deck, stats, mode, limit = 20, now = new Date()) {
  if (!deck) return [];
  const cardsMap = (stats && stats.cards) || {};
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();
  const maxItems = Math.max(1, limit);

  const decorate = (item, category, orderIndex) => {
    const existing = cardsMap[item.char];
    const cardState = existing || createNewCard(nowDate);
    return {
      ...item,
      category,
      cardState,
      isDue: isCardDue(existing, nowMs),
      isWeak: isCardWeak(existing),
      _order: orderIndex,
      _weakness: weaknessScore(existing, nowMs),
    };
  };

  if (mode === 'weak_due') {
    const categoryOrder = ['kanji', 'hiragana', 'katakana'];
    const all = [];
    for (const cat of categoryOrder) {
      const list = Array.isArray(deck[cat]) ? deck[cat] : [];
      list.forEach((item, idx) => all.push(decorate(item, cat, idx)));
    }

    const dueWeak = all
      .filter((x) => x.isDue && x.isWeak)
      .sort((a, b) => b._weakness - a._weakness);

    const dueRegular = all
      .filter((x) => x.isDue && !x.isWeak)
      .sort((a, b) => toTimestamp(a.cardState.due) - toTimestamp(b.cardState.due));

    const weakNotDue = all
      .filter((x) => !x.isDue && x.isWeak)
      .sort((a, b) => b._weakness - a._weakness);

    // Pure SRS queue: only due or weak cards (never pulls unrelated unlearned/non-weak cards)
    const prioritized = [...dueWeak, ...dueRegular, ...weakNotDue];

    return prioritized.slice(0, maxItems).map(({ _order, _weakness, ...clean }) => clean);
  }

  const list = Array.isArray(deck[mode]) ? deck[mode] : [];
  const items = list.map((item, idx) => decorate(item, mode, idx));

  const due = items
    .filter((x) => x.isDue)
    .sort((a, b) => b._weakness - a._weakness || toTimestamp(a.cardState.due) - toTimestamp(b.cardState.due));

  const learning = items
    .filter((x) => !x.isDue && x.cardState.stage === 'learning')
    .sort((a, b) => a._order - b._order);

  const fresh = items
    .filter((x) => x.cardState.stage === 'new')
    .sort((a, b) => a._order - b._order);

  const futureReview = items
    .filter((x) => !x.isDue && x.cardState.stage === 'review')
    .sort((a, b) => toTimestamp(a.cardState.due) - toTimestamp(b.cardState.due));

  const active = [...due, ...learning, ...fresh];
  const selected = active.length > 0 ? active : futureReview;

  return selected
    .slice(0, maxItems)
    .map(({ _order, _weakness, ...clean }) => clean);
}

/**
 * Load stats from localStorage (with safe fallback in non-browser environments).
 * @returns {object}
 */
export function loadLocalStats() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.cards && typeof parsed.cards === 'object') {
          return {
            version: parsed.version || 1,
            updated_at: parsed.updated_at || null,
            cards: parsed.cards,
          };
        }
      }
    } else if (memoryFallback) {
      return JSON.parse(JSON.stringify(memoryFallback));
    }
  } catch {
    // Ignore corrupted storage and return clean stats
  }
  return createEmptyStats();
}

/**
 * Save stats to localStorage.
 * @param {object} stats
 * @returns {object} The saved stats object
 */
export function saveLocalStats(stats) {
  const normalized = {
    version: (stats && stats.version) || 1,
    updated_at: (stats && stats.updated_at) || new Date().toISOString(),
    cards: (stats && stats.cards) || {},
  };

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    } else {
      memoryFallback = JSON.parse(JSON.stringify(normalized));
    }
  } catch {
    // Ignore quota or privacy mode errors
  }

  return normalized;
}

/**
 * Merge local and remote stats per-card by latest `updated_at`,
 * breaking ties by higher `total_reviews` (and then higher `reps`).
 * Pure function: does not mutate inputs.
 *
 * @param {object|null|undefined} local
 * @param {object|null|undefined} remote
 * @returns {object}
 */
export function mergeStats(local, remote) {
  const localCards = (local && local.cards) || {};
  const remoteCards = (remote && remote.cards) || {};
  const allChars = new Set([...Object.keys(localCards), ...Object.keys(remoteCards)]);

  const mergedCards = {};
  let latestMs = Math.max(
    toTimestamp(local && local.updated_at),
    toTimestamp(remote && remote.updated_at)
  );

  for (const ch of allChars) {
    const a = localCards[ch];
    const b = remoteCards[ch];

    let chosen;
    if (a && !b) {
      chosen = a;
    } else if (!a && b) {
      chosen = b;
    } else {
      const aTime = toTimestamp(a.updated_at);
      const bTime = toTimestamp(b.updated_at);
      if (aTime !== bTime) {
        chosen = aTime > bTime ? a : b;
      } else {
        const aReviews = Number(a.total_reviews) || 0;
        const bReviews = Number(b.total_reviews) || 0;
        if (aReviews !== bReviews) {
          chosen = aReviews > bReviews ? a : b;
        } else {
          chosen = (Number(a.reps) || 0) >= (Number(b.reps) || 0) ? a : b;
        }
      }
    }

    mergedCards[ch] = { ...chosen };
    const chosenMs = toTimestamp(chosen.updated_at);
    if (chosenMs > latestMs) latestMs = chosenMs;
  }

  return {
    version: Math.max((local && local.version) || 1, (remote && remote.version) || 1),
    updated_at: latestMs > 0 ? new Date(latestMs).toISOString() : null,
    cards: mergedCards,
  };
}

/**
 * Compute per-deck and overall counts for the Home screen.
 *
 * @param {object} deck
 * @param {object} stats
 * @param {Date|string} [now]
 * @returns {{ hiragana: object, katakana: object, kanji: object, all: object }}
 */
export function getDeckCounts(deck, stats, now = new Date()) {
  const cardsMap = (stats && stats.cards) || {};
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = Number.isNaN(nowDate.getTime()) ? Date.now() : nowDate.getTime();

  const countCategory = (items) => {
    const list = Array.isArray(items) ? items : [];
    let learned = 0;
    let learning = 0;
    let newCount = 0;
    let due = 0;
    let weak = 0;

    for (const item of list) {
      const card = cardsMap[item.char];
      if (!card || card.stage === 'new') {
        newCount += 1;
        continue;
      }
      if (card.stage === 'review') learned += 1;
      else if (card.stage === 'learning') learning += 1;

      if (isCardDue(card, nowMs)) due += 1;
      if (isCardWeak(card)) weak += 1;
    }

    return {
      total: list.length,
      learned,
      learning,
      newCount,
      due,
      weak,
    };
  };

  const hiragana = countCategory(deck && deck.hiragana);
  const katakana = countCategory(deck && deck.katakana);
  const kanji = countCategory(deck && deck.kanji);

  const all = {
    total: hiragana.total + katakana.total + kanji.total,
    learned: hiragana.learned + katakana.learned + kanji.learned,
    learning: hiragana.learning + katakana.learning + kanji.learning,
    newCount: hiragana.newCount + katakana.newCount + kanji.newCount,
    due: hiragana.due + katakana.due + kanji.due,
    weak: hiragana.weak + katakana.weak + kanji.weak,
  };

  return { hiragana, katakana, kanji, all };
}
