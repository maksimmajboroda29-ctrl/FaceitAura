if (!globalThis.faceitAuraStarted) {
  globalThis.faceitAuraStarted = true;
  const start = () => import(chrome.runtime.getURL("content/main.js")).catch(error => {
    if (chrome.runtime?.id) console.error("FACEIT extension initialization failed", error);
  });
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true });
}
