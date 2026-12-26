/**
 * trackerPage.js
 * Strict real-time tracker controller for tracker.html.
 */

import { AudioManager } from './audioManager.js';
import { LottieManager } from './lottieManager.js';
import { RouteManager, friendlyStopName } from './routeManager.js';
import { MapController } from './mapController.js';
import {
  buildCityArtSVG,
  fmtInt,
  fmtKm,
  formatDuration,
  initSharedChrome,
  populateMenuDrawer,
  renderCityDrawerContent,
  updateRollingTicket
} from './uiController.js';

document.addEventListener('DOMContentLoaded', async () => {
  const audio = new AudioManager();
  const lottie = new LottieManager();
  const route = new RouteManager();

  const el = {
    loader: document.getElementById('loader-screen'),
    menuGrid: document.getElementById('menu-cards-grid'),
    mapCountdown: document.getElementById('map-countdown'),
    btnFullscreen: document.getElementById('btn-fullscreen'),
    btnRecenter: document.getElementById('btn-recenter'),
    btnZoomIn: document.getElementById('btn-zoom-in'),
    btnZoomOut: document.getElementById('btn-zoom-out'),
    statDistance: document.getElementById('stat-distance'),
    statEggs: document.getElementById('stat-eggs'),
    statStopLabel: document.querySelector('.stats-bottom .stat-sub:first-child .stat-label-sm'),
    statCurrentStop: document.getElementById('stat-current-stop'),
    statDepartingLabel: document.getElementById('stat-departing-label'),
    statDeparting: document.getElementById('stat-departing'),
    cityDeckBtn: document.getElementById('city-card-deck'),
    cityDrawer: document.getElementById('city-drawer'),
    drawerTitle: document.getElementById('drawer-city-title'),
    drawerStrip: document.getElementById('city-drawer-strip'),
    btnCloseDrawer: document.getElementById('btn-close-drawer')
  };

  const chrome = initSharedChrome(audio);
  lottie.initLoader(document.getElementById('lottie-loader'));

  let lastCardKey = '';
  let stackInitialized = false;

  const createPolaroidEl = (stop, photoUrl, depth = 0, animateIn = false) => {
    const card = document.createElement('span');
    card.className = `polaroid-card${animateIn ? ' is-entering' : ''}`;
    card.setAttribute('data-depth', String(depth));

    const art = document.createElement('span');
    art.className = 'city-card-art';
    art.setAttribute('aria-hidden', 'true');
    if (photoUrl) {
      const img = document.createElement('img');
      img.className = 'city-card-photo';
      img.src = photoUrl;
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      img.addEventListener('error', () => {
        art.innerHTML = buildCityArtSVG(stop);
      }, { once: true });
      art.appendChild(img);
    } else {
      art.innerHTML = buildCityArtSVG(stop);
    }

    const scrim = document.createElement('span');
    scrim.className = 'city-card-scrim';
    scrim.setAttribute('aria-hidden', 'true');

    const copy = document.createElement('span');
    copy.className = 'city-card-text';
    const nameEl = document.createElement('strong');
    nameEl.className = 'city-card-name font-display';
    nameEl.textContent = friendlyStopName(stop.city);
    const regionEl = document.createElement('span');
    regionEl.className = 'city-card-region';
    regionEl.textContent = stop.region || 'Easter Island, Chile';
    copy.append(nameEl, regionEl);

    card.append(art, scrim, copy);
    return card;
  };

  const pushPolaroidToStack = (stop, nearestPhotos) => {
    if (!el.cityDeckBtn || !stop) return;
    const frontUrl = nearestPhotos[0]?.url || '';

    if (!stackInitialized) {
      stackInitialized = true;
      el.cityDeckBtn.innerHTML = '';
      // Seed 3 background cards first so the pile looks rich right away
      for (let d = 3; d >= 1; d -= 1) {
        const bgPhoto = nearestPhotos[d];
        const bgStop = bgPhoto ? { city: bgPhoto.city, region: bgPhoto.region } : stop;
        el.cityDeckBtn.appendChild(createPolaroidEl(bgStop, bgPhoto?.url || '', d, false));
      }
      el.cityDeckBtn.appendChild(createPolaroidEl(stop, frontUrl, 0, false));
      return;
    }

    // Shift existing cards back one depth slot and fade out the oldest
    const existing = Array.from(el.cityDeckBtn.querySelectorAll('.polaroid-card:not(.is-exiting)'));
    existing.forEach((card) => {
      const currDepth = parseInt(card.getAttribute('data-depth') || '0', 10);
      const nextDepth = currDepth + 1;
      if (nextDepth > 3) {
        card.classList.add('is-exiting');
        card.addEventListener('transitionend', () => card.remove(), { once: true });
        setTimeout(() => card.remove(), 650);
      } else {
        card.setAttribute('data-depth', String(nextDepth));
      }
    });

    // Slide the new photo UP from below the bottom of the screen onto the top of the stack
    const nextCard = createPolaroidEl(stop, frontUrl, 0, true);
    el.cityDeckBtn.appendChild(nextCard);
    void nextCard.offsetWidth;
    requestAnimationFrame(() => {
      nextCard.classList.remove('is-entering');
    });
  };

  const openDrawerForStop = (stop, nextStop, phase) => {
    const photos = route.getNearestPhotos(stop.lat, stop.lng, 4);
    renderCityDrawerContent(el.drawerTitle, el.drawerStrip, stop, nextStop, phase, photos);
    el.cityDrawer.classList.remove('is-hidden');
    el.cityDeckBtn?.setAttribute('aria-expanded', 'true');
  };

  const closeDrawer = () => {
    el.cityDrawer.classList.add('is-hidden');
    el.cityDeckBtn?.setAttribute('aria-expanded', 'false');
  };

  const map = new MapController('map-container', {
    onStopSelect: (stop, idx) => {
      audio.playSfx('click');
      const next = route.routeStops[idx + 1] || null;
      openDrawerForStop(stop, next, route.isStopVisited(idx) ? 'live' : 'waiting');
    },
    onFollowChange: (isFollowing) => {
      if (el.btnRecenter) {
        el.btnRecenter.classList.toggle('is-hidden', isFollowing);
      }
    }
  });

  try {
    await route.load();
    const initialState = route.getLiveState();

    map.init(initialState);
    lottie.initConfetti(document.getElementById('confetti-overlay'));

    populateMenuDrawer(el.menuGrid, route.landmarks, (lm) => {
      audio.playSfx('click');
      chrome.closeMenu();
      map.focusLocation(lm.stop.lat, lm.stop.lng, 6);
      openDrawerForStop(lm.stop, route.routeStops[lm.routeIndex + 1] || null, route.isStopVisited(lm.routeIndex) ? 'live' : 'waiting');
    });

    const updateCountdown = () => {
      if (!el.mapCountdown) return;
      if (route.shouldShowCountdown()) {
        el.mapCountdown.classList.remove('is-hidden');
        updateRollingTicket(el.mapCountdown, route.getCountdownParts(), { purple: true });
      } else {
        el.mapCountdown.classList.add('is-hidden');
      }
    };

    const renderState = (state) => {
      if (!state) return;

      el.statDistance.textContent = `${fmtKm.format(state.distanceKm)} km`;
      el.statEggs.textContent = fmtInt.format(state.eggs);

      if (state.phase === 'completed') {
        if (el.statStopLabel) el.statStopLabel.textContent = 'CURRENT STOP';
        el.statCurrentStop.textContent = friendlyStopName(state.current.city);
        el.statDepartingLabel.textContent = 'STATUS';
        el.statDeparting.textContent = 'Finished';
      } else if (state.phase === 'prelaunch') {
        if (el.statStopLabel) el.statStopLabel.textContent = 'CURRENT STOP';
        el.statCurrentStop.textContent = friendlyStopName(state.current.city);
        el.statDepartingLabel.textContent = 'DEPARTS IN';
        el.statDeparting.textContent = formatDuration(state.departingInSec);
      } else if (state.phase === 'waiting') {
        const cd = route.getCountdownParts();
        if (el.statStopLabel) el.statStopLabel.textContent = 'CURRENT STOP';
        el.statCurrentStop.textContent = friendlyStopName(state.current.city);
        el.statDepartingLabel.textContent = 'NEXT DEPARTURE';
        el.statDeparting.textContent = cd.days > 0 ? `${cd.days} d` : formatDuration(state.departingInSec);
      } else if (state.isFlying && state.next) {
        if (el.statStopLabel) el.statStopLabel.textContent = 'NEXT STOP';
        el.statCurrentStop.textContent = friendlyStopName(state.next.city);
        el.statDepartingLabel.textContent = 'ARRIVING IN';
        el.statDeparting.textContent = formatDuration(state.departingInSec);
      } else {
        if (el.statStopLabel) el.statStopLabel.textContent = 'CURRENT STOP';
        el.statCurrentStop.textContent = friendlyStopName(state.current.city);
        el.statDepartingLabel.textContent = 'DEPARTING IN';
        el.statDeparting.textContent = formatDuration(state.departingInSec);
      }

      const activeStop = state.isFlying && state.next ? state.next : state.current;
      const cardKey = `${state.phase}-${activeStop.city}-${activeStop.lat.toFixed(2)}`;
      if (cardKey !== lastCardKey && el.cityDeckBtn) {
        lastCardKey = cardKey;
        const nearestPhotos = route.getNearestPhotos(activeStop.lat, activeStop.lng, 4);
        pushPolaroidToStack(activeStop, nearestPhotos);
      }
    };

    el.btnFullscreen?.addEventListener('click', () => {
      audio.playSfx('click');
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });
    el.btnRecenter?.addEventListener('click', () => {
      audio.playSfx('click');
      map.recenter(route.getLiveState());
    });
    el.btnZoomIn?.addEventListener('click', () => {
      audio.playSfx('click');
      map.zoomIn();
    });
    el.btnZoomOut?.addEventListener('click', () => {
      audio.playSfx('click');
      map.zoomOut();
    });
    el.cityDeckBtn?.addEventListener('click', () => {
      audio.playSfx('click');
      if (!el.cityDrawer.classList.contains('is-hidden')) {
        closeDrawer();
      } else {
        const st = route.getLiveState();
        if (st) {
          const activeStop = st.isFlying && st.next ? st.next : st.current;
          openDrawerForStop(activeStop, st.next, st.phase);
        }
      }
    });
    el.btnCloseDrawer?.addEventListener('click', () => {
      audio.playSfx('click');
      closeDrawer();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDrawer();
      else if (e.key.toLowerCase() === 'r') map.recenter(route.getLiveState());
      else if (e.key.toLowerCase() === 'f') el.btnFullscreen?.click();
    });

    window.addEventListener('resize', () => map.invalidateSize());
    window.addEventListener('easter:debugdate', () => {
      updateCountdown();
      const st = route.getLiveState();
      map.update(st);
      renderState(st);
      map.recenter(st);
    });

    updateCountdown();
    map.update(initialState);
    renderState(initialState);

    const params = new URLSearchParams(window.location.search);
    const focusKey = params.get('city');
    if (focusKey) {
      const lm = route.landmarks.find((item) => item.key === focusKey);
      if (lm) {
        setTimeout(() => {
          map.focusLocation(lm.stop.lat, lm.stop.lng, 6);
          openDrawerForStop(lm.stop, route.routeStops[lm.routeIndex + 1] || null, route.isStopVisited(lm.routeIndex) ? 'live' : 'waiting');
        }, 350);
      }
    }

    // 60fps smooth gliding loop for marker, geodesic trail, camera, and counters
    let lastCountdownSec = -1;
    const tickFrame = () => {
      const st = route.getLiveState();
      if (st) {
        map.update(st);
        renderState(st);
        if (st.arrivedNew) {
          audio.playSfx('arrive');
          const pt = map.getBunnyScreenPoint();
          lottie.playConfettiAt(pt.x, pt.y);
        }
      }
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec !== lastCountdownSec) {
        lastCountdownSec = nowSec;
        updateCountdown();
      }
      requestAnimationFrame(tickFrame);
    };
    requestAnimationFrame(tickFrame);

    setTimeout(() => {
      el.loader?.classList.add('is-hidden');
      lottie.destroyLoader();
    }, 280);
  } catch {
    el.loader?.classList.add('is-hidden');
  }
});
