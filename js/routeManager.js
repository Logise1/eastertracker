/**
 * routeManager.js
 * Lectura de assets/data/route.json, sincronización dinámica de los timestamps al año
 * de la próxima Pascua (coherente al 100% con el contador regresivo), interpolación en
 * tiempo real con Date.now() / 1000, salto limpio del antimeridiano ±180° y normalización
 * de tempC/tempF.
 */

const ROUTE_URL = './assets/data/route.json';
const SANTA_PHOTOS_URL = './assets/data/santa-photos.json';
const DEBUG_CLOCK_KEY = 'et_debug_clock';
const SERVER_RESYNC_MS = 5 * 60 * 1000;
export const EASTER_ISLAND_COORDS = { lat: -27.1044228, lng: -109.2489683 };

const IS_LOCAL_DEV = typeof window !== 'undefined' && (
  window.location.hostname === 'localhost' ||
  window.location.hostname === '127.0.0.1' ||
  window.location.hostname === '[::1]' ||
  window.location.protocol === 'file:'
);

const activeRouteManagers = new Set();

// Monotonic server-synced UTC clock (immune to local device date/time changes)
let serverTimeAnchor = null; // { serverMs, perfMs, source }
let serverSyncTimer = null;

function setServerAnchor(serverMs, source) {
  if (!Number.isFinite(serverMs) || serverMs <= 0) return false;
  serverTimeAnchor = {
    serverMs,
    perfMs: performance.now(),
    source
  };
  return true;
}

function getTrustedNowMs() {
  if (serverTimeAnchor) {
    return serverTimeAnchor.serverMs + (performance.now() - serverTimeAnchor.perfMs);
  }
  return Date.now();
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 4500) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(id);
  }
}

