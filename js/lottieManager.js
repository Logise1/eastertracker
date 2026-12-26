/**
 * lottieManager.js
 * Carga y control de las animaciones Lottie reales en JSON usando lottie-web
 * tanto para la escena de capas de la Aldea (index.html) como para el mapa (tracker.html).
 */

export class LottieManager {
  constructor() {
    this.animations = {
      loader: null,
      bunnyHop: null,
      confetti: null
    };
    this.sceneInstances = [];
    this.confettiEl = null;
  }

  /** Inicializa la animación del loader estilo Google. */
  initLoader(container) {
    if (!container) return null;
    if (!window.lottie) {
      this.#renderLoaderFallback(container);
      return null;
    }
    try {
      this.animations.loader = window.lottie.loadAnimation({
        container,
        renderer: 'svg',
        loop: true,
        autoplay: true,
        path: './assets/lottie/loader.json'
      });
      return this.animations.loader;
    } catch {
      this.#renderLoaderFallback(container);
      return null;
    }
  }

  destroyLoader() {
    if (this.animations.loader) {
      try {
        this.animations.loader.destroy();
      } catch {
        // Ignorar errores si la instancia ya se destruyó
      }
      this.animations.loader = null;
    }
  }

  /** Inicializa la animación del Conejo saltando dentro de la tarjeta EN DIRECTO. */
  initBunnyHop(container) {
    if (!container || !window.lottie) return null;
    try {
      this.animations.bunnyHop = window.lottie.loadAnimation({
        container,
        renderer: 'svg',
        loop: true,
        autoplay: true,
        path: './assets/lottie/bunny-hop.json',
        rendererSettings: {
          preserveAspectRatio: 'xMidYMid slice'
        }
      });
      return this.animations.bunnyHop;
    } catch {
      return null;
    }
  }

  /** Prepara la animación de confeti/pétalos al llegar a cada parada. */
  initConfetti(container) {
    if (!container || !window.lottie) return null;
    this.confettiEl = container;
    try {
      this.animations.confetti = window.lottie.loadAnimation({
        container,
        renderer: 'svg',
        loop: false,
        autoplay: false,
        path: './assets/lottie/confetti.json'
      });
      this.animations.confetti.addEventListener('complete', () => {
        if (this.confettiEl) {
          this.confettiEl.style.opacity = '0';
        }
      });
      container.style.opacity = '0';
      return this.animations.confetti;
    } catch {
      return null;
    }
  }

  playConfettiAt(x, y) {
    const anim = this.animations.confetti;
    if (!anim || !this.confettiEl) return;
    this.confettiEl.style.left = `${Math.round(x)}px`;
    this.confettiEl.style.top = `${Math.round(y)}px`;
    this.confettiEl.style.opacity = '1';
    anim.goToAndPlay(0, true);
  }

  /**
   * Carga automáticamente todas las capas Lottie de la aldea declaradas con
   * data-lottie-src, soportando velocidad (data-speed) y desfase de inicio (data-offset)
   * para movimiento orgánico no sincronizado.
   */
  initVillageScene(rootEl = document) {
    if (!window.lottie) return [];
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const nodes = rootEl.querySelectorAll('[data-lottie-src]');

    nodes.forEach((node) => {
      const src = node.getAttribute('data-lottie-src');
      if (!src) return;
      const speed = Number(node.getAttribute('data-speed') || 1);
      const offsetFrac = Number(node.getAttribute('data-offset') || 0);

      try {
        const anim = window.lottie.loadAnimation({
          container: node,
          renderer: 'svg',
          loop: true,
          autoplay: !reducedMotion,
          path: src,
          rendererSettings: {
            preserveAspectRatio: 'xMidYMid meet'
          }
        });
        anim.setSpeed(speed);
        if (offsetFrac > 0 && !reducedMotion) {
          anim.addEventListener('DOMLoaded', () => {
            const frame = Math.floor((anim.totalFrames || 60) * offsetFrac);
            anim.goToAndPlay(frame, true);
          });
        }
        this.sceneInstances.push(anim);
      } catch {
        // Ignorar si alguna capa no pudo inicializarse
      }
    });

    return this.sceneInstances;
  }

  #renderLoaderFallback(container) {
    container.innerHTML = `
      <div class="loader-dots-fallback">
        <span></span><span></span><span></span><span></span>
      </div>
    `;
  }
}
