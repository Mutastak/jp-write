/**
 * JP Write — GitHub Contents API Sync
 * Reads and writes `data/stats.json` directly to the user's GitHub repo
 * using a Fine-grained Personal Access Token stored only in localStorage.
 */

import { mergeStats, saveLocalStats } from './srs.js';

const SYNC_CONFIG_KEY = 'jp_write_sync_config_v1';
const STATS_FILE_PATH = 'data/stats.json';
const GITHUB_API_BASE = 'https://api.github.com';

let memoryConfigFallback = null;

function encodeUtf8Base64(str) {
  if (typeof TextEncoder !== 'undefined' && typeof btoa === 'function') {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64');
  }
  throw new Error('Base64 encoding is not supported in this environment');
}

function decodeUtf8Base64(base64) {
  const cleaned = String(base64 || '').replace(/\s+/g, '');
  if (typeof TextDecoder !== 'undefined' && typeof atob === 'function') {
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(cleaned, 'base64').toString('utf8');
  }
  throw new Error('Base64 decoding is not supported in this environment');
}

/**
 * Load GitHub sync config from localStorage.
 * @returns {{ owner: string, repo: string, branch: string, token: string }}
 */
export function loadSyncConfig() {
  const defaults = { owner: '', repo: '', branch: 'main', token: '' };
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SYNC_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            owner: String(parsed.owner || '').trim(),
            repo: String(parsed.repo || '').trim(),
            branch: String(parsed.branch || 'main').trim() || 'main',
            token: String(parsed.token || '').trim(),
          };
        }
      }
    } else if (memoryConfigFallback) {
      return { ...defaults, ...memoryConfigFallback };
    }
  } catch {
    // Ignore malformed config
  }
  return defaults;
}

/**
 * Save GitHub sync config to localStorage.
 * @param {{ owner?: string, repo?: string, branch?: string, token?: string }} config
 * @returns {{ owner: string, repo: string, branch: string, token: string }}
 */
export function saveSyncConfig({ owner = '', repo = '', branch = 'main', token = '' } = {}) {
  const normalized = {
    owner: String(owner || '').trim(),
    repo: String(repo || '').trim(),
    branch: String(branch || 'main').trim() || 'main',
    token: String(token || '').trim(),
  };

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(normalized));
    } else {
      memoryConfigFallback = { ...normalized };
    }
  } catch {
    // Ignore storage errors
  }

  return normalized;
}

/**
 * Returns true if minimum required sync fields (owner, repo, token) are present.
 * @param {{ owner?: string, repo?: string, token?: string }} [config]
 * @returns {boolean}
 */
export function isSyncConfigured(config) {
  const cfg = config || loadSyncConfig();
  return Boolean(cfg.owner && cfg.repo && cfg.token);
}

/**
 * Sync local stats with `data/stats.json` on GitHub via Contents API.
 * 1. GET remote `data/stats.json` (handles 404 by creating the file).
 * 2. Merge local and remote via `mergeStats`.
 * 3. PUT merged JSON back with SHA.
 *
 * @param {object} localStats
 * @param {{ owner?: string, repo?: string, branch?: string, token?: string }} [configOverride]
 * @returns {Promise<{ ok: boolean, stats: object, message: string }>}
 */
export async function syncWithGitHub(localStats, configOverride) {
  const cfg = configOverride
    ? {
        owner: String(configOverride.owner || '').trim(),
        repo: String(configOverride.repo || '').trim(),
        branch: String(configOverride.branch || 'main').trim() || 'main',
        token: String(configOverride.token || '').trim(),
      }
    : loadSyncConfig();

  if (!cfg.owner || !cfg.repo || !cfg.token) {
    return {
      ok: false,
      stats: localStats,
      message: 'Налаштуйте GitHub Sync (owner, repo та token)',
    };
  }

  const baseHeaders = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${cfg.token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  const encodedOwner = encodeURIComponent(cfg.owner);
  const encodedRepo = encodeURIComponent(cfg.repo);
  const encodedBranch = encodeURIComponent(cfg.branch);
  const contentsUrl = `${GITHUB_API_BASE}/repos/${encodedOwner}/${encodedRepo}/contents/${STATS_FILE_PATH}`;

  let remoteStats = null;
  let remoteSha = null;

  try {
    const getRes = await fetch(`${contentsUrl}?ref=${encodedBranch}`, {
      method: 'GET',
      headers: baseHeaders,
      cache: 'no-store',
    });

    if (getRes.status === 200) {
      const data = await getRes.json();
      remoteSha = data.sha || null;
      if (data.content) {
        const decoded = decodeUtf8Base64(data.content);
        remoteStats = JSON.parse(decoded);
      }
    } else if (getRes.status === 404) {
      remoteStats = null;
      remoteSha = null;
    } else if (getRes.status === 401 || getRes.status === 403) {
      return {
        ok: false,
        stats: localStats,
        message: 'Помилка доступу GitHub (перевірте токен і права Contents: Read and write)',
      };
    } else {
      const errText = await getRes.text().catch(() => '');
      return {
        ok: false,
        stats: localStats,
        message: `Помилка читання GitHub (${getRes.status})${errText ? ': ' + errText.slice(0, 120) : ''}`,
      };
    }

    const merged = mergeStats(localStats, remoteStats);

    // Skip redundant PUT commit when remote already exists and card data is identical
    const canonicalCards = (obj) => {
      const cards = (obj && obj.cards) || {};
      const sorted = {};
      for (const key of Object.keys(cards).sort()) {
        sorted[key] = cards[key];
      }
      return JSON.stringify(sorted);
    };

    if (remoteSha && remoteStats && canonicalCards(merged) === canonicalCards(remoteStats)) {
      saveLocalStats(merged);
      return {
        ok: true,
        stats: merged,
        message: 'Вже синхронізовано з GitHub',
      };
    }

    merged.updated_at = new Date().toISOString();

    const jsonString = `${JSON.stringify(merged, null, 2)}\n`;
    const putBody = {
      message: remoteSha
        ? 'chore(jp-write): sync writing stats'
        : 'chore(jp-write): initialize writing stats',
      content: encodeUtf8Base64(jsonString),
      branch: cfg.branch,
    };
    if (remoteSha) {
      putBody.sha = remoteSha;
    }

    const putRes = await fetch(contentsUrl, {
      method: 'PUT',
      headers: {
        ...baseHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(putBody),
    });

    if (putRes.status === 200 || putRes.status === 201) {
      saveLocalStats(merged);
      return {
        ok: true,
        stats: merged,
        message: 'Синхронізовано з GitHub',
      };
    }

    if (putRes.status === 409) {
      return {
        ok: false,
        stats: merged,
        message: 'Конфлікт версій на GitHub — спробуйте синхронізувати ще раз',
      };
    }

    if (putRes.status === 401 || putRes.status === 403) {
      return {
        ok: false,
        stats: merged,
        message: 'Немає прав на запис у репозиторій (потрібно Contents: Read and write)',
      };
    }

    const errText = await putRes.text().catch(() => '');
    return {
      ok: false,
      stats: merged,
      message: `Помилка запису GitHub (${putRes.status})${errText ? ': ' + errText.slice(0, 120) : ''}`,
    };
  } catch (err) {
    return {
      ok: false,
      stats: localStats,
      message: `Немає зв'язку з GitHub: ${err && err.message ? err.message : 'мережева помилка'}`,
    };
  }
}
