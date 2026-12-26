/**
 * uiController.js
 * Utilidades visuales compartidas entre index.html, tracker.html, guia.html y postales.html.
 * Usa exclusivamente iconos y vectores SVG reales descargados en assets/svg/.
 */

import { friendlyStopName } from './routeManager.js';

export const fmtInt = new Intl.NumberFormat('en-US');
export const fmtKm = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

const ICON_MAP = {
  globe: './assets/svg/icons/globe.svg',
  home: './assets/svg/icons/home.svg',
  book: './assets/svg/icons/book.svg',
  postcard: './assets/svg/icons/postcard.svg',
  island: './assets/svg/icons/island.svg',
  sun: './assets/svg/icons/sun.svg',
  blossom: './assets/svg/icons/blossom.svg',
  castle: './assets/svg/icons/castle.svg',
  'ferris-wheel': './assets/svg/icons/ferris-wheel.svg',
  'statue-of-liberty': './assets/svg/icons/statue-of-liberty.svg',
  'tokyo-tower': './assets/svg/icons/tokyo-tower.svg',
  'palm-tree': './assets/svg/icons/palm-tree.svg',
  camel: './assets/svg/icons/camel.svg',
  cactus: './assets/svg/icons/cactus.svg',
  city: './assets/svg/icons/city.svg',
  pin: './assets/svg/icons/pin.svg',
  egg: './assets/svg/icons/egg-counter.svg',
  carrot: './assets/svg/icons/carrot.svg'
};

export function getIconImg(name, alt = '') {
  const src = ICON_MAP[name] || ICON_MAP.pin;
  return `<img src="${src}" alt="${escapeHtml(alt)}" loading="lazy" />`;
}

export function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function pickCityBadgeSrc(stop) {
  const city = String(stop?.city || '').toLowerCase();
  const reg = String(stop?.region || '').toLowerCase();
  if (city.includes('tokyo')) return './assets/svg/icons/tokyo-tower.svg';
  if (city.includes('new york')) return './assets/svg/icons/statue-of-liberty.svg';
  if (city.includes('madrid')) return './assets/svg/icons/castle.svg';
  if (city.includes('london') && stop?.countrycode?.startsWith('gb')) return './assets/svg/icons/ferris-wheel.svg';
  if (city.includes('cairo')) return './assets/svg/icons/camel.svg';
  if (city.includes('mexico')) return './assets/svg/icons/cactus.svg';
  if (city.includes('rio') || city.includes('sydney')) return './assets/svg/icons/palm-tree.svg';
  if (city.includes('hanga') || reg.includes('easter island') || city.includes('workshop')) return './assets/svg/moai.svg';
  if (city.includes('kiribati') || stop?.countrycode === 'ki') return './assets/svg/icons/sun.svg';
  return './assets/svg/icons/city.svg';
}

/** Composición limpia para Polaroids y tarjetas usando los SVGs reales descargados (sin paths dibujados a mano). */
export function buildCityArtSVG(stop) {
  const seed = hashString(`${stop?.city || 'easter'}-${stop?.countrycode || 'zz'}`);
  const gradients = [
    'linear-gradient(155deg, #29b6f6 0%, #80deea 58%, #aed581 100%)',
    'linear-gradient(155deg, #7e57c2 0%, #9575cd 55%, #b39ddb 100%)',
    'linear-gradient(155deg, #ff6fa3 0%, #ffb74d 62%, #ffe082 100%)',
    'linear-gradient(155deg, #26a69a 0%, #4dd0e1 58%, #c5e1a5 100%)',
    'linear-gradient(155deg, #42a5f5 0%, #81d4fa 60%, #dce775 100%)'
  ];
  const bg = gradients[seed % gradients.length];
  const emblemSrc = pickCityBadgeSrc(stop);

  return `
    <div class="city-art-backdrop" style="background:${bg}">
      <img class="city-art-cloud" src="./assets/svg/cloud.svg" alt="" aria-hidden="true" />
      <img class="city-art-main" src="${emblemSrc}" alt="" aria-hidden="true" />
      <img class="city-art-egg" src="./assets/svg/egg-striped.svg" alt="" aria-hidden="true" />
    </div>
  `;
}

/** Authentic Google Santa Tracker curved ticket flourish cap (from santa-countdown.js). */
export function ticketFlourishSVG(side) {
  const d =
    'M11,0 C9.189,0.133 7.512,0.599 6.238,1.997 C3.689,4.194 4.091,7.855 4.427,10.784 C4.561,12.248 4.695,13.779 4.628,15.443 C4.561,19.371 2.817,21.501 0,22.033 C2.817,22.566 4.561,24.696 4.628,28.623 C4.695,30.287 4.561,31.818 4.427,33.216 C4.091,36.145 3.756,39.806 6.238,42.003 C7.512,43.401 9.189,43.933 11,44 L11,0 Z';
  if (side === 'left') {
    return `<svg class="ticket-flourish is-left" viewBox="0 0 11 44" preserveAspectRatio="none" aria-hidden="true"><path d="${d}"/></svg>`;
  }
  return `<svg class="ticket-flourish is-right" viewBox="0 0 11 44" preserveAspectRatio="none" aria-hidden="true"><g transform="translate(5.5, 22) scale(-1, 1) translate(-5.5, -22)"><path d="${d}"/></g></svg>`;
}

