/**
 * app.js
 * Clean homepage controller (index.html).
 */

import { AudioManager } from './audioManager.js';
import { LottieManager } from './lottieManager.js';
import { RouteManager } from './routeManager.js';
import { initSharedChrome, populateMenuDrawer, updateRollingTicket } from './uiController.js';

document.addEventListener('DOMContentLoaded', async () => {
  const audio = new AudioManager();
  const lottie = new LottieManager();
  const route = new RouteManager();

  initSharedChrome(audio);
  lottie.initVillageScene(document.querySelector('.splash-screen') || document);

  const heroBunnyBtn = document.getElementById('hero-bunny-btn');
  heroBunnyBtn?.addEventListener('click', () => {
    audio.playSfx('arrive');
    heroBunnyBtn.classList.remove('is-excited');
    void heroBunnyBtn.offsetWidth;
    heroBunnyBtn.classList.add('is-excited');
  });

  const countdownEl = document.getElementById('splash-countdown');
  const updateCountdown = () => {
    updateRollingTicket(countdownEl, route.getCountdownParts());
  };
  updateCountdown();
  setInterval(updateCountdown, 1000);
  window.addEventListener('easter:debugdate', updateCountdown);

  const menuGrid = document.getElementById('menu-cards-grid');
  try {
    await route.load();
    populateMenuDrawer(menuGrid, route.landmarks);
  } catch {
    populateMenuDrawer(menuGrid, []);
  }
});
