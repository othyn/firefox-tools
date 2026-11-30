// Adds a "Watch later" button to the watch page that saves the video to Linkding
// tagged `watch-later`. The save happens in background.js, the only context that
// can reach Linkding without tripping CORS; this script only draws the button.
// Shown only while the Linkding feature is switched on in the popup.

(function () {
  "use strict";

  const api = globalThis.browser ?? globalThis.chrome;
  const CONFIG_KEY = "ytPlaylistTools.config";
  const BTN_ID = "ypt-watch-later";
  const LABEL = "🔖 Watch later";
  // The channel row (avatar, name, Subscribe). Its id has held across the layout
  // changes that churned YouTube's class names; checked live on 30/11/2026.
  const ANCHOR = "ytd-watch-metadata #owner";
  const RESULT_TEXT = {
    created: "✓ Saved to watch later",
    tagged: "✓ Tagged watch-later",
    already: "✓ Already in watch later",
  };

  let enabled = false;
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
    // Linkding purple, matching the "Saved in Linkding" thumbnail badge.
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

  function reset(btn) {
    btn.disabled = false;
    btn.textContent = LABEL;
    btn.title = "Save to Linkding with the watch-later tag";
  }

  async function onClick(e) {
    const btn = e.currentTarget;
    const id = videoId(); // read at click time: the button survives SPA navigation
    if (!id) return;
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
    btn.textContent = r?.ok ? RESULT_TEXT[r.result] : `✗ Failed (${r?.error ?? "unknown"})`;
    btn.title = r?.ok ? "" : "Check the Linkding settings in the Firefox Tools popup";
    setTimeout(() => reset(btn), 4000);
  }

  /** Put the button in the channel row if this is a watch page and it is missing. */
  function ensureButton() {
    if (!enabled || !videoId() || document.getElementById(BTN_ID)) return;
    const anchor = document.querySelector(ANCHOR);
    if (!anchor) return;
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    reset(btn);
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

  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[CONFIG_KEY]) return;
    if (changes[CONFIG_KEY].newValue?.linkdingEnabled === true) start();
    else stop();
  });

  api.storage.local
    .get(CONFIG_KEY)
    .then(({ [CONFIG_KEY]: cfg }) => {
      if (cfg?.linkdingEnabled === true) start();
    })
    .catch(() => {});
})();
