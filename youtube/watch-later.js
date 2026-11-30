// Adds a "Watch later" button to the watch page that saves the video to Linkding
// tagged `watch-later`. The save happens in background.js, the only context that
// can reach Linkding without tripping CORS; this script only draws the button.
// Shown only while the Linkding feature is switched on in the popup.

(function () {
  "use strict";

  const api = globalThis.browser ?? globalThis.chrome;
  const CONFIG_KEY = "ytPlaylistTools.config";
  const CACHE_KEY = "ytPlaylistTools.linkdingCache";
  const BTN_ID = "ypt-watch-later";
  const LABEL = "🔖 Watch later";
  const QUEUED = "✓ In watch later";
  // The channel row (avatar, name, Subscribe). Its id has held across the layout
  // changes that churned YouTube's class names; checked live on 30/11/2026.
  const ANCHOR = "ytd-watch-metadata #owner";
  let enabled = false;
  // Videos tagged `watch-later`, from the cache background.js keeps.
  let watchLaterIds = new Set();
  let observer = null;

  function videoId() {
    if (location.pathname !== "/watch") return null;
    const id = new URLSearchParams(location.search).get("v");
    return /^[\w-]{11}$/.test(id ?? "") ? id : null;
  }

  function injectStyles() {
    if (document.getElementById("ypt-watch-later-style")) return;
    const style = document.createElement("style");
    style.id = "ypt-watch-later-style";
    // Linkding purple, matching the "🔖 Linkding" thumbnail badge.
    style.textContent = `
      #${BTN_ID} {
        margin-left: 8px; padding: 0 16px; height: 36px; border: 0; border-radius: 18px;
        background: #5755d9; color: #fff; cursor: pointer;
        font: 500 14px/36px Roboto, Arial, sans-serif; white-space: nowrap;
      }
      #${BTN_ID}:hover:not(:disabled) { background: #4240d4; }
      #${BTN_ID}:disabled { opacity: .7; cursor: default; }
    `;
    (document.head ?? document.documentElement).appendChild(style);
  }

  /** Show whether the current video is already tagged; skipped while saving or showing an error. */
  function render(btn) {
    if (btn.dataset.state) return;
    const queued = watchLaterIds.has(videoId());
    const text = queued ? QUEUED : LABEL;
    if (btn.textContent !== text) btn.textContent = text; // no-op writes would re-trigger the observer
    btn.disabled = queued;
    btn.title = queued ? "Already tagged watch-later in Linkding" : "Save to Linkding with the watch-later tag";
  }

  async function onClick(e) {
    const btn = e.currentTarget;
    const id = videoId(); // read at click time: the button survives SPA navigation
    if (!id) return;
    btn.dataset.state = "busy";
    btn.disabled = true;
    btn.textContent = "Saving…";
    const title =
      document.querySelector("ytd-watch-metadata #title h1")?.textContent.trim() ||
      document.title.replace(/ - YouTube$/, "");
    let r;
    try {
      r = await api.runtime.sendMessage({ type: "ypt:linkding:watchLater", videoId: id, title });
    } catch {
      r = { ok: false, error: "no-reply" };
    }
    if (r?.ok) {
      watchLaterIds.add(id); // the background's cache write follows; this avoids a flicker
      delete btn.dataset.state;
      render(btn);
      return;
    }
    btn.dataset.state = "failed";
    btn.textContent = `✗ Failed (${r?.error ?? "unknown"})`;
    btn.title = "Check the Linkding settings in the Firefox Tools popup";
    setTimeout(() => {
      delete btn.dataset.state;
      render(btn);
    }, 4000);
  }

  /** Put the button in the channel row if this is a watch page and it is missing. */
  function ensureButton() {
    if (!enabled || !videoId()) return;
    const existing = document.getElementById(BTN_ID);
    if (existing) return render(existing); // also catches SPA navigation to another video
    const anchor = document.querySelector(ANCHOR);
    if (!anchor) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    render(btn);
    btn.addEventListener("click", onClick);
    anchor.appendChild(btn);
  }

  function start() {
    if (enabled) return;
    enabled = true;
    injectStyles();
    ensureButton();
    // The watch page renders its metadata after load and on every SPA navigation.
    observer = new MutationObserver(ensureButton);
    observer.observe(document.body, { childList: true, subtree: true });
  }

  function stop() {
    enabled = false;
    observer?.disconnect();
    observer = null;
    document.getElementById(BTN_ID)?.remove();
    document.getElementById("ypt-watch-later-style")?.remove();
  }

  function applyCache(cache) {
    watchLaterIds = new Set(Array.isArray(cache?.wlIds) ? cache.wlIds : []);
    const btn = document.getElementById(BTN_ID);
    if (btn) render(btn);
  }

  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[CACHE_KEY]) applyCache(changes[CACHE_KEY].newValue);
    if (!changes[CONFIG_KEY]) return;
    if (changes[CONFIG_KEY].newValue?.linkdingEnabled === true) start();
    else stop();
  });

  api.storage.local
    .get(CACHE_KEY)
    .then(({ [CACHE_KEY]: cache }) => applyCache(cache))
    .catch(() => {});

  api.storage.local
    .get(CONFIG_KEY)
    .then(({ [CONFIG_KEY]: cfg }) => {
      if (cfg?.linkdingEnabled === true) start();
    })
    .catch(() => {});
})();
