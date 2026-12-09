(() => {
  if (globalThis.faceitAuraThemeStarted) return;
  globalThis.faceitAuraThemeStarted = true;
  const root = document.documentElement;
  root.setAttribute("data-fa-pending", "");
  const reveal = () => root.removeAttribute("data-fa-pending");
  setTimeout(reveal, 450);
  let settings;
  let revision = null;
  let generation = 0;
  let stateRead = 0;
  let wallpaper = document.body?.querySelector(":scope > .fa-wallpaper[data-fa-owned]");
  let motion;
  let paintTimer;
  let watching = false;
  const surfaces = new Map();
  const accents = new Set();
  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  const shellSelector = "#root,#__next,#app,main,[role='main'],#main-content,#content," +
    "[data-testid='app-layout'],[data-testid='main-content'],[data-testid='matchroom-content']";
  const nativePanel = "aside,header,[data-testid='sidebar-navigation'],[data-testid='matchroom-summary']," +
    "[data-testid='player-card'],[data-testid='matchroom-player'],[data-testid='roster-player'],[data-player-id]";

  function removeSurface(node) {
    node.removeAttribute("data-fa-surface");
    node.style.removeProperty("--fa-surface-rgb");
  }

  function classify(node, kind, found) {
    if (!node || node === document.body || node === root || node.closest("[data-fa-owned],dialog,[role='dialog'],footer")) return;
    const previous = surfaces.get(node);
    if (previous?.kind === kind && !previous.dirty) {
      found.set(node, previous);
      return;
    }
    if (previous) removeSurface(node);
    const style = getComputedStyle(node);
    const channels = style.backgroundColor.match(/[\d.]+/g)?.map(Number);
    const rgb = channels?.slice(0, 3);
    const neutralDark = rgb?.length === 3 && Math.max(...rgb) <= 86 && Math.max(...rgb) - Math.min(...rgb) <= 28;
    const gradient = style.backgroundImage !== "none" && !style.backgroundImage.includes("url(");
    if (kind === "candidate" && (!neutralDark || (channels[3] ?? 1) < .68 ||
      style.backgroundImage !== "none")) return;
    if (kind === "panel" && (!neutralDark || (channels[3] ?? 1) < .2)) return;
    const surface = kind === "shell" ? (gradient ? "shell-gradient" : "shell") : "panel";
    if (surface === "panel") node.style.setProperty("--fa-surface-rgb", rgb.join(" "));
    node.dataset.faSurface = surface;
    found.set(node, { kind });
  }

  function paintSurfaces() {
    paintTimer = null;
    paintAccents();
    if (!root.hasAttribute("data-fa-wallpaper")) return;
    const found = new Map();
    const primary = [...document.querySelectorAll(shellSelector)].slice(0, 16);
    if (!primary.length && document.body) {
      primary.push(...[...document.body.children].filter(node => node.childElementCount &&
        node.getBoundingClientRect().width >= innerWidth * .65).slice(0, 4));
    }
    for (const node of primary) {
      for (let parent = node; parent && parent !== document.body && parent !== root; parent = parent.parentElement) {
        if (!found.has(parent)) classify(parent, "shell", found);
      }
    }
    for (const node of [...document.querySelectorAll(nativePanel)].slice(0, 55)) {
      if (!found.has(node)) classify(node, "panel", found);
    }
    const candidates = [...new Set(primary.flatMap(node => [
      ...node.children, ...[...node.children].flatMap(child => [...child.children])
    ]))].slice(0, 140);
    for (const node of candidates) {
      if (found.has(node) || !node.matches("div,section,article,main,aside,nav")) continue;
      const box = node.getBoundingClientRect();
      if (box.width >= innerWidth * .36 && box.height >= 65) classify(node, "candidate", found);
    }
    for (const node of surfaces.keys()) if (!found.has(node)) removeSurface(node);
    surfaces.clear();
    for (const [node, entry] of found) surfaces.set(node, entry);
  }

  function paintAccents() {
    const room = root.hasAttribute("data-fa-theme") && /\/cs2\/room\//i.test(location.pathname);
    const region = room && document.querySelector("#canvas-body,main,[role='main']");
    const next = new Set();
    if (region) {
      const orange = value => {
        const [r, g, b, alpha = 1] = value.match(/[\d.]+/g)?.map(Number) ?? [];
        return alpha > .5 && r >= 225 && g >= 48 && g <= 126 && b <= 60;
      };
      for (const node of region.querySelectorAll("button,a[role='button'],[class*='Button__StyledBase-']")) {
        if (node.closest("[data-fa-owned],dialog,[role='dialog']") || node.matches(":disabled,[aria-disabled='true']")) continue;
        if (accents.has(node)) {
          next.add(node);
          continue;
        }
        const style = getComputedStyle(node);
        const kind = orange(style.backgroundColor) ? "fill"
          : orange(style.color) || orange(style.borderTopColor) ? "outline" : "";
        if (kind) {
          node.dataset.faNativeAccent = kind;
          next.add(node);
        }
      }
    }
    for (const node of accents) if (!next.has(node)) node.removeAttribute("data-fa-native-accent");
    accents.clear();
    for (const node of next) accents.add(node);
  }

  function queueSurfaces() {
    if (!paintTimer && root.hasAttribute("data-fa-theme")) paintTimer = setTimeout(paintSurfaces, 60);
  }

  function watchSite() {
    if (watching || !document.body) return;
    watching = true;
    const observer = new MutationObserver(records => {
      if (!root.hasAttribute("data-fa-theme")) return;
      for (const record of records) {
        if (record.target.closest?.("[data-fa-owned]")) continue;
        if (record.type === "attributes") {
          const saved = surfaces.get(record.target);
          if (saved) saved.dirty = true;
          if (accents.delete(record.target)) record.target.removeAttribute("data-fa-native-accent");
          queueSurfaces();
        } else if ([...record.addedNodes, ...record.removedNodes].some(node =>
          node.nodeType === 1 && !node.hasAttribute("data-fa-owned"))) queueSurfaces();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true,
      attributeFilter: ["class", "disabled", "aria-disabled"] });
    window.addEventListener("resize", queueSurfaces, { passive: true });
    window.navigation?.addEventListener("currententrychange", queueSurfaces);
  }

  function dataBlob(data) {
    const [, format, base64] = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/s.exec(data);
    return new Blob([Uint8Array.fromBase64 ? Uint8Array.fromBase64(base64) :
      Uint8Array.from(atob(base64), char => char.charCodeAt(0))], { type: format });
  }

  function stopMotion() {
    if (!motion) return;
    clearTimeout(motion.timer);
    motion.decoder.close();
    motion = null;
  }

  function canAnimate() {
    return settings?.animations && !document.hidden && !motionPreference.matches;
  }

  async function gif(blob, context, version) {
    const decoder = new ImageDecoder({ data: blob.stream(), type: blob.type });
    const playback = { decoder, timer: null };
    motion = playback;
    try {
      await decoder.tracks.ready;
      const track = decoder.tracks.selectedTrack;
      if (!track?.animated) { if (motion === playback) stopMotion(); return; }
      let frame = 0;
      let decoding = false;
      async function next() {
        try {
          if (generation !== version || motion !== playback || !canAnimate() || decoding) return;
          decoding = true;
          const { image } = await decoder.decode({ frameIndex: frame });
          if (motion === playback && canAnimate()) context.drawImage(image, 0, 0);
          const delay = Math.max(40, (image.duration || 100_000) / 1000);
          image.close();
          if (motion !== playback) return;
          if (++frame >= track.frameCount) frame = 0;
          playback.timer = setTimeout(next, delay);
        } catch { if (motion === playback) stopMotion(); }
        finally { decoding = false; }
      }
      playback.resume = () => {
        clearTimeout(playback.timer);
        if (canAnimate()) next();
      };
      next();
    } catch { if (motion === playback) stopMotion(); }
  }

  async function loadWallpaper(wanted, version) {
    let blob;
    if (wanted === "builtin") {
      const response = await fetch(chrome.runtime.getURL("assets/sakura.webp"));
      if (!response.ok) return;
      blob = await response.blob();
    } else {
      const reply = await chrome.runtime.sendMessage({ type: "wallpaper" });
      if (!reply?.ok || reply.data?.revision !== wanted || !reply.data.image) return;
      blob = dataBlob(reply.data.image);
    }
    if (version !== generation) return;
    const image = await createImageBitmap(blob);
    if (!document.body) await new Promise(resolve => {
      const observer = new MutationObserver(() => {
        if (!document.body) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(root, { childList: true });
    });
    if (version !== generation || !document.body) { image.close(); return; }
    const layer = document.createElement("div");
    layer.className = "fa-wallpaper";
    layer.dataset.faOwned = "";
    layer.setAttribute("aria-hidden", "true");
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d", { alpha: false });
    context.drawImage(image, 0, 0);
    image.close();
    layer.append(canvas);
    stopMotion();
    if (wallpaper?.isConnected) wallpaper.replaceWith(layer);
    else document.body.prepend(layer);
    wallpaper = layer;
    root.setAttribute("data-fa-wallpaper", "");
    paintSurfaces();
    watchSite();
    if (blob.type === "image/gif" && typeof ImageDecoder === "function") gif(blob, context, version);
  }

  function apply() {
    const themed = settings.enabled && settings.appearance;
    root.toggleAttribute("data-fa-theme", themed);
    root.toggleAttribute("data-fa-still", !canAnimate() || !settings.enabled);
    const rgb = settings.accent.slice(1).match(/../g).map(part => parseInt(part, 16) / 255);
    const luminance = rgb.map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
      .reduce((total, part, i) => total + part * [.2126, .7152, .0722][i], 0);
    const props = { accent: settings.accent, ink: luminance >= .179 ? "#141217" : "#fff",
      radius: settings.radius + "px", tint: settings.transparency / 100,
      blur: settings.blur + "px", dim: settings.darkness / 100 };
    for (const [key, value] of Object.entries(props)) {
      if (themed) root.style.setProperty("--fa-" + key, value);
      else root.style.removeProperty("--fa-" + key);
    }
    if (settings.enabled) root.style.setProperty("--fa-glow", settings.intensity / 100);
    else root.style.removeProperty("--fa-glow");
    if (themed) {
      if (document.body) watchSite();
      else document.addEventListener("DOMContentLoaded", watchSite, { once: true });
      queueSurfaces();
    } else paintAccents();
    const wanted = themed ? settings.wallpaper || (settings.builtinWallpaper ? "builtin" : "") : "";
    if (wanted === revision) return;
    revision = wanted;
    const version = ++generation;
    if (!wanted) {
      stopMotion();
      wallpaper?.remove();
      wallpaper = null;
      root.removeAttribute("data-fa-wallpaper");
      for (const node of surfaces.keys()) removeSurface(node);
      surfaces.clear();
      reveal();
    } else loadWallpaper(wanted, version).then(() => {
      if (generation === version) reveal();
    }).catch(() => {
      if (generation === version) { revision = ""; reveal(); }
    });
  }

  async function sync() {
    const version = ++stateRead;
    try {
      const reply = await chrome.runtime.sendMessage({ type: "appearance-state" });
      if (version !== stateRead || !reply?.ok || !reply.data) return;
      const wasAnimated = canAnimate();
      settings = reply.data;
      apply();
      if (!settings.enabled || !settings.appearance || !settings.wallpaper && !settings.builtinWallpaper) reveal();
      if (wasAnimated !== canAnimate()) motion?.resume?.();
    } catch { /* Extension reload invalidated the old document context. */ }
  }

  function visibility() {
    if (!settings) return;
    root.toggleAttribute("data-fa-still", !canAnimate() || !settings.enabled);
    motion?.resume?.();
  }
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === chrome.runtime.id && message.type === "changed") sync();
  });
  document.addEventListener("visibilitychange", visibility);
  motionPreference.addEventListener("change", visibility);
  window.addEventListener("pageshow", event => { if (event.persisted) sync(); });
  window.addEventListener("pagehide", event => { if (!event.persisted) stopMotion(); });
  sync();
})();
