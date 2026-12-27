/**
 * mapController.js
 * Smooth 60fps Leaflet controller modeled after Google Santa Tracker's StopManager (maputils.js):
 * - Pre-allocated 20-segment fading geodesic trail (#22a528) updated in-place via setLatLngs()
 *   with zero flicker, zero antimeridian horizontal Wrap glitches, and natural great-circle arcs.
 * - Centered icon anchors so the trail connects seamlessly behind the Easter Bunny.
 */

import { EASTER_ISLAND_COORDS, friendlyStopName, shortestLngDelta, sphericalInterpolate } from './routeManager.js';

const ESRI_IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_BOUNDARIES_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const ESRI_STREET_FALLBACK_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}';

const TRAIL_COLOR = '#2be856';
const TRAIL_WEIGHT = 3;
const TRAIL_LENGTH = 20;
const GEODESIC_STEPS = 14;
const EGG_DOT_COLORS = ['#ff0060', '#ffc100', '#29b6f6', '#ad00ad', '#00cc81', '#ff7043'];

/**
 * Builds a smooth geodesic great-circle path between `a` and `b`,
 * splitting cleanly into multi-polyline sub-arrays if it crosses ±180° longitude.
 */
function buildGeodesicArcSegments(a, b, steps = GEODESIC_STEPS) {
  if (!a || !b) return [];
  const pts = [];
  for (let s = 0; s <= steps; s += 1) {
    pts.push(sphericalInterpolate(a, b, s / steps));
  }

  const segments = [];
  let current = [[pts[0].lat, pts[0].lng]];

  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1];
    const curr = pts[i];
    if (Math.abs(curr.lng - prev.lng) > 180) {
      const delta = shortestLngDelta(prev.lng, curr.lng);
      const edgeOut = delta >= 0 ? 180 : -180;
      const edgeIn = -edgeOut;
      const frac = delta !== 0 ? Math.max(0, Math.min(1, (edgeOut - prev.lng) / delta)) : 0.5;
      const crossLat = prev.lat + (curr.lat - prev.lat) * frac;

      current.push([crossLat, edgeOut]);
      if (current.length > 1) segments.push(current);
      current = [[crossLat, edgeIn], [curr.lat, curr.lng]];
    } else {
      current.push([curr.lat, curr.lng]);
    }
  }

  if (current.length > 1) segments.push(current);
  return segments;
}