/**
 * Renders and updates the authentic scalloped Santa Tracker countdown ticket,
 * rolling ONLY the digits that changed on each tick (counter-step-active / prev).
 */
export function updateRollingTicket(hostEl, parts, { purple = false } = {}) {
  if (!hostEl || !parts) return;
  const pad = (v) => String(v).padStart(2, '0');
  const values = {
    days: String(parts.days),
    hours: pad(parts.hours),
    minutes: pad(parts.minutes),
    seconds: pad(parts.seconds)
  };
  const labels = {
    days: 'DAYS',
    hours: 'HRS',
    minutes: 'MIN',
    seconds: 'SEC'
  };

  let ticket = hostEl.querySelector('.st-ticket-countdown');
  if (!ticket) {
    hostEl.innerHTML = `
      <div class="st-ticket-countdown${purple ? ' is-purple' : ''}">
        ${ticketFlourishSVG('left')}
        <div class="ticket-body">
          ${Object.keys(values)
            .map(
              (key) => `
            <div class="ticket-cell${key === 'days' ? ' is-days' : ''}" data-unit="${key}">
              <div class="ticket-num-stage">
                <span class="ticket-num tabular-nums">${values[key]}</span>
              </div>
              <span class="ticket-unit">${labels[key]}</span>
            </div>
          `
            )
            .join('')}
        </div>
        ${ticketFlourishSVG('right')}
      </div>
    `;
    hostEl._prevValues = { ...values };
    return;
  }

  const prev = hostEl._prevValues || {};
  for (const key of Object.keys(values)) {
    const nextVal = values[key];
    if (prev[key] === nextVal) continue;

    const stage = ticket.querySelector(`.ticket-cell[data-unit="${key}"] .ticket-num-stage`);
    if (!stage) continue;

    const oldSpan = stage.querySelector('.ticket-num:last-child');
    if (oldSpan) {
      oldSpan.classList.remove('is-rolling-in');
      oldSpan.classList.add('is-rolling-out');
      setTimeout(() => oldSpan.remove(), 540);
    }

    const nextSpan = document.createElement('span');
    nextSpan.className = 'ticket-num tabular-nums is-rolling-in';
    nextSpan.textContent = nextVal;
    stage.appendChild(nextSpan);
  }
  hostEl._prevValues = { ...values };
}

export function translateWeather(summary) {
  if (!summary) return 'Clear';
  const low = summary.toLowerCase();
  if (low.includes('very cold')) return 'Crisp spring breeze';
  if (low.includes('clear')) return 'Clear';
  return summary;
}

export function formatLocalCityTime(timezone) {
  if (!timezone) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date());
  } catch {
    return '—';
  }
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export function renderCountdownCells(parts) {
  const pad = (v) => String(v).padStart(2, '0');
  return `
    <div class="countdown-cell"><span class="countdown-num tabular-nums">${parts.days}</span><span class="countdown-unit">DAYS</span></div>
    <div class="countdown-cell"><span class="countdown-num tabular-nums">${pad(parts.hours)}</span><span class="countdown-unit">HRS</span></div>
    <div class="countdown-cell"><span class="countdown-num tabular-nums">${pad(parts.minutes)}</span><span class="countdown-unit">MIN</span></div>
    <div class="countdown-cell"><span class="countdown-num tabular-nums">${pad(parts.seconds)}</span><span class="countdown-unit">SEC</span></div>
  `;
}

/** Populates the purple navigation drawer with real SVG icons (no postcards page). */
export function populateMenuDrawer(gridEl, landmarks = [], onSelectLandmark = null) {
  if (!gridEl) return;

  const navCards = [
    { href: './tracker.html', title: 'Track Live', sub: 'Real-time world map', color: '#f50057', wide: true, img: './assets/svg/bunny.svg' },
    { href: './index.html', title: 'Easter Village', sub: 'Home page', color: '#00cc81', icon: 'home' }
  ];

  const html = [];
  for (const card of navCards) {
    const media = card.img ? `<img src="${card.img}" alt="" />` : getIconImg(card.icon);
    html.push(`
      <a class="menu-card ${card.wide ? 'menu-card-wide' : ''}" href="${card.href}" style="background:${card.color}">
        <span class="menu-card-icon">${media}</span>
        <span class="menu-card-label">${escapeHtml(card.title)}</span>
        <span class="menu-card-sub">${escapeHtml(card.sub)}</span>
      </a>
    `);
  }

  for (const lm of landmarks.slice(0, 9)) {
    const href = `./tracker.html?city=${encodeURIComponent(lm.key)}`;
    html.push(`
      <a class="menu-card" href="${href}" data-landmark-key="${escapeHtml(lm.key)}" style="background:${lm.color}">
        <span class="menu-card-icon">${getIconImg(lm.iconKey)}</span>
        <span class="menu-card-label">${escapeHtml(lm.label)}</span>
        <span class="menu-card-sub">${escapeHtml(lm.continent)}</span>
      </a>
    `);
  }

  gridEl.innerHTML = html.join('');

  if (onSelectLandmark) {
    gridEl.querySelectorAll('[data-landmark-key]').forEach((link) => {
      link.addEventListener('click', (e) => {
        const key = link.getAttribute('data-landmark-key');
        const found = landmarks.find((l) => l.key === key);
        if (found) {
          e.preventDefault();
          onSelectLandmark(found);
        }
      });
    });
  }
}

