/**
 * JP Write — Audio Playback Module
 * Plays pre-generated MP3 audio if available, otherwise falls back smoothly
 * to Web Speech API (`speechSynthesis`, `ja-JP` voice).
 */

let currentAudio = null;
let audioCacheVersion = '';

/**
 * Set a cache-busting version tag appended to relative MP3 URLs (`?v=...`).
 * Ensures updated audio files load synchronously with app/deck updates.
 * @param {string} version
 */
export function setAudioCacheVersion(version) {
  audioCacheVersion = version ? String(version).trim() : '';
}

function withCacheVersion(url) {
  if (!url || !audioCacheVersion) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}v=${encodeURIComponent(audioCacheVersion)}`;
}

/**
 * Stop any currently playing MP3 or TTS utterance.
 */
export function stopAudio() {
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {
      // Ignore audio cleanup errors
    }
    currentAudio = null;
  }

  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speechSynthesis errors
    }
  }
}

function pickJapaneseVoice(synth) {
  try {
    const voices = synth.getVoices ? synth.getVoices() : [];
    if (!voices || voices.length === 0) return null;
    return (
      voices.find((v) => v.lang && v.lang.toLowerCase() === 'ja-jp') ||
      voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('ja')) ||
      null
    );
  } catch {
    return null;
  }
}

function speakWithTts(text) {
  return new Promise((resolve) => {
    if (
      !text ||
      typeof window === 'undefined' ||
      !window.speechSynthesis ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      resolve(false);
      return;
    }

    try {
      const synth = window.speechSynthesis;
      synth.cancel();

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'ja-JP';
      utterance.rate = 0.9;

      const jaVoice = pickJapaneseVoice(synth);
      if (jaVoice) {
        utterance.voice = jaVoice;
      }

      utterance.onend = () => resolve(true);
      utterance.onerror = () => resolve(false);

      synth.speak(utterance);
    } catch {
      resolve(false);
    }
  });
}

function playAudioUrl(url) {
  return new Promise((resolve) => {
    if (!url || typeof Audio === 'undefined') {
      resolve(false);
      return;
    }

    try {
      const audio = new Audio(url);
      currentAudio = audio;
      let settled = false;

      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (!ok && currentAudio === audio) {
          currentAudio = null;
        }
        resolve(ok);
      };

      audio.addEventListener('error', () => finish(false), { once: true });
      audio.addEventListener(
        'ended',
        () => {
          if (currentAudio === audio) currentAudio = null;
        },
        { once: true }
      );

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.then === 'function') {
        playPromise.then(() => finish(true)).catch(() => finish(false));
      } else {
        finish(true);
      }
    } catch {
      resolve(false);
    }
  });
}

/**
 * Play audio for a deck item (hiragana, katakana, or kanji).
 * Attempts `item.audio` MP3 first; falls back to `speechSynthesis` (`ja-JP`)
 * speaking `item.example_jp || item.reading_kana || item.char`.
 *
 * @param {object|string} item
 * @returns {Promise<boolean>}
 */
export async function playCharAudio(item) {
  if (!item) return false;
  stopAudio();

  if (typeof item === 'string') {
    return speakWithTts(item);
  }

  if (item.audio) {
    const played = await playAudioUrl(withCacheVersion(item.audio));
    if (played) return true;
  }

  const fallbackText = item.example_jp || item.reading_kana || item.char || '';
  return speakWithTts(fallbackText);
}
