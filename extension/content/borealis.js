const padding = 14;

function outline({ left, top, right, bottom, width, height }, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  return `M${left + r} ${top} H${right - r} Q${right} ${top} ${right} ${top + r} ` +
    `V${bottom - r} Q${right} ${bottom} ${right - r} ${bottom} H${left + r} ` +
    `Q${left} ${bottom} ${left} ${bottom - r} V${top + r} Q${left} ${top} ${left + r} ${top} Z`;
}

export function createBorealis() {
  let layer;
  let frame = 0;
  let lastClip = "";
  const cards = new Map();

  function paint() {
    frame = 0;
    if (!layer?.isConnected || document.hidden) return;
    const width = document.documentElement.clientWidth;
    const height = document.documentElement.clientHeight;
    const holes = [];
    for (const [card, entry] of cards) {
      if (!entry.visible) {
        if (entry.light && !entry.light.hidden) entry.light.hidden = true;
        continue;
      }
      const bounds = card.getBoundingClientRect();
      const visible = bounds.width && bounds.height &&
        bounds.right > 0 && bounds.bottom > 0 && bounds.left < width && bounds.top < height;
      if (visible) {
        entry.radius ??= parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0;
        holes.push(outline(bounds, entry.radius));
        if (entry.light) {
          const { left, top, width, height } = bounds;
          if (entry.left !== left || entry.top !== top) {
            entry.light.style.transform = `translate(${left - padding}px, ${top - padding}px)`;
            Object.assign(entry, { left, top });
          }
          if (entry.width !== width || entry.height !== height) {
            entry.light.style.width = width + 2 * padding + "px";
            entry.light.style.height = height + 2 * padding + "px";
            Object.assign(entry, { width, height });
          }
        }
      }
      if (entry.light && entry.light.hidden === Boolean(visible)) entry.light.hidden = !visible;
    }
    // All visible cards are cut out of the same viewport layer, including neighboring cards.
    const clip = `path(evenodd, "M0 0 H${width} V${height} H0 Z ${holes.join(" ")}")`;
    if (clip !== lastClip) layer.style.clipPath = lastClip = clip;
  }

  function schedule() {
    if (layer?.isConnected && !frame) frame = requestAnimationFrame(paint);
  }

  const size = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const entry = cards.get(target);
      if (entry) entry.radius = undefined;
    }
    schedule();
  });
  const visibility = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const entry = cards.get(target);
      if (entry) entry.visible = isIntersecting;
    }
    schedule();
  });

  function clear() {
    if (!layer) return;
    layer.remove();
    layer = null;
    lastClip = "";
    size.disconnect();
    visibility.disconnect();
    cards.clear();
    cancelAnimationFrame(frame);
    frame = 0;
    window.removeEventListener("resize", schedule);
    window.removeEventListener("scroll", schedule, true);
    document.removeEventListener("visibilitychange", schedule);
  }

  return {
    sync(nodes) {
      if (!nodes.some(node => node.hasAttribute("data-fa-glow"))) return clear();
      if (!layer?.isConnected) {
        clear();
        layer = document.createElement("div");
        layer.className = "fa-borealis-layer";
        layer.dataset.faOwned = "";
        layer.setAttribute("aria-hidden", "true");
        document.documentElement.append(layer);
        window.addEventListener("resize", schedule, { passive: true });
        window.addEventListener("scroll", schedule, { capture: true, passive: true });
        document.addEventListener("visibilitychange", schedule);
      }
      const current = new Set(nodes);
      for (const [card, entry] of cards) {
        if (current.has(card)) continue;
        entry.light?.remove();
        size.unobserve(card);
        visibility.unobserve(card);
        cards.delete(card);
      }
      for (const card of current) {
        if (!cards.has(card)) {
          cards.set(card, { visible: false, light: null });
          size.observe(card);
          visibility.observe(card);
        }
        const entry = cards.get(card);
        entry.radius = undefined;
        const tier = card.dataset.faGlow;
        if (tier && !entry.light) {
          entry.light = document.createElement("span");
          entry.light.className = "fa-borealis";
          entry.light.hidden = true;
          entry.left = entry.top = entry.width = entry.height = undefined;
          layer.append(entry.light);
        } else if (!tier && entry.light) {
          entry.light.remove();
          entry.light = null;
        }
        if (entry.light && entry.light.dataset.tier !== tier) entry.light.dataset.tier = tier;
      }
      schedule();
    }
  };
}
