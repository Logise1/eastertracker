/**
 * audioManager.js
 * Continuous looping playback of Easter GST Remix (Logise).mp3 across pages,
 * persisting playback timestamp and mute states in localStorage via HTMLAudioElement.
 */

const MUSIC_URL = './assets/audio/Easter%20GST%20Remix%20(Logise).mp3';

const STORAGE_KEYS = {
  musicTime: 'et_music_time',
  musicMuted: 'et_music_muted',
  sfxMuted: 'et_sfx_muted'
};

const SFX_CONFIG = {
  click: { url: './assets/audio/sfx/click.wav', volume: 0.4, poolSize: 3 },
  hover: { url: './assets/audio/sfx/hover.wav', volume: 0.14, poolSize: 3 },
  arrive: { url: './assets/audio/sfx/arrive.wav', volume: 0.45, poolSize: 2 }
};

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export class AudioManager {
  constructor() {
    this.sfxMuted = readStorage(STORAGE_KEYS.sfxMuted) === '1';
    // Loop music enabled across the whole site unless explicitly muted by the user
    this.musicMuted = readStorage(STORAGE_KEYS.musicMuted) === '1';
    this.musicStarted = false;
    this.lastHoverAt = 0;
    this.lastSavedTimeAt = 0;

    this.music = new Audio(MUSIC_URL);
    this.music.loop = true;
    this.music.preload = 'auto';
    this.music.volume = 0.42;

    this.#restoreSavedPosition();
    this.#bindPersistenceEvents();

    this.pools = {};
    this.poolCursor = {};

    for (const [name, cfg] of Object.entries(SFX_CONFIG)) {
      this.pools[name] = [];
      this.poolCursor[name] = 0;
      for (let i = 0; i < cfg.poolSize; i += 1) {
        const el = new Audio(cfg.url);
        el.preload = 'auto';
        el.volume = cfg.volume;
        this.pools[name].push(el);
      }
    }
  }

  #restoreSavedPosition() {
    const saved = parseFloat(readStorage(STORAGE_KEYS.musicTime) || '0');
    if (!Number.isFinite(saved) || saved <= 0) return;

    const applyTime = () => {
      try {
        if (Number.isFinite(this.music.duration) && this.music.duration > 0) {
          this.music.currentTime = saved % this.music.duration;
        } else {
          this.music.currentTime = saved;
        }
      } catch {
        // Ignore seek errors before metadata is ready
      }
    };

    if (this.music.readyState >= 1) {
      applyTime();
    } else {
      this.music.addEventListener('loadedmetadata', applyTime, { once: true });
    }
  }

  saveMusicPosition() {
    if (!this.music) return;
    const t = this.music.currentTime;
    if (Number.isFinite(t) && t >= 0) {
      writeStorage(STORAGE_KEYS.musicTime, t.toFixed(3));
    }
  }

  #bindPersistenceEvents() {
    this.music.addEventListener('timeupdate', () => {
      const now = performance.now();
      if (now - this.lastSavedTimeAt > 400) {
        this.lastSavedTimeAt = now;
        this.saveMusicPosition();
      }
    });

    const flush = () => this.saveMusicPosition();
    window.addEventListener('pagehide', flush);
    window.addEventListener('beforeunload', flush);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flush();
    });
  }

  /** Tries to start/resume background music immediately (or on first gesture if browser blocks autoplay). */
  async autoResume(onStateChange) {
    if (this.musicMuted) {
      onStateChange?.(false);
      return false;
    }
    const ok = await this.startMusic();
    onStateChange?.(ok);
    if (!ok) {
      const unlock = async () => {
        if (this.musicMuted) return;
        const started = await this.startMusic();
        if (started) {
          onStateChange?.(true);
          document.removeEventListener('pointerdown', unlock, true);
          document.removeEventListener('keydown', unlock, true);
        }
      };
      document.addEventListener('pointerdown', unlock, true);
      document.addEventListener('keydown', unlock, true);
    }
    return ok;
  }

  async startMusic() {
    this.musicMuted = false;
    writeStorage(STORAGE_KEYS.musicMuted, '0');
    try {
      this.music.volume = 0.42;
      await this.music.play();
      this.musicStarted = true;
      return !this.music.paused;
    } catch {
      return false;
    }
  }

  async toggleMusic() {
    if (this.music.paused || this.musicMuted) {
      return this.startMusic();
    }
    this.saveMusicPosition();
    this.music.pause();
    this.musicMuted = true;
    writeStorage(STORAGE_KEYS.musicMuted, '1');
    return false;
  }

  isMusicPlaying() {
    return !this.music.paused && !this.musicMuted;
  }

  toggleSfx() {
    this.sfxMuted = !this.sfxMuted;
    writeStorage(STORAGE_KEYS.sfxMuted, this.sfxMuted ? '1' : '0');
    if (!this.sfxMuted) {
      this.playSfx('click');
    }
    return this.sfxMuted;
  }

  playSfx(name) {
    if (this.sfxMuted) return;
    const pool = this.pools[name];
    if (!pool || pool.length === 0) return;

    if (name === 'hover') {
      const now = performance.now();
      if (now - this.lastHoverAt < 90) return;
      this.lastHoverAt = now;
    }

    const idx = this.poolCursor[name] % pool.length;
    this.poolCursor[name] = idx + 1;
    const audio = pool[idx];
    try {
      audio.currentTime = 0;
      audio.volume = SFX_CONFIG[name].volume;
      const promise = audio.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(() => {});
      }
    } catch {
      // Safe fallback before interaction
    }
  }
}
