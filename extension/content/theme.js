(() => {
  if (globalThis.faceitAuraThemeStarted) return;
  globalThis.faceitAuraThemeStarted = true;
  const root = document.documentElement;
  root.setAttribute("data-fa-pending", "");
  const reveal = () => {
    if (frame) {
      cancelAnimationFrame(frame);
      flush();
    }
    root.removeAttribute("data-fa-pending");
  };
  setTimeout(reveal, 450);
  let settings;
  let revision = null;
  let generation = 0;
  let stateRead = 0;
  let wallpaper = document.body?.querySelector(":scope > .fa-wallpaper[data-fa-owned]");
  let motion;
  let watching = false;
  let frame = 0;
  let surfacePath = location.pathname;
  let shellAncestors = new WeakSet();
  const hidden = new WeakSet();
  const branches = new Set();
  const dirty = new Set();
  const styled = new Set();
  const frosted = new Set();
  const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");
  const shellSelector = "#root,#__next,#app,main,[role='main'],#main-content,#content,#canvas-wrapper,#canvas-body," +
    "[data-testid='app-layout'],[data-testid='main-content'],[data-testid='matchroom-content']," +
    "[class*='styles__MainHolder-sc-5d25c638-'],[class*='Scoreboard__Main-']";
  const overlays = "dialog,[role='dialog'],[role='alertdialog'],[data-base-ui-popper-positioner],[data-radix-popper-content-wrapper]";
  const panels = "div,section,article,aside,header,nav,footer,table,thead,tbody,tr,td,th,[role='region'],[role='tabpanel']," + overlays;
  const actions = "button,a[role='button'],[class*='Button__StyledBase-']";
  const candidates = shellSelector + "," + panels + "," + actions;
  const restricted = "[data-fa-owned],[role='tooltip'],[role='menu'],[role='alert'],[role='img']," +
    "img,picture,svg,canvas,video,iframe,[data-result],[data-outcome],[data-rank],[data-rating]," +
    "[class*='Avatar__'],[data-testid*='avatar' i],[class*='recharts'],[data-chart],[data-testid*='chart' i]";
  const panelMark = "[data-fa-surface='panel'],[data-fa-surface='panel-gradient']";
  const marks = "[data-fa-surface],[data-fa-frost],[data-fa-native-accent]";
  const affectingStyle = /(?:^|;)\s*(?:background(?:-[\w-]+)?|display|visibility|color|border[\w-]*|box-shadow|opacity)\s*:[^;]*/gi;
  const visibilityStyle = /(?:^|;)\s*(?:display|visibility)\s*:[^;]*/gi;
  const runtimeActive = () => Boolean(chrome.runtime?.id);
  const glassActive = () => root.hasAttribute("data-fa-glass");

  function matchesIn(node, selector) {
    return node.matches(selector) ? [node, ...node.querySelectorAll(selector)] : node.querySelectorAll(selector);
  }

  function unstyle(node) {
    node.removeAttribute("data-fa-surface");
    node.removeAttribute("data-fa-frost");
    node.removeAttribute("data-fa-native-accent");
    styled.delete(node);
    frosted.delete(node);
  }

  function rgb(color) {
    return color.match(/^rgba?\(([^)]+)\)$/i)?.[1].match(/[\d.]+/g)?.map(Number) ?? [];
  }

  function dark([r, g, b, alpha = 1]) {
    return alpha >= .5 && Math.max(r, g, b) <= 80 && Math.max(r, g, b) - Math.min(r, g, b) <= 22;
  }

  function neutralGradient(image) {
    if (!image.includes("gradient(") || /(?:url|image-set|color|hsl|lab|lch|oklab|oklch)\(/i.test(image)) return false;
    const stops = image.match(/rgba?\([^)]+\)/gi) ?? [];
    return stops.some(stop => dark(rgb(stop))) && stops.every(stop => {
      const [r, g, b, alpha = 1] = rgb(stop);
      return alpha === 0 || Math.max(r, g, b) <= 80 && Math.max(r, g, b) - Math.min(r, g, b) <= 22;
    });
  }

  function orange(color) {
    const [r, g, b, alpha = 1] = rgb(color);
    return alpha > .5 && r >= 225 && g >= 60 && g <= 128 && b <= 60;
  }

  function inspect(node) {
    if (node.closest(restricted)) return null;
    const isAction = node.matches(actions);
    if (!isAction && node.closest("button,a:not([class*='Card']),input,textarea,select")) return null;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" && !root.hasAttribute("data-fa-pending")) {
      hidden.add(node);
      return null;
    }
    hidden.delete(node);
    if (isAction) {
      if (node.matches(":disabled,[aria-disabled='true']") || !node.closest(shellSelector + "," + overlays)) return null;
      const accent = orange(style.backgroundColor) ? "fill" :
        orange(style.color) || orange(style.borderTopColor) ? "outline" : "";
      return accent ? { accent } : null;
    }
    const solid = dark(rgb(style.backgroundColor));
    const gradient = neutralGradient(style.backgroundImage);
    if (node.matches(shellSelector) || shellAncestors.has(node)) {
      if (!node.closest(overlays) && (gradient || style.backgroundImage === "none")) {
        return { surface: gradient ? "shell-gradient" : "shell" };
      }
    }
    if (!gradient && (!solid || style.backgroundImage !== "none")) return null;
    const inOverlay = Boolean(node.closest(overlays));
    const tableCell = node.matches("td,th,tr,tbody,thead");
    const { offsetWidth: width, offsetHeight: height } = node;
    if (!width || !height || (!tableCell && (inOverlay ? width < 75 || height < 22 : width < 96 || height < 28))) return null;
    return { surface: gradient ? "panel-gradient" : "panel", inOverlay, frost: !node.closest("table") && width >= 120 && height >= 28 };
  }

  function flush() {
    frame = 0;
    if (!runtimeActive() || !glassActive()) return;
    const nodes = new Set(dirty);
    dirty.clear();
    const scopes = [...branches].filter(node => {
      if (!node.isConnected || node.closest(restricted)) return false;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        if (branches.has(parent)) return false;
      }
      return true;
    });
    branches.clear();
    for (const scope of scopes) {
      for (const shell of matchesIn(scope, shellSelector)) {
        if (shell.closest(overlays)) continue;
        for (let ancestor = shell.parentElement; ancestor && ancestor !== document.body && ancestor !== root;
          ancestor = ancestor.parentElement) {
          shellAncestors.add(ancestor);
          nodes.add(ancestor);
        }
      }
      for (const candidate of matchesIn(scope, candidates)) nodes.add(candidate);
    }
    // Read the original style after clearing only the markers on affected elements.
    for (const node of nodes) if (styled.has(node) || node.matches(marks)) unstyle(node);
    const paints = [];
    for (const node of nodes) {
      if (!node.isConnected || node === document.body || node === root) continue;
      const paint = inspect(node);
      if (paint) paints.push({ node, ...paint });
    }
    for (const { node, accent, surface } of paints) {
      if (accent) node.dataset.faNativeAccent = accent;
      else node.dataset.faSurface = surface;
      styled.add(node);
    }
    // Blur independently placed overlays first. Nested panels share the outer blur.
    for (const paint of paints) {
      const parentPanel = paint.node.parentElement?.closest(panelMark);
      if (paint.inOverlay && paint.frost && !parentPanel?.closest(overlays)) {
        paint.node.setAttribute("data-fa-frost", "");
        frosted.add(paint.node);
      }
    }
    for (const paint of paints) {
      if (!paint.inOverlay && paint.frost && frosted.size < 18 && !paint.node.parentElement?.closest(panelMark)) {
        paint.node.setAttribute("data-fa-frost", "");
        frosted.add(paint.node);
      }
    }
  }

  function queue() {
    if (!frame && glassActive()) frame = requestAnimationFrame(flush);
  }

  function seed() {
    if (!document.body || !glassActive()) return;
    branches.add(document.body);
    queue();
  }

  function resetSurfaces() {
    cancelAnimationFrame(frame);
    frame = 0;
    dirty.clear();
    branches.clear();
    shellAncestors = new WeakSet();
    for (const node of styled) unstyle(node);
  }

  function routeChanged() {
    if (location.pathname === surfacePath) return;
    surfacePath = location.pathname;
    // SPA replacements arrive through the observer. Only re-read layout shells
    // that can survive the transition with different page styles.
    if (!glassActive()) return;
    for (const shell of document.querySelectorAll(shellSelector)) {
      for (let node = shell; node && node !== document.body && node !== root; node = node.parentElement) dirty.add(node);
    }
    if (dirty.size) queue();
  }

  const observer = new MutationObserver(records => {
    if (!runtimeActive()) { observer.disconnect(); return; }
    if (!glassActive()) return;
    routeChanged();
    for (const record of records) {
      const node = record.target;
      if (record.type === "childList" && !Array.prototype.some.call(record.addedNodes, child => child.nodeType === 1) &&
        !Array.prototype.some.call(record.removedNodes, child => child.nodeType === 1)) continue;
      if (node.closest("[data-fa-owned]")) continue;
      if (node === document.head) {
        if ([...record.addedNodes, ...record.removedNodes].some(child => child.matches?.("style,link[rel='stylesheet']"))) seed();
        continue;
      }
      if (record.type === "attributes") {
        let visibilityChanged = false;
        if (record.attributeName === "style") {
          const current = node.getAttribute("style");
          const relevant = (style, pattern) => (style?.match(pattern) ?? []).join(";");
          if (relevant(record.oldValue, affectingStyle) === relevant(current, affectingStyle)) continue;
          visibilityChanged = relevant(record.oldValue, visibilityStyle) !== relevant(current, visibilityStyle);
        }
        if (node.matches(candidates)) dirty.add(node);
        if (visibilityChanged || hidden.has(node) || node === document.body || node.matches(overlays) ||
          ["role", "hidden", "open", "aria-hidden", "data-state", "data-open", "data-closed"].includes(record.attributeName)) branches.add(node);
        continue;
      }
      for (const child of record.addedNodes) {
        if (child.nodeType === 1 && !child.closest(restricted)) branches.add(child);
      }
      for (const child of record.removedNodes) {
        if (child.nodeType !== 1 || child.isConnected || child.hasAttribute("data-fa-owned")) continue;
        for (const orphan of matchesIn(child, marks)) unstyle(orphan);
      }
    }
    if (dirty.size || branches.size) queue();
  });

  const stylesheetLoaded = event => { if (event.target.matches?.("link[rel='stylesheet']")) seed(); };

  function watchSite() {
    if (watching || !document.body) return;
    watching = true;
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ["class", "style", "disabled", "aria-disabled", "role", "hidden", "open", "aria-hidden", "data-state", "data-open", "data-closed"] });
    if (document.head) observer.observe(document.head, { childList: true });
    document.addEventListener("load", stylesheetLoaded, true);
    window.navigation?.addEventListener("currententrychange", routeChanged);
    window.addEventListener("popstate", routeChanged);
    seed();
  }

  function stopWatching() {
    if (!watching) return;
    watching = false;
    observer.disconnect();
    document.removeEventListener("load", stylesheetLoaded, true);
    window.navigation?.removeEventListener("currententrychange", routeChanged);
    window.removeEventListener("popstate", routeChanged);
    resetSurfaces();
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
    watchSite();
    if (blob.type === "image/gif" && typeof ImageDecoder === "function") gif(blob, context, version);
  }

  function apply() {
    const themed = settings.enabled && settings.appearance;
    const glass = themed && settings.glass;
    const changedGlass = glass !== glassActive();
    root.toggleAttribute("data-fa-theme", themed);
    root.toggleAttribute("data-fa-glass", glass);
    root.toggleAttribute("data-fa-still", !canAnimate() || !settings.enabled);
    const rgb = settings.accent.slice(1).match(/../g).map(part => parseInt(part, 16) / 255);
    const luminance = rgb.map(part => part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4)
      .reduce((total, part, i) => total + part * [.2126, .7152, .0722][i], 0);
    const props = { accent: settings.accent, ink: luminance >= .179 ? "#141217" : "#fff",
      radius: settings.radius + "px", tint: settings.transparency / 100, "panel-blur": settings.panelBlur + "px",
      "panel-filter": settings.panelBlur > 0 ? `blur(${settings.panelBlur}px)` : "none",
      blur: settings.blur + "px", dim: settings.darkness / 100 };
    for (const [key, value] of Object.entries(props)) {
      const property = "--fa-" + key;
      if (!themed) root.style.removeProperty(property);
      else if (root.style.getPropertyValue(property) !== String(value)) root.style.setProperty(property, value);
    }
    if (settings.enabled) root.style.setProperty("--fa-glow", settings.intensity / 100);
    else root.style.removeProperty("--fa-glow");
    if (glass) {
      if (document.body) watchSite();
      else document.addEventListener("DOMContentLoaded", watchSite, { once: true });
      if (changedGlass) seed();
    } else if (changedGlass) stopWatching();
    const wanted = themed ? settings.wallpaper || (settings.builtinWallpaper ? "builtin" : "") : "";
    if (wanted === revision) return;
    revision = wanted;
    const version = ++generation;
    if (!wanted) {
      stopMotion();
      wallpaper?.remove();
      wallpaper = null;
      root.removeAttribute("data-fa-wallpaper");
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