/** Shifts a geodesic segment array by multiples of 360° so it always renders in the same world copy as `refLng`. */
function alignSegmentsToLng(segments, refLng) {
  if (!segments || segments.length === 0 || !Number.isFinite(refLng)) return segments;
  return segments.map((seg) => {
    if (seg.length === 0) return seg;
    const midLng = seg[Math.floor(seg.length / 2)][1];
    const shift = Math.round((refLng - midLng) / 360) * 360;
    if (shift === 0) return seg;
    return seg.map(([lat, lng]) => [lat, lng + shift]);
  });
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = shortestLngDelta(lng1, lng2) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

/**
 * Computes a calm, steady camera target & zoom level that frames the current
 * hop (origin -> bunny -> destination) with surrounding continent context
 * and clears the bottom HUD dock.
 */
function computeAutoZoom(state, viewportWidth = 1280) {
  if (!state) return 5;

  const wide = viewportWidth >= 1100;
  const { phase, isFlying, current, next } = state;

  if (phase === 'waiting' || phase === 'prelaunch' || phase === 'completed') {
    return wide ? 5 : 4;
  }

  if (phase === 'live' && isFlying && current && next) {
    const legKm = haversineKm(current.lat, current.lng, next.lat, next.lng);
    if (legKm > 1800) return wide ? 5 : 4;
    if (legKm > 700) return wide ? 6 : 5;
    if (legKm > 260) return wide ? 7 : 6;
    return wide ? 8 : 7;
  }

  return wide ? 7 : 6;
}

export class MapController {
  constructor(containerId, { onStopSelect, onFollowChange } = {}) {
    this.containerId = containerId;
    this.onStopSelect = onStopSelect;
    this.onFollowChange = onFollowChange;
    this.map = null;
    this.tileLayer = null;
    this.labelsLayer = null;
    this.usedFallbackTiles = false;
    this.tileErrors = 0;

    this.followBunny = true;
    this.isProgrammaticMove = false;
    this.isZooming = false;
    this.userZoomed = false;
    this.lastFrameKey = '';

    this.activeTrailLine = null;
    this.tailLines = [];
    this.trailRenderer = null;
    this.pendingTrailRefresh = false;
    this.moveTimer = null;
    this.visitedPinsLayer = null;
    this.workshopMarker = null;
    this.nextStopMarker = null;
    this.bunnyMarker = null;
    this.bunnyImgEl = null;
    this.bunnyInnerEl = null;

    this.lastHeadingDir = 0;
    this.lastVisibleTo = -2;
    this.lastRenderedPhase = '';
    this.isInitialized = false;
  }

  init(initialState) {
    if (!window.L) {
      throw new Error('Could not initialize map.');
    }

    const startLat = initialState?.lat ?? EASTER_ISLAND_COORDS.lat;
    const startLng = initialState?.lng ?? EASTER_ISLAND_COORDS.lng;
    const startZoom = computeAutoZoom(initialState, window.innerWidth);

    this.isZooming = false;
    this.map = window.L.map(this.containerId, {
      center: [startLat, startLng],
      zoom: startZoom,
      minZoom: 2,
      maxZoom: 12,
      zoomSnap: 0.25,
      zoomDelta: 1,
      scrollWheelZoom: 'center',
      doubleClickZoom: 'center',
      touchZoom: 'center',
      zoomControl: false,
      attributionControl: false,
      worldCopyJump: true,
      inertia: true,
      zoomAnimation: true,
      wheelPxPerZoomLevel: 50,
      wheelDebounceTime: 10
    });

    const basePane = this.map.createPane('stBaseColorPane');
    basePane.style.zIndex = '200';

    const labelsPane = this.map.createPane('stLabelsPane');
    labelsPane.style.zIndex = '250';
    labelsPane.classList.add('st-labels-pane');

    this.tileLayer = window.L.tileLayer(ESRI_IMAGERY_URL, {
      pane: 'stBaseColorPane',
      maxNativeZoom: 18,
      maxZoom: 12
    }).addTo(this.map);

    this.labelsLayer = window.L.tileLayer(ESRI_BOUNDARIES_URL, {
      pane: 'stLabelsPane',
      maxNativeZoom: 18,
      maxZoom: 12
    }).addTo(this.map);

    this.tileLayer.on('tileerror', () => {
      this.tileErrors += 1;
      if (!this.usedFallbackTiles && this.tileErrors >= 3) {
        this.usedFallbackTiles = true;
        this.map.removeLayer(this.tileLayer);
        if (this.labelsLayer) this.map.removeLayer(this.labelsLayer);
        this.tileLayer = window.L.tileLayer(ESRI_STREET_FALLBACK_URL, {
          maxNativeZoom: 18,
          maxZoom: 19
        }).addTo(this.map);
      }
    });

    window.L.control.attribution({
      position: 'bottomright',
      prefix: false
    })
      .addAttribution('Map &copy; <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> &middot; &copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>')
      .addTo(this.map);

    // Pre-allocate fading geodesic trail polylines on a wide-padding SVG renderer so lines never clip during zoom
    this.trailRenderer = window.L.svg({ padding: 1.0 });

    this.activeTrailLine = window.L.polyline([], {
      renderer: this.trailRenderer,
      color: TRAIL_COLOR,
      weight: TRAIL_WEIGHT,
      opacity: 0.95,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false
    }).addTo(this.map);

    this.tailLines = [];
    for (let i = 0; i < TRAIL_LENGTH; i += 1) {
      const line = window.L.polyline([], {
        renderer: this.trailRenderer,
        color: TRAIL_COLOR,
        weight: TRAIL_WEIGHT,
        opacity: Math.max(0.06, 1 - (i + 1) / (TRAIL_LENGTH + 1)),
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false
      }).addTo(this.map);
      this.tailLines.push(line);
    }

    this.visitedPinsLayer = window.L.layerGroup().addTo(this.map);

    // Origin Workshop pin anchored right on its center so the first leg starts cleanly
    const workshopIcon = window.L.divIcon({
      className: 'workshop-marker-wrap',
      iconSize: [72, 54],
      iconAnchor: [36, 27],
      html: `
        <div class="workshop-pin">
          <img src="./assets/svg/egg-striped.svg" alt="Easter Workshop" />
          <span class="workshop-tag">Workshop</span>
        </div>
      `
    });
    this.workshopMarker = window.L.marker([EASTER_ISLAND_COORDS.lat, EASTER_ISLAND_COORDS.lng], {
      icon: workshopIcon,
      zIndexOffset: 220,
      opacity: initialState?.phase === 'live' || initialState?.phase === 'completed' ? 1 : 0
    }).addTo(this.map);

    // Subtle pulsing dot showing ONLY the immediate next destination while flying
    const nextIcon = window.L.divIcon({
      className: 'visited-egg-marker',
      iconSize: [14, 14],
      iconAnchor: [7, 7],
      html: '<div class="next-stop-pulse"></div>'
    });
    this.nextStopMarker = window.L.marker([EASTER_ISLAND_COORDS.lat, EASTER_ISLAND_COORDS.lng], {
      icon: nextIcon,
      zIndexOffset: 300,
      opacity: 0,
      interactive: false
    }).addTo(this.map);

    // TEBCC rabbit map marker centered at [36, 36]
    const bunnyIcon = window.L.divIcon({
      className: 'bunny-marker-wrap',
      iconSize: [72, 72],
      iconAnchor: [36, 36],
      html: `
        <div class="bunny-marker-inner">
          <span class="bunny-hop-shadow" aria-hidden="true"></span>
          <div class="bunny-trail-confetti" aria-hidden="true">
            <i></i><i></i><i></i><i></i>
          </div>
          <span class="bunny-hop-body">
            <img class="bunny-marker-img" src="./assets/tebcc-rabbit.png" alt="Easter Bunny" />
          </span>
        </div>
      `
    });
    const bunnyStartLat = initialState?.lat ?? EASTER_ISLAND_COORDS.lat;
    const bunnyStartLng = initialState?.lng ?? EASTER_ISLAND_COORDS.lng;
    this.bunnyMarker = window.L.marker([bunnyStartLat, bunnyStartLng], {
      icon: bunnyIcon,
      zIndexOffset: 900,
      interactive: false
    }).addTo(this.map);

    const iconEl = this.bunnyMarker.getElement();
    if (iconEl) {
      this.bunnyImgEl = iconEl.querySelector('.bunny-marker-img');
      this.bunnyInnerEl = iconEl.querySelector('.bunny-marker-inner');
    }

    this.map.on('dragstart', () => {
      if (!this.isProgrammaticMove) {
        this.#setFollowBunny(false);
      }
    });

    this.map.on('zoomstart', () => {
      this.isZooming = true;
    });

    this.map.on('zoomend', () => {
      this.isZooming = false;
      this.isProgrammaticMove = false;
      if (this.moveTimer) {
        clearTimeout(this.moveTimer);
        this.moveTimer = null;
      }
      // Re-project trail cleanly after zoom animation settles
      this.pendingTrailRefresh = true;
    });

    this.map.on('dragend', () => {
      // Re-align trail if the user dragged across ±180° world copies
      this.pendingTrailRefresh = true;
    });

    this.#setFollowBunny(true);
    this.isInitialized = true;
    this.invalidateSize();
  }

  #setFollowBunny(value) {
    if (this.followBunny === value && this.isInitialized) return;
    this.followBunny = value;
    if (this.map) {
      // Zoom straight around center while following the Bunny (zero jump/snap); zoom freely at cursor when panning manually
      const mode = value ? 'center' : true;
      this.map.options.scrollWheelZoom = mode;
      this.map.options.doubleClickZoom = mode;
      this.map.options.touchZoom = mode;
    }
    if (this.onFollowChange) this.onFollowChange(value);
  }

  /** Called at 60fps via requestAnimationFrame for silky-smooth gliding & zero-flicker trail updates. */
  update(state) {
    if (!this.isInitialized || !state) return;

    const { phase, isFlying, lat, lng, headingLngDelta, visitedStops } = state;

    this.bunnyMarker.setLatLng([lat, lng]);

    if (!this.bunnyImgEl || !this.bunnyInnerEl) {
      const el = this.bunnyMarker.getElement();
      if (el) {
        this.bunnyImgEl = el.querySelector('.bunny-marker-img');
        this.bunnyInnerEl = el.querySelector('.bunny-marker-inner');
      }
    }

    if (this.bunnyInnerEl) {
      this.bunnyInnerEl.classList.toggle('is-flying', Boolean(phase === 'live' && isFlying));
    }

    // Subtle flight lean toward travel direction for the front-facing TEBCC rabbit
    if (this.bunnyImgEl && Math.abs(headingLngDelta) > 0.005) {
      const dir = isFlying ? (headingLngDelta < 0 ? -1 : 1) : 0;
      if (dir !== this.lastHeadingDir) {
        this.lastHeadingDir = dir;
        this.bunnyImgEl.style.transform = dir === 0 ? 'rotate(0deg)' : `rotate(${dir * 7}deg)`;
      }
    }

    if (this.nextStopMarker) {
      if (phase === 'live' && isFlying && state.next) {
        this.nextStopMarker.setLatLng([state.next.lat, state.next.lng]);
        this.nextStopMarker.setOpacity(1);
      } else {
        this.nextStopMarker.setOpacity(0);
      }
    }

    if (this.workshopMarker) {
      const showWorkshop = (phase === 'live' && (isFlying || (visitedStops?.length ?? 0) > 1)) || phase === 'completed';
      this.workshopMarker.setOpacity(showWorkshop ? 1 : 0);
    }

    const visibleTo = visitedStops ? visitedStops.length - 1 : -1;
    const centerLng = this.map.getCenter().lng;

    // Avoid mutating SVG path geometry mid-zoom animation (causes Leaflet to clip/hide the line)
    if (!this.isZooming) {
      if (phase === 'live' && isFlying && visibleTo >= 0) {
        const originStop = visitedStops[visibleTo];
        const segs = alignSegmentsToLng(buildGeodesicArcSegments(originStop, { lat, lng }), centerLng);
        this.activeTrailLine.setLatLngs(segs);
      } else {
        this.activeTrailLine.setLatLngs([]);
      }

      // Update the 20-leg fading tail & visited pins when `visibleTo`, `phase`, or zoom/world copy settles
      if (visibleTo !== this.lastVisibleTo || phase !== this.lastRenderedPhase || this.pendingTrailRefresh) {
        const pinsNeedRedraw = visibleTo !== this.lastVisibleTo || phase !== this.lastRenderedPhase;
        this.lastVisibleTo = visibleTo;
        this.lastRenderedPhase = phase;
        this.pendingTrailRefresh = false;

        if (phase === 'live' || phase === 'completed') {
          const usable = Math.min(Math.max(0, visibleTo), TRAIL_LENGTH);
          let i = 0;
          for (; i < usable; i += 1) {
            const fromStop = visitedStops[visibleTo - i - 1];
            const toStop = visitedStops[visibleTo - i];
            const segs = alignSegmentsToLng(buildGeodesicArcSegments(fromStop, toStop), centerLng);
            this.tailLines[i].setLatLngs(segs);
          }
          for (; i < TRAIL_LENGTH; i += 1) {
            this.tailLines[i].setLatLngs([]);
          }
          if (pinsNeedRedraw) this.#drawVisitedPins(visitedStops);
        } else {
          for (let i = 0; i < TRAIL_LENGTH; i += 1) {
            this.tailLines[i].setLatLngs([]);
          }
          if (pinsNeedRedraw) this.visitedPinsLayer.clearLayers();
        }
      }
    }

    // Always keep the camera centered ON the Easter Bunny unless manually panned away
    if (this.followBunny && !this.isZooming) {
      const frameKey = `${phase}-${isFlying ? 'fly' : 'stop'}-${state.index ?? -1}`;
      const targetZoom = computeAutoZoom(state, window.innerWidth);

      if (!this.userZoomed && frameKey !== this.lastFrameKey && targetZoom !== this.map.getZoom()) {
        this.lastFrameKey = frameKey;
        if (this.moveTimer) clearTimeout(this.moveTimer);
        this.isProgrammaticMove = true;
        this.isZooming = true;
        this.map.flyTo([lat, lng], targetZoom, {
          duration: 0.8,
          easeLinearity: 0.25
        });
        this.moveTimer = setTimeout(() => {
          this.isProgrammaticMove = false;
          this.isZooming = false;
          this.moveTimer = null;
          this.pendingTrailRefresh = true;
        }, 900);
      } else {
        this.lastFrameKey = frameKey;
        this.isProgrammaticMove = true;
        this.map.setView([lat, lng], this.map.getZoom(), { animate: false });
        this.isProgrammaticMove = false;
      }
    }
  }

  focusLocation(lat, lng, zoom = 5) {
    if (!this.map) return;
    this.#setFollowBunny(false);
    this.isProgrammaticMove = true;
    this.isZooming = true;
    this.map.flyTo([lat, lng], zoom, { duration: 0.75 });
    setTimeout(() => {
      this.isProgrammaticMove = false;
      this.isZooming = false;
    }, 800);
  }

  recenter(state) {
    if (!this.map || !state) return;
    this.userZoomed = false;
    this.#setFollowBunny(true);
    this.lastFrameKey = `${state.phase}-${state.isFlying ? 'fly' : 'stop'}-${state.index ?? -1}`;
    const targetZoom = computeAutoZoom(state, window.innerWidth);
    this.isProgrammaticMove = true;
    this.isZooming = true;
    this.map.flyTo([state.lat, state.lng], targetZoom, {
      duration: 0.75,
      easeLinearity: 0.25
    });
    setTimeout(() => {
      this.isProgrammaticMove = false;
      this.isZooming = false;
    }, 800);
  }

  zoomIn() {
    if (!this.map) return;
    this.userZoomed = true;
    const nextZoom = Math.min(this.map.getMaxZoom(), this.map.getZoom() + 1);
    if (this.followBunny && this.bunnyMarker) {
      this.isProgrammaticMove = true;
      this.map.setView(this.bunnyMarker.getLatLng(), nextZoom, { animate: true, duration: 0.25 });
      setTimeout(() => { this.isProgrammaticMove = false; }, 280);
    } else {
      this.map.setZoom(nextZoom, { animate: true });
    }
  }

  zoomOut() {
    if (!this.map) return;
    this.userZoomed = true;
    const nextZoom = Math.max(this.map.getMinZoom(), this.map.getZoom() - 1);
    if (this.followBunny && this.bunnyMarker) {
      this.isProgrammaticMove = true;
      this.map.setView(this.bunnyMarker.getLatLng(), nextZoom, { animate: true, duration: 0.25 });
      setTimeout(() => { this.isProgrammaticMove = false; }, 280);
    } else {
      this.map.setZoom(nextZoom, { animate: true });
    }
  }

  invalidateSize() {
    if (!this.map) return;
    setTimeout(() => this.map.invalidateSize({ animate: false }), 60);
  }

  getBunnyScreenPoint() {
    if (!this.map || !this.bunnyMarker) {
      return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    }
    const pt = this.map.latLngToContainerPoint(this.bunnyMarker.getLatLng());
    return { x: pt.x, y: pt.y };
  }

  #drawVisitedPins(visitedStops) {
    this.visitedPinsLayer.clearLayers();
    if (!visitedStops || visitedStops.length <= 1) return;

    const total = visitedStops.length;
    const recentStart = Math.max(1, total - 60);
    const chosen = new Set();
    const step = total > 400 ? 14 : 6;
    for (let i = 1; i < recentStart; i += step) chosen.add(i);
    for (let i = recentStart; i < total; i += 1) chosen.add(i);

    for (const idx of chosen) {
      const stop = visitedStops[idx];
      if (!stop) continue;
      const color = EGG_DOT_COLORS[idx % EGG_DOT_COLORS.length];
      const icon = window.L.divIcon({
        className: 'visited-egg-marker',
        iconSize: [11, 13],
        iconAnchor: [5.5, 6.5],
        html: `<div class="visited-egg-dot" style="background:${color}" title="${friendlyStopName(stop.city)}"></div>`
      });
      window.L.marker([stop.lat, stop.lng], { icon })
        .addTo(this.visitedPinsLayer)
        .on('click', () => {
          if (this.onStopSelect) this.onStopSelect(stop, idx);
        });
    }
  }
}