/** Syncs the app clock against trusted server UTC time (same-origin Date header + API fallbacks). */
export async function syncServerTime(existingResponse = null) {
  // 1. Same-origin HTTP Date header from route.json (fast, zero CORS, served by GitHub Pages CDN)
  try {
    const dateHdr = existingResponse?.headers?.get('date');
    if (dateHdr) {
      const ms = Date.parse(dateHdr);
      if (setServerAnchor(ms, 'server-header')) {
        return serverTimeAnchor;
      }
    }
    const headRes = await fetchWithTimeout(`${ROUTE_URL}?_t=${Date.now()}`, {
      method: 'HEAD',
      cache: 'no-store'
    });
    const headDate = headRes.headers.get('date');
    if (headDate) {
      const ms = Date.parse(headDate);
      if (setServerAnchor(ms, 'server-head')) {
        return serverTimeAnchor;
      }
    }
  } catch {
    // Fall through to external UTC APIs
  }

  // 2. Fallback: timeapi.io
  try {
    const res = await fetchWithTimeout('https://timeapi.io/api/time/current/zone?timeZone=UTC', {
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      const iso = data?.dateTime ? `${data.dateTime.replace(/Z?$/, '')}Z` : '';
      const ms = Date.parse(iso);
      if (setServerAnchor(ms, 'timeapi.io')) {
        return serverTimeAnchor;
      }
    }
  } catch {
    // Fall through
  }

  // 3. Fallback: worldtimeapi.org
  try {
    const res = await fetchWithTimeout('https://worldtimeapi.org/api/timezone/Etc/UTC', {
      cache: 'no-store'
    });
    if (res.ok) {
      const data = await res.json();
      const ms = Number.isFinite(data?.unixtime) ? data.unixtime * 1000 : Date.parse(data?.datetime || '');
      if (setServerAnchor(ms, 'worldtimeapi.org')) {
        return serverTimeAnchor;
      }
    }
  } catch {
    // Offline fallback stays on existing anchor or Date.now()
  }

  return serverTimeAnchor;
}

function startPeriodicServerSync() {
  if (typeof window === 'undefined' || serverSyncTimer) return;
  serverSyncTimer = window.setInterval(async () => {
    const prev = getTrustedNowMs();
    const anchor = await syncServerTime();
    if (anchor && Math.abs(getTrustedNowMs() - prev) > 60 * 1000) {
      activeRouteManagers.forEach((rm) => rm.resyncToCurrentClock());
    }
  }, SERVER_RESYNC_MS);
}

function loadDebugClock() {
  if (!IS_LOCAL_DEV) return null;
  try {
    const raw = window.localStorage.getItem(DEBUG_CLOCK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (Number.isFinite(parsed?.targetMs) && Number.isFinite(parsed?.anchorMs)) {
      return {
        targetMs: parsed.targetMs,
        anchorMs: parsed.anchorMs,
        speed: Number.isFinite(parsed.speed) && parsed.speed > 0 ? parsed.speed : 1
      };
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function parseDebugTargetMs(input) {
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    const baseLaunch = nextRealEasterLaunchMs();
    if (key === 'launch' || key === 'start') return baseLaunch + 60 * 1000;
    if (key === 'prelaunch') return baseLaunch - 30 * 60 * 1000;
    if (key === 'midflight' || key === 'live') return baseLaunch + 12 * 3600 * 1000;
    if (key === 'end' || key === 'completed') return baseLaunch + 24.5 * 3600 * 1000;
    if (/^\d{9,13}$/.test(key)) {
      const n = Number(key);
      return n < 1e11 ? n * 1000 : n;
    }
    return Date.parse(input);
  }
  if (input instanceof Date) return input.getTime();
  if (typeof input === 'number') return input < 1e11 ? input * 1000 : input;
  return NaN;
}

function loadDebugClockFromUrl() {
  if (!IS_LOCAL_DEV) return { active: false, clock: null };
  if (typeof window === 'undefined' || !window.location?.search) return { active: false, clock: null };
  const params = new URLSearchParams(window.location.search);
  const rawDate = params.get('date') ?? params.get('d') ?? params.get('t');
  const rawReset = params.has('reset');
  if (rawReset || (rawDate && ['reset', 'real'].includes(rawDate.trim().toLowerCase()))) {
    try {
      window.localStorage.removeItem(DEBUG_CLOCK_KEY);
    } catch {
      // Ignore storage errors
    }
    return { active: true, clock: null };
  }
  if (!rawDate) return { active: false, clock: null };

  const targetMs = parseDebugTargetMs(rawDate);
  if (!Number.isFinite(targetMs)) {
    console.warn(`[EasterTracker] Invalid URL date "${rawDate}". Try ?date=launch, ?date=midflight, ?date=prelaunch, ?date=end, or ?date=2027-03-27T12:00:00Z`);
    return { active: false, clock: null };
  }

  const rawSpeed = Number(params.get('speed'));
  const speed = Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1;
  console.info(`[EasterTracker] URL debug date active: ${new Date(targetMs).toISOString()} (${speed}x). Remove ?date=... to return to real time.`);
  return {
    active: true,
    clock: { targetMs, anchorMs: performance.now(), speed }
  };
}

const urlClock = loadDebugClockFromUrl();
let debugClock = urlClock.active ? urlClock.clock : loadDebugClock();

/** Returns trusted server-synced UTC time (or local-only debug clock during dev). */
export function getNowMs() {
  if (IS_LOCAL_DEV && debugClock) {
    return debugClock.targetMs + (performance.now() - debugClock.anchorMs) * debugClock.speed;
  }
  return getTrustedNowMs();
}

function nextRealEasterLaunchMs() {
  const nowMs = getTrustedNowMs();
  const realYear = new Date(nowMs).getUTCFullYear();
  for (let y = realYear; y <= realYear + 2; y += 1) {
    const launch = computeEasterSundayUTC(y) - 15 * 3600 * 1000;
    if (nowMs <= launch + 90600 * 1000) return launch;
  }
  return computeEasterSundayUTC(realYear + 1) - 15 * 3600 * 1000;
}

/**
 * Local-dev console debug command (disabled on production hosts so users can't spoof launch).
 */
export function setDebugDate(input, speed = 1) {
  if (!IS_LOCAL_DEV) {
    console.warn('[EasterTracker] Debug dates are disabled in production. Time is synced from server UTC.');
    return null;
  }
  if (input === null || input === undefined || input === 'reset' || input === 'real') {
    return resetDebugDate();
  }

  const targetMs = parseDebugTargetMs(input);

  if (!Number.isFinite(targetMs)) {
    console.warn('[EasterTracker] Invalid date. Example: setDebugDate("2027-03-27T12:00:00Z") or setDebugDate("launch")');
    return null;
  }

  const spd = Number.isFinite(Number(speed)) && Number(speed) > 0 ? Number(speed) : 1;
  debugClock = { targetMs, anchorMs: performance.now(), speed: spd };
  try {
    window.localStorage.setItem(DEBUG_CLOCK_KEY, JSON.stringify(debugClock));
  } catch {
    // Ignore storage errors
  }

  activeRouteManagers.forEach((rm) => rm.resyncToCurrentClock());
  window.dispatchEvent(new CustomEvent('easter:debugdate', { detail: { nowMs: getNowMs(), speed: spd } }));
  const iso = new Date(getNowMs()).toISOString();
  console.info(`[EasterTracker] Debug date active: ${iso} (${spd}x). Call resetDebugDate() to restore real time.`);
  return iso;
}

export function resetDebugDate() {
  debugClock = null;
  try {
    window.localStorage.removeItem(DEBUG_CLOCK_KEY);
  } catch {
    // Ignore storage errors
  }
  activeRouteManagers.forEach((rm) => rm.resyncToCurrentClock());
  window.dispatchEvent(new CustomEvent('easter:debugdate', { detail: { nowMs: getNowMs(), reset: true } }));
  const iso = new Date(getNowMs()).toISOString();
  console.info(`[EasterTracker] Restored real clock: ${iso}`);
  return iso;
}

export function getDebugDate() {
  return {
    debugActive: Boolean(IS_LOCAL_DEV && debugClock),
    serverSynced: Boolean(serverTimeAnchor),
    timeSource: serverTimeAnchor?.source ?? 'local-fallback',
    currentISO: new Date(getNowMs()).toISOString(),
    speed: (IS_LOCAL_DEV && debugClock?.speed) ? debugClock.speed : 1
  };
}

if (typeof window !== 'undefined') {
  window.setDebugDate = setDebugDate;
  window.resetDebugDate = resetDebugDate;
  window.getDebugDate = getDebugDate;
}

/** Paradas emblemáticas (iconKey enlaza a los SVG reales descargados en assets/svg/icons/). */
const LANDMARK_TARGETS = [
  { key: 'hanga', label: 'Easter Island', continent: 'Oceania', iconKey: 'island', match: (d) => d.city.toLowerCase().includes('hanga roa'), color: '#00cc81' },
  { key: 'kiribati', label: 'Kiribati', continent: 'Oceania', iconKey: 'sun', match: (d) => d.city.toLowerCase() === 'london' && d.countrycode === 'ki', color: '#29b6f6' },
  { key: 'sydney', label: 'Sydney', continent: 'Oceania', iconKey: 'palm-tree', match: (d) => d.city.toLowerCase() === 'sydney' && d.countrycode === 'au', color: '#5caeff' },
  { key: 'tokyo', label: 'Tokyo', continent: 'Asia', iconKey: 'tokyo-tower', match: (d) => d.city.toLowerCase() === 'tokyo' && d.countrycode === 'jp', color: '#ff4081' },
  { key: 'cairo', label: 'Cairo', continent: 'Africa', iconKey: 'camel', match: (d) => d.city.toLowerCase() === 'cairo' && d.countrycode === 'eg', color: '#f9c329' },
  { key: 'paris', label: 'Paris', continent: 'Europe', iconKey: 'city', match: (d) => d.city.toLowerCase() === 'paris' && d.countrycode === 'fr', color: '#ff6fa3' },
  { key: 'madrid', label: 'Madrid', continent: 'Europe', iconKey: 'castle', match: (d) => d.city.toLowerCase() === 'madrid' && d.countrycode === 'es', color: '#ff9802' },
  { key: 'london', label: 'London', continent: 'Europe', iconKey: 'ferris-wheel', match: (d) => d.city.toLowerCase() === 'london' && d.countrycode.startsWith('gb'), color: '#7e57c2' },
  { key: 'rio', label: 'Rio de Janeiro', continent: 'Americas', iconKey: 'palm-tree', match: (d) => d.city.toLowerCase().includes('rio de janeiro'), color: '#32a658' },
  { key: 'newyork', label: 'New York', continent: 'Americas', iconKey: 'statue-of-liberty', match: (d) => d.city.toLowerCase() === 'new york' && d.countrycode === 'us', color: '#3399ff' },
  { key: 'cdmx', label: 'Mexico City', continent: 'Americas', iconKey: 'cactus', match: (d) => d.city.toLowerCase().includes('mexico city'), color: '#e91e63' },
  { key: 'buenosaires', label: 'Buenos Aires', continent: 'Americas', iconKey: 'blossom', match: (d) => d.city.toLowerCase().includes('buenos aires'), color: '#26a69a' }
];

/** Normaliza temperatura si vienen tempC y tempF intercambiados en algún registro. */
export function normalizeWeather(weather) {
  const raw = weather || {};
  let tempC = Number.isFinite(Number(raw.tempC)) ? Number(raw.tempC) : 20;
  let tempF = Number.isFinite(Number(raw.tempF)) ? Number(raw.tempF) : Math.round((tempC * 9) / 5 + 32);

  if (tempC > 48 && tempF < tempC) {
    const tmp = tempC;
    tempC = tempF;
    tempF = tmp;
  }

  return {
    ...raw,
    tempC: Math.round(tempC),
    tempF: Math.round(tempF)
  };
}

/** Traduce nombres internos del taller para mostrarlos naturales al usuario final. */
export function friendlyStopName(cityRaw) {
  if (!cityRaw) return 'Easter Workshop';
  const base = cityRaw.includes(' - ') ? cityRaw.split(' - ')[0].trim() : cityRaw.trim();
  const low = base.toLowerCase();
  if (low === "easter bunny's workshop" || low === "easter bunny's house") return 'Easter Workshop';
  if (low === "easter bunny's kitchen") return 'Easter Kitchen';
  if (low === "easter bunny's village") return 'Easter Village';
  if (low === 'easter bunny safety center') return 'Control Center';
  if (low === 'easter bunny tracking station') return 'Tracking Station';
  if (low === 'basket wrapping center') return 'Basket Workshop';
  if (low === 'basket loading dock') return 'Loading Dock';
  if (low === 'basket weighing dock') return 'Launch Pad';
  if (low === 'countdown') return 'Easter Workshop';
  return base;
}

/** Algoritmo gregoriano anónimo para calcular el Domingo de Pascua en UTC. */
export function computeEasterSundayUTC(year) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day, 0, 0, 0);
}

/** Delta angular más corto entre dos longitudes en [-180, 180]. */
export function shortestLngDelta(fromLng, toLng) {
  return ((toLng - fromLng + 540) % 360) - 180;
}

/** Interpolación esférica (Gran Círculo / SLERP) idéntica a geodesic:true de Google Santa Tracker. */
export function sphericalInterpolate(a, b, t) {
  if (t <= 0) return { lat: a.lat, lng: a.lng };
  if (t >= 1) return { lat: b.lat, lng: b.lng };

  const toRad = Math.PI / 180;
  const toDeg = 180 / Math.PI;
  const lat1 = a.lat * toRad;
  const lng1 = a.lng * toRad;
  const lat2 = b.lat * toRad;
  const lng2 = b.lng * toRad;

  const x1 = Math.cos(lat1) * Math.cos(lng1);
  const y1 = Math.cos(lat1) * Math.sin(lng1);
  const z1 = Math.sin(lat1);

  const x2 = Math.cos(lat2) * Math.cos(lng2);
  const y2 = Math.cos(lat2) * Math.sin(lng2);
  const z2 = Math.sin(lat2);

  const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
  const omega = Math.acos(dot);
  if (omega < 1e-6) {
    return {
      lat: a.lat + (b.lat - a.lat) * t,
      lng: normalizeLng(a.lng + shortestLngDelta(a.lng, b.lng) * t)
    };
  }

  const sinOmega = Math.sin(omega);
  const w1 = Math.sin((1 - t) * omega) / sinOmega;
  const w2 = Math.sin(t * omega) / sinOmega;

  const x = w1 * x1 + w2 * x2;
  const y = w1 * y1 + w2 * y2;
  const z = w1 * z1 + w2 * z2;

  return {
    lat: Math.atan2(z, Math.hypot(x, y)) * toDeg,
    lng: Math.atan2(y, x) * toDeg
  };
}

/** Normaliza una longitud al rango [-180, 180]. */
export function normalizeLng(lng) {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/** Fast spherical distance in km between two lat/lng points (antimeridian-safe). */
function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = shortestLngDelta(lng1, lng2) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export class RouteManager {
  constructor() {
    this.rawDestinations = [];
    this.allDestinations = [];
    this.prelaunchStops = [];
    this.routeStops = [];
    this.landmarks = [];
    this.santaPhotos = [];
    this.lastStopIndex = -1;
    // Fecha objetivo (víspera de Pascua 09:00 UTC) sincronizada con la ruta
    this.targetLaunchMs = this.#computeActiveOrNextLaunchMs(90600);
    activeRouteManagers.add(this);
  }

  async load() {
    const [res, photosRes] = await Promise.all([
      fetch(`${ROUTE_URL}?_t=${Date.now()}`, { cache: 'no-store' }),
      fetch(SANTA_PHOTOS_URL).catch(() => null)
    ]);
    if (!res.ok) {
      throw new Error(`Could not load route (${res.status}).`);
    }

    // Lock clock to authoritative server UTC time before computing route state
    await syncServerTime(res);
    startPeriodicServerSync();

    const json = await res.json();
    const list = Array.isArray(json.destinations) ? json.destinations : [];
    if (list.length === 0) {
      throw new Error('No stops available right now.');
    }

    if (photosRes && photosRes.ok) {
      try {
        const parsedPhotos = await photosRes.json();
        this.santaPhotos = Array.isArray(parsedPhotos) ? parsedPhotos : [];
      } catch {
        this.santaPhotos = [];
      }
    }

    this.rawDestinations = list;
    return this.resyncToCurrentClock();
  }

  /** Returns up to `count` nearest Santa Tracker photos to the given lat/lng. */
  getNearestPhotos(lat, lng, count = 4) {
    if (!this.santaPhotos || this.santaPhotos.length === 0) return [];
    const ranked = this.santaPhotos
      .map((p) => ({ ...p, distKm: haversineKm(lat, lng, p.lat, p.lng) }))
      .sort((a, b) => a.distKm - b.distKm);
    return ranked.slice(0, count);
  }

  /** Re-aligns route timestamps whenever the system or debug clock jumps to another date/year. */
  resyncToCurrentClock() {
    const list = this.rawDestinations;
    this.lastStopIndex = -1;
    if (!list || list.length === 0) {
      this.targetLaunchMs = this.#computeActiveOrNextLaunchMs(90600);
      return null;
    }

    const rawRoute = list.filter((d) => !String(d.region || '').startsWith('pt-'));
    const origLaunchUnix = rawRoute[0]?.unixarrival ?? 1775293200;
    const origEndUnix = rawRoute[rawRoute.length - 1]?.unixdeparture ?? 1775383800;
    const durationSec = Math.max(3600, origEndUnix - origLaunchUnix);

    this.targetLaunchMs = this.#computeActiveOrNextLaunchMs(durationSec);
    const targetLaunchUnix = Math.floor(this.targetLaunchMs / 1000);
    const shiftSec = targetLaunchUnix - origLaunchUnix;

    const shifted = list.map((d) => {
      const isPlaceholderCountdown = d.city === 'Countdown';
      const delta = isPlaceholderCountdown ? 0 : shiftSec;
      return {
        ...d,
        unixarrival: (d.unixarrival || 0) + delta,
        unixarrival_v2: (d.unixarrival_v2 || d.unixarrival || 0) + delta,
        unixdeparture: (d.unixdeparture || d.unixarrival || 0) + delta,
        weather: normalizeWeather(d.weather)
      };
    });

    this.allDestinations = shifted;
    this.prelaunchStops = shifted.filter(
      (d) => String(d.region || '').startsWith('pt-') && d.city !== 'Countdown'
    );
    this.routeStops = shifted.filter((d) => !String(d.region || '').startsWith('pt-'));

    this.landmarks = [];
    for (const target of LANDMARK_TARGETS) {
      const idx = this.routeStops.findIndex(target.match);
      if (idx !== -1) {
        this.landmarks.push({
          ...target,
          routeIndex: idx,
          stop: this.routeStops[idx]
        });
      }
    }

    return {
      totalStops: this.routeStops.length,
      totalDistanceKm: this.routeStops[this.routeStops.length - 1]?.['distance-km'] || 0,
      totalEggs: this.routeStops[this.routeStops.length - 1]?.eggsdelivered || 0,
      totalCarrots: this.routeStops[this.routeStops.length - 1]?.carrotseaten || 0
    };
  }

  /**
   * Estado exacto en tiempo real a partir de Date.now() / 1000 sobre las fechas sincronizadas.
   * Mientras falte tiempo para la próxima Pascua: phase === 'waiting', 0 km, 0 huevos,
   * Conejo en Isla de Pascua y sin líneas ni marcadores futuros.
   */
  getLiveState() {
    if (this.routeStops.length === 0) return null;

    const nowUnix = getNowMs() / 1000;
    const preStart = this.prelaunchStops[0]?.unixarrival ?? this.routeStops[0].unixarrival;
    const routeStart = this.routeStops[0].unixarrival;
    const routeEnd = this.routeStops[this.routeStops.length - 1].unixdeparture;

    // 1. En espera / Próxima salida (coherente con el contador regresivo)
    if (nowUnix < preStart) {
      const origin = {
        ...this.routeStops[0],
        lat: EASTER_ISLAND_COORDS.lat,
        lng: EASTER_ISLAND_COORDS.lng,
        eggsdelivered: 0,
        carrotseaten: 0,
        'distance-km': 0,
        'speed-kph': 0
      };
      return {
        phase: 'waiting',
        isFlying: false,
        isStoppedAtCity: true,
        index: -1,
        visitedStops: [],
        total: this.routeStops.length,
        current: origin,
        next: null,
        lat: EASTER_ISLAND_COORDS.lat,
        lng: EASTER_ISLAND_COORDS.lng,
        headingLngDelta: 0,
        eggs: 0,
        carrots: 0,
        distanceKm: 0,
        speedKph: 0,
        departingInSec: Math.max(0, routeStart - nowUnix),
        arrivedNew: false
      };
    }

    // 2. Fase de preparativos en la Aldea de Pascua (justo antes de despegar)
    if (nowUnix < routeStart) {
      const pIdx = this.#binarySearchIndex(this.prelaunchStops, nowUnix);
      const currentPre = this.prelaunchStops[pIdx];
      return {
        phase: 'prelaunch',
        isFlying: false,
        isStoppedAtCity: true,
        index: -1,
        visitedStops: [],
        total: this.routeStops.length,
        current: {
          ...currentPre,
          lat: EASTER_ISLAND_COORDS.lat,
          lng: EASTER_ISLAND_COORDS.lng,
          eggsdelivered: 0,
          carrotseaten: 0,
          'distance-km': 0,
          'speed-kph': 0,
          descr: currentPre.city.includes(' - ')
            ? currentPre.city.split(' - ').slice(1).join(' - ')
            : 'Final preparations on Easter Island.'
        },
        next: null,
        lat: EASTER_ISLAND_COORDS.lat,
        lng: EASTER_ISLAND_COORDS.lng,
        headingLngDelta: 0,
        eggs: 0,
        carrots: 0,
        distanceKm: 0,
        speedKph: 0,
        departingInSec: Math.max(0, routeStart - nowUnix),
        arrivedNew: false
      };
    }

    // 3. Recorrido finalizado (solo durante el breve margen posterior hasta pasar al siguiente año)
    if (nowUnix > routeEnd) {
      const last = this.routeStops[this.routeStops.length - 1];
      return {
        phase: 'completed',
        isFlying: false,
        isStoppedAtCity: true,
        index: this.routeStops.length - 1,
        visitedStops: this.routeStops,
        total: this.routeStops.length,
        current: last,
        next: null,
        lat: last.lat,
        lng: last.lng,
        headingLngDelta: 0,
        eggs: last.eggsdelivered || 0,
        carrots: last.carrotseaten || 0,
        distanceKm: last['distance-km'] || 0,
        speedKph: 0,
        departingInSec: 0,
        arrivedNew: false
      };
    }

    // 4. Vuelo en tiempo real estricto estilo maputils.js (SLERP geodésico + 30% tránsito / 70% ciudad)
    const PRESENTS_TRANSIT = 0.3;
    const PRESENTS_IN_CITY = 0.7;

    // Buscar la primera parada cuya salida aún no haya terminado (igual que DataManager.set now)
    let targetIdx = this.#binarySearchDepartureIndex(this.routeStops, nowUnix);
    if (targetIdx === 0 && nowUnix >= this.routeStops[0].unixdeparture) {
      targetIdx = Math.min(1, this.routeStops.length - 1);
    }

    const curr = this.routeStops[targetIdx];
    const prev = this.routeStops[Math.max(0, targetIdx - 1)];

    // ¿Está actualmente detenido entregando en la ciudad `curr`?
    if (nowUnix >= curr.unixarrival) {
      const arrivedNew = this.lastStopIndex !== -1 && targetIdx !== this.lastStopIndex;
      this.lastStopIndex = targetIdx;

      const stayDur = Math.max(1, curr.unixdeparture - curr.unixarrival);
      const cityFrac = Math.max(0, Math.min(1, (nowUnix - curr.unixarrival) / stayDur));
      const eggRatio = targetIdx === 0 ? 0 : PRESENTS_TRANSIT + cityFrac * PRESENTS_IN_CITY;
      const prevEggs = targetIdx === 0 ? 0 : prev.eggsdelivered || 0;
      const currEggs = targetIdx === 0 ? 0 : curr.eggsdelivered || prevEggs;
      const eggs = prevEggs + (currEggs - prevEggs) * eggRatio;

      const nextStop = targetIdx < this.routeStops.length - 1 ? this.routeStops[targetIdx + 1] : null;
      const headingLngDelta = nextStop
        ? shortestLngDelta(curr.lng, nextStop.lng)
        : shortestLngDelta(prev.lng, curr.lng);

      return {
        phase: 'live',
        isFlying: false,
        isStoppedAtCity: true,
        index: targetIdx,
        visibleTo: targetIdx,
        visitedStops: this.routeStops.slice(0, targetIdx + 1),
        total: this.routeStops.length,
        current: curr,
        next: nextStop,
        lat: curr.lat,
        lng: curr.lng,
        headingLngDelta,
        eggs: Math.round(eggs),
        carrots: curr.carrotseaten || 0,
        distanceKm: curr['distance-km'] || 0,
        speedKph: 0,
        departingInSec: Math.max(0, curr.unixdeparture - nowUnix),
        arrivedNew
      };
    }

    // En pleno vuelo geodésico entre `prev.unixdeparture` y `curr.unixarrival`
    this.lastStopIndex = targetIdx - 1;
    const legDur = Math.max(1, curr.unixarrival - prev.unixdeparture);
    const flightRatio = Math.max(0, Math.min(1, (nowUnix - prev.unixdeparture) / legDur));
    const pos = sphericalInterpolate(prev, curr, flightRatio);
    const headingLngDelta = shortestLngDelta(prev.lng, curr.lng);

    const prevEggs = targetIdx - 1 <= 0 ? 0 : prev.eggsdelivered || 0;
    const currEggs = curr.eggsdelivered || prevEggs;
    const prevDist = targetIdx - 1 <= 0 ? 0 : prev['distance-km'] || 0;
    const currDist = curr['distance-km'] || prevDist;

    const eggs = prevEggs + (currEggs - prevEggs) * (flightRatio * PRESENTS_TRANSIT);
    const distanceKm = prevDist + (currDist - prevDist) * flightRatio;

    return {
      phase: 'live',
      isFlying: true,
      isStoppedAtCity: false,
      index: targetIdx - 1,
      visibleTo: targetIdx - 1,
      visitedStops: this.routeStops.slice(0, targetIdx),
      total: this.routeStops.length,
      current: prev,
      next: curr,
      lat: pos.lat,
      lng: pos.lng,
      headingLngDelta,
      eggs: Math.round(eggs),
      carrots: prev.carrotseaten || 0,
      distanceKm,
      speedKph: Math.round(curr['speed-kph'] || 0),
      departingInSec: Math.max(0, curr.unixarrival - nowUnix),
      arrivedNew: false
    };
  }

  /** Indica si la parada ya fue visitada en el ciclo sincronizado actual. */
  isStopVisited(routeIndex) {
    const stop = this.routeStops[routeIndex];
    if (!stop) return false;
    return getNowMs() / 1000 >= stop.unixarrival;
  }

  /** Cuenta atrás exacta hacia la misma fecha objetivo sincronizada con el mapa. */
  getCountdownParts() {
    const diffMs = Math.max(0, this.targetLaunchMs - getNowMs());
    const totalSec = Math.floor(diffMs / 1000);
    return {
      days: Math.floor(totalSec / 86400),
      hours: Math.floor((totalSec % 86400) / 3600),
      minutes: Math.floor((totalSec % 3600) / 60),
      seconds: totalSec % 60,
      hasReached: diffMs === 0
    };
  }

  /** Muestra la cinta de cuenta atrás mientras el viaje no haya despegado. */
  shouldShowCountdown() {
    const state = this.getLiveState();
    return !state || state.phase === 'waiting' || state.phase === 'prelaunch';
  }

  #binarySearchDepartureIndex(list, unixSec) {
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].unixdeparture < unixSec) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  #binarySearchIndex(list, unixSec) {
    let lo = 0;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid].unixarrival <= unixSec) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /**
   * Selecciona el año de Pascua activo (si estamos en plena ventana del viaje)
   * o el próximo año de Pascua futuro, garantizando coherencia absoluta entre
   * el contador regresivo y el estado del mapa.
   */
  #computeActiveOrNextLaunchMs(durationSec) {
    const nowMs = getNowMs();
    const currentYear = new Date(nowMs).getUTCFullYear();
    for (let y = currentYear; y <= currentYear + 2; y += 1) {
      const sundayMs = computeEasterSundayUTC(y);
      const eveLaunchMs = sundayMs - 15 * 3600 * 1000; // Sábado 09:00 UTC
      const journeyEndMs = eveLaunchMs + durationSec * 1000;
      if (nowMs <= journeyEndMs) {
        return eveLaunchMs;
      }
    }
    return computeEasterSundayUTC(currentYear + 1) - 15 * 3600 * 1000;
  }
}