export function initSharedChrome(audio) {
  const btnMenu = document.getElementById('btn-menu');
  const btnCloseMenu = document.getElementById('btn-close-menu');
  const menuDrawer = document.getElementById('menu-drawer');
  const btnSfx = document.getElementById('btn-sfx');
  const iconSfx = document.getElementById('icon-sfx');
  const btnMusic = document.getElementById('btn-music');

  // Sync persisted SFX & Music UI states immediately on page load
  if (btnSfx) {
    btnSfx.classList.toggle('is-muted', audio.sfxMuted);
    btnSfx.setAttribute('aria-pressed', String(audio.sfxMuted));
  }
  if (iconSfx) {
    iconSfx.src = audio.sfxMuted ? './assets/svg/icons/sound-off.svg' : './assets/svg/icons/sound-on.svg';
  }

  const syncMusicBtn = (playing) => {
    if (!btnMusic) return;
    btnMusic.classList.toggle('is-playing', playing);
    btnMusic.classList.toggle('is-muted', audio.musicMuted);
    btnMusic.setAttribute('aria-pressed', String(playing));
  };

  // Auto-start / resume Easter GST Remix (Logise).mp3 from saved localStorage position
  audio.autoResume(syncMusicBtn);

  // Save exact timestamp right before following any internal link
  document.addEventListener(
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      const link = e.target.closest('a[href]');
      if (link) {
        audio.saveMusicPosition();
      }
      if (e.target.closest('a.hero-play-btn, a.featured-card-btn, a.menu-card')) {
        audio.playSfx('click');
      }
    },
    true
  );

  document.addEventListener(
    'pointerenter',
    (e) => {
      if (e.target instanceof Element && e.target.closest('button, a.menu-card, a.hero-play-btn')) {
        audio.playSfx('hover');
      }
    },
    true
  );

  const openMenu = () => {
    if (!menuDrawer) return;
    menuDrawer.classList.remove('is-hidden');
    btnMenu?.setAttribute('aria-expanded', 'true');
  };
  const closeMenu = () => {
    if (!menuDrawer) return;
    menuDrawer.classList.add('is-hidden');
    btnMenu?.setAttribute('aria-expanded', 'false');
  };

  btnMenu?.addEventListener('click', () => {
    audio.playSfx('click');
    if (menuDrawer?.classList.contains('is-hidden')) openMenu();
    else closeMenu();
  });

  btnCloseMenu?.addEventListener('click', () => {
    audio.playSfx('click');
    closeMenu();
  });

  btnSfx?.addEventListener('click', () => {
    const muted = audio.toggleSfx();
    btnSfx.classList.toggle('is-muted', muted);
    btnSfx.setAttribute('aria-pressed', String(muted));
    if (iconSfx) {
      iconSfx.src = muted ? './assets/svg/icons/sound-off.svg' : './assets/svg/icons/sound-on.svg';
    }
  });

  btnMusic?.addEventListener('click', async () => {
    audio.playSfx('click');
    const playing = await audio.toggleMusic();
    syncMusicBtn(playing);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });

  return { openMenu, closeMenu };
}

export function renderCityDrawerContent(titleEl, stripEl, stop, _nextStop, phase, photos = []) {
  if (!stop || !stripEl || !titleEl) return;

  const cityTitle = friendlyStopName(stop.city);
  const region = phase === 'prelaunch' ? 'Easter Village' : stop.region || 'Easter Island, Chile';
  titleEl.textContent = `${cityTitle}${region ? `, ${region}` : ''}`;

  const tiles = [];
  for (let i = 0; i < 4; i += 1) {
    const p = photos[i];
    if (p?.url) {
      const label = escapeHtml(p.city ? `${p.city}${p.region ? `, ${p.region}` : ''}` : cityTitle);
      tiles.push(
        `<div class="drawer-photo-tile" title="${label}"><img src="${escapeHtml(p.url)}" referrerpolicy="no-referrer" alt="${label}" /></div>`
      );
    } else {
      tiles.push(`<div class="drawer-photo-tile">${buildCityArtSVG(stop)}</div>`);
    }
  }
  stripEl.innerHTML = tiles.join('');
}
