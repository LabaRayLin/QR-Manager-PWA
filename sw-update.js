(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.QrSwUpdate = api;
  if (
    typeof module === 'undefined' &&
    typeof window !== 'undefined' &&
    typeof document !== 'undefined' &&
    typeof navigator !== 'undefined'
  ) {
    api.initSwUpdate();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_UPDATE_THROTTLE_MS = 60000;
  const REGISTER_FAILED_MESSAGE = '離線功能未啟用，仍可線上使用。';

  function initSwUpdate(deps = {}) {
    const win = Object.prototype.hasOwnProperty.call(deps, 'window') ? deps.window : globalThis.window;
    const doc = Object.prototype.hasOwnProperty.call(deps, 'document') ? deps.document : globalThis.document;
    const nav = Object.prototype.hasOwnProperty.call(deps, 'navigator') ? deps.navigator : globalThis.navigator;
    const loc = Object.prototype.hasOwnProperty.call(deps, 'location')
      ? deps.location
      : (win && win.location) || globalThis.location;
    const now = typeof deps.now === 'function' ? deps.now : () => Date.now();
    const updateThrottleMs = typeof deps.updateThrottleMs === 'number' && deps.updateThrottleMs >= 0
      ? deps.updateThrottleMs
      : DEFAULT_UPDATE_THROTTLE_MS;
    const swUrl = typeof deps.swUrl === 'string' && deps.swUrl ? deps.swUrl : 'sw.js';

    function reportStatus(message) {
      if (typeof deps.onStatus === 'function') {
        deps.onStatus(message);
        return;
      }
      if (win && typeof win.status === 'function') {
        win.status(message);
        return;
      }
      if (typeof globalThis.status === 'function') {
        globalThis.status(message);
        return;
      }
      if (doc && typeof doc.getElementById === 'function') {
        const el = doc.getElementById('status');
        if (el) {
          el.textContent = message;
          el.className = '';
        }
      }
    }

    if (!nav || !('serviceWorker' in nav) || !nav.serviceWorker || !loc || loc.protocol === 'file:') {
      return {
        active: false,
        ready: Promise.resolve(null),
        getBanner: () => null,
        clickUpdate: () => {},
        destroy: () => {}
      };
    }

    const sw = nav.serviceWorker;
    let registration = null;
    let hadControllerAtStart = Boolean(sw.controller);
    let userClickedUpdate = false;
    let reloaded = false;
    let lastUpdateCheckAt = 0;
    let bannerEl = null;
    let textEl = null;
    let buttonEl = null;

    function triggerReloadOnce() {
      if (reloaded) return;
      reloaded = true;
      if (loc && typeof loc.reload === 'function') {
        loc.reload();
      }
    }

    function handleUpdateClick() {
      if (win && typeof win.hasUnsavedStickerWork === 'function' && win.hasUnsavedStickerWork()) {
        const ask = typeof win.confirm === 'function' ? win.confirm.bind(win) : () => true;
        if (!ask('目前有已匯入的寄件單，重新整理後寄件單需重新匯入。確定要立即更新並重新整理嗎？')) {
          return;
        }
      }
      userClickedUpdate = true;
      if (registration && registration.waiting && typeof registration.waiting.postMessage === 'function') {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
      } else {
        triggerReloadOnce();
      }
    }

    function showBanner(message, mode) {
      if (!doc || typeof doc.createElement !== 'function') return;
      if (!bannerEl) {
        bannerEl = doc.createElement('div');
        bannerEl.id = 'swUpdateBanner';
        bannerEl.className = 'sw-update-banner';
        if (typeof bannerEl.setAttribute === 'function') {
          bannerEl.setAttribute('role', 'status');
          bannerEl.setAttribute('aria-live', 'polite');
        }
        textEl = doc.createElement('span');
        textEl.className = 'sw-update-text';
        buttonEl = doc.createElement('button');
        buttonEl.id = 'swUpdateReload';
        buttonEl.type = 'button';
        buttonEl.textContent = '重新整理';
        buttonEl.onclick = handleUpdateClick;
        if (typeof bannerEl.append === 'function') {
          bannerEl.append(textEl, buttonEl);
        } else if (typeof bannerEl.appendChild === 'function') {
          bannerEl.appendChild(textEl);
          bannerEl.appendChild(buttonEl);
        }
        if (doc.body) {
          if (typeof doc.body.prepend === 'function') {
            doc.body.prepend(bannerEl);
          } else if (typeof doc.body.appendChild === 'function') {
            doc.body.appendChild(bannerEl);
          }
        }
      }
      if (bannerEl.dataset) {
        bannerEl.dataset.mode = mode || 'update';
      }
      textEl.textContent = message;
      bannerEl.hidden = false;
    }

    function watchInstalling(worker) {
      if (!worker) return;
      const onStateChange = () => {
        if (worker.state === 'installed' && sw.controller) {
          showBanner('有新版本', 'update');
        }
      };
      if (typeof worker.addEventListener === 'function') {
        worker.addEventListener('statechange', onStateChange);
      }
      onStateChange();
    }

    function onControllerChange() {
      if (!hadControllerAtStart) {
        hadControllerAtStart = true;
        return;
      }
      if (userClickedUpdate) {
        triggerReloadOnce();
      } else {
        showBanner('另一個分頁已更新，請重新整理', 'other-tab');
      }
    }

    function onVisibilityChange() {
      if (!registration || !doc || doc.visibilityState !== 'visible') return;
      const current = now();
      if (current - lastUpdateCheckAt < updateThrottleMs) return;
      lastUpdateCheckAt = current;
      try {
        if (typeof registration.update === 'function') {
          Promise.resolve(registration.update()).catch(() => {});
        }
      } catch {}
    }

    if (typeof sw.addEventListener === 'function') {
      sw.addEventListener('controllerchange', onControllerChange);
    }
    if (doc && typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }

    const ready = Promise.resolve()
      .then(() => sw.register(swUrl, { updateViaCache: 'none' }))
      .then(reg => {
        if (!reg) return null;
        registration = reg;
        lastUpdateCheckAt = now();
        if (reg.waiting) {
          showBanner('有新版本', 'update');
        }
        if (reg.installing) {
          watchInstalling(reg.installing);
        }
        if (typeof reg.addEventListener === 'function') {
          reg.addEventListener('updatefound', () => {
            watchInstalling(reg.installing);
          });
        }
        return reg;
      })
      .catch(() => {
        reportStatus(REGISTER_FAILED_MESSAGE);
        return null;
      });

    function destroy() {
      if (typeof sw.removeEventListener === 'function') {
        sw.removeEventListener('controllerchange', onControllerChange);
      }
      if (doc && typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
    }

    return {
      active: true,
      ready,
      getBanner: () => bannerEl,
      clickUpdate: handleUpdateClick,
      destroy
    };
  }

  return {
    DEFAULT_UPDATE_THROTTLE_MS,
    REGISTER_FAILED_MESSAGE,
    initSwUpdate
  };
});
