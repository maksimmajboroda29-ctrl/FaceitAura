import { request } from "../shared/rpc.js";
import { HORIZONS, targetProbability } from "../shared/elo-forecast.js";
import { translator } from "../shared/i18n.js";
import { mainRegion } from "./adapter.js";
import { button, element, fixed, formView, owned, signed, status, warning } from "./view.js";

const percent = (value, language) => Number.isFinite(value) ?
  new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 }).format(value) : "—";

function chart(root, steps, t, signal) {
  const canvas = element("canvas", "fa-elo-chart");
  canvas.setAttribute("aria-hidden", "true");
  const control = element("input");
  control.type = "range";
  control.min = "0";
  control.setAttribute("aria-label", t("eloChartStep"));
  const readout = element("output", "fa-label");
  const figure = element("figure", "fa-elo-figure fa-record-card");
  figure.append(element("figcaption", "", t("eloChart")), canvas, control, readout);
  root.append(figure);
  const context = canvas.getContext("2d");
  let horizon = HORIZONS[0];
  let hovered = false;
  function draw() {
    const selected = Number(control.value);
    const point = steps[selected];
    readout.textContent = t("eloChartStep") + " " + selected + " · " + point.lower + " / " + point.expected + " / " + point.upper;
    if (!context || !canvas.clientWidth) return;
    const ratio = Math.min(2, devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pixelWidth = Math.round(width * ratio);
    const pixelHeight = Math.round(height * ratio);
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const range = steps.slice(0, horizon + 1);
    const low = Math.min(...range.map(value => Math.min(value.lower, value.expected)));
    const high = Math.max(low + 10, ...range.map(value => Math.max(value.upper, value.expected)));
    const accent = getComputedStyle(figure).getPropertyValue("--fa-accent").trim() || "#e99bb8";
    const left = 45;
    const right = 10;
    const x = index => left + index * (width - left - right) / horizon;
    const y = value => 10 + (high - value) * (height - 36) / (high - low);
    context.font = "11px system-ui";
    context.fillStyle = "#e1dfe7";
    context.strokeStyle = "#ffffff24";
    for (const value of [low, (low + high) / 2, high]) {
      context.beginPath();
      context.moveTo(left, y(value));
      context.lineTo(width - right, y(value));
      context.stroke();
      context.fillText(String(Math.round(value)), 1, y(value) + 4);
    }
    context.fillText("0", left, height - 5);
    context.fillText(String(horizon), width - right - 13, height - 5);
    context.beginPath();
    context.moveTo(x(0), y(range[0].upper));
    range.forEach((value, index) => context.lineTo(x(index), y(value.upper)));
    for (let index = horizon; index >= 0; index--) context.lineTo(x(index), y(range[index].lower));
    context.closePath();
    context.fillStyle = accent;
    context.globalAlpha = .22;
    context.fill();
    context.globalAlpha = 1;
    context.beginPath();
    context.moveTo(x(0), y(range[0].expected));
    range.forEach((value, index) => context.lineTo(x(index), y(value.expected)));
    context.lineWidth = 2;
    context.strokeStyle = accent;
    context.stroke();
    context.beginPath();
    context.arc(x(selected), y(point.expected), hovered ? 5 : 4, 0, Math.PI * 2);
    context.fill();
  }
  let frame = 0;
  const queue = () => {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  };
  const resize = new ResizeObserver(queue);
  resize.observe(canvas);
  const theme = new MutationObserver(queue);
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  signal.addEventListener("abort", () => { resize.disconnect(); theme.disconnect(); cancelAnimationFrame(frame); }, { once: true });
  canvas.addEventListener("pointermove", event => {
    if (event.pointerType === "touch" || canvas.clientWidth <= 55) return;
    const point = Math.max(0, Math.min(horizon, Math.round((event.offsetX - 45) * horizon / (canvas.clientWidth - 55))));
    if (hovered && Number(control.value) === point) return;
    hovered = true;
    control.value = point;
    queue();
  });
  canvas.addEventListener("pointerleave", () => { hovered = false; queue(); });
  control.addEventListener("input", queue);
  return next => { horizon = next; control.max = next; control.value = next; queue(); };
}

function forecastView(data, settings, openSettings, signal) {
  const { player, forecast, aura, auraCount, form } = data;
  const t = translator(settings.language);
  const node = element("div", "fa-detail-stack");
  const grid = element("div", "fa-record-grid fa-elo-grid");
  const metric = (parent, label, value, note) => {
    const card = element("article", "fa-record-card");
    const number = element("strong", "fa-record-value", value);
    card.append(element("h3", "", t(label)), number);
    if (note) card.append(element("small", "fa-label", note));
    parent.append(card);
    return number;
  };
  node.append(element("p", "fa-label", player.nickname), grid);
  metric(grid, "currentElo", fixed(player.elo));
  metric(grid, "faceitLevel", fixed(player.level));
  metric(grid, "eloAura30", fixed(aura, 2), auraCount + "/30 · " + t("matches"));
  metric(grid, "recentForm", t(form.state ?? "insufficient"), Number.isFinite(form.winrate) ?
    t("lastFive") + " · " + percent(form.winrate, settings.language) : undefined);
  const { steps, evidence, estimated, assumedChange } = forecast;
  if (!steps) {
    node.append(status(t(player.calibrating ? "eloCalibration" : !player.elo ? "eloMissing" : "eloFewResults")
      .replace("{minimum}", evidence.minimum)));
  } else {
    const controls = element("div", "fa-periods");
    const summary = element("div", "fa-record-grid fa-elo-grid");
    node.append(controls, summary);
    const values = ["chances", "delta", "eloPessimistic", "eloAverage", "eloOptimistic"].map(label => metric(summary, label, "—"));
    const selectChart = chart(node, steps, t, signal);
    const targetBox = element("div", "fa-record-card fa-elo-target");
    const label = element("label", "", t("eloTarget"));
    const input = element("input");
    input.type = "number";
    input.min = "1";
    input.step = "1";
    input.value = player.elo + 100;
    label.append(input);
    const chance = element("output", "fa-record-value");
    chance.setAttribute("aria-live", "polite");
    targetBox.append(label, element("span", "fa-label", t("eloTargetChance")), chance);
    node.append(targetBox);
    let horizon = HORIZONS[0];
    const updateChance = () => { chance.textContent = percent(targetProbability(steps[horizon], input.valueAsNumber), settings.language); };
    input.addEventListener("input", updateChance);
    const select = next => {
      horizon = next;
      for (const control of controls.children) control.setAttribute("aria-pressed", String(+control.dataset.horizon === next));
      const { expected, lower, upper, increase } = steps[next];
      [percent(increase, settings.language), signed(expected - player.elo), lower, expected, upper]
        .forEach((value, i) => { values[i].textContent = value; });
      selectChart(next);
      updateChance();
    };
    for (const horizon of HORIZONS) {
      const control = button(horizon + " " + t("matches"), () => select(horizon));
      control.dataset.horizon = horizon;
      controls.append(control);
    }
    select(horizon);
    if (estimated.win || estimated.loss) {
      const key = estimated.win && estimated.loss ? "eloAssumeBoth" : estimated.win ? "eloAssumeWin" : "eloAssumeLoss";
      node.append(status(t(key).replaceAll("{delta}", assumedChange)));
    }
    node.append(element("p", "fa-label", t("eloMethod")));
  }
  node.append(element("p", "fa-label", t("eloSample") + " · " + evidence.results + "  |  " +
    t("eloCoverage") + " · " + evidence.changes));
  if (settings.form) {
    const details = element("details", "fa-record-card");
    const history = element("summary", "", "Aura Form");
    details.append(history);
    history.addEventListener("click", () => details.append(formView({ form }, t)), { once: true });
    node.append(details);
  }
  if (data.error) node.append(warning(data.error, settings, openSettings));
  return node;
}

export function createForecastPage(getSettings, getNickname, openSettings, onChange) {
  let active;
  function close(restoreFocus = true) {
    if (!active) return;
    const { host, node, trigger, controller } = active;
    active = null;
    controller.abort();
    host.removeAttribute("data-fa-records-host");
    node.remove();
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
    onChange();
  }
  function open(trigger) {
    if (active?.node.isConnected) return true;
    close(false);
    const host = mainRegion();
    if (!host) return false;
    const settings = getSettings();
    const t = translator(settings.language);
    const node = owned(element("section", "fa-records-page fa-elo-page"));
    node.id = "fa-elo-page";
    node.setAttribute("aria-labelledby", "fa-elo-heading");
    const header = element("header", "fa-record-head");
    const heading = element("h2", "", t("forecast"));
    heading.id = "fa-elo-heading";
    const dismiss = button(t("close"), () => close());
    header.append(heading, dismiss);
    const content = element("div", "fa-detail-stack");
    const controller = new AbortController();
    const { signal } = controller;
    active = { host, node, controller, trigger, path: location.pathname };
    let recoveryAttempts = 0;
    let timer;
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
    async function load() {
      clearTimeout(timer);
      content.replaceChildren(status(t("loading")));
      try {
        const data = await request({ type: "forecast", nickname: getNickname() }, { signal });
        if (!signal.aborted) content.replaceChildren(forecastView(data, settings, openSettings, signal));
      } catch (error) {
        if (signal.aborted) return;
        const retry = button(t("recordsRetry"), load);
        const delay = Math.max(750, error?.retryAt - Date.now() || 2000);
        retry.disabled = error?.retryAt > Date.now();
        const auto = ["warming", "unavailable"].includes(error?.code) && recoveryAttempts++ < 3;
        if (retry.disabled || auto) {
          timer = setTimeout(() => {
            retry.disabled = false;
            if (auto && !document.hidden) load();
          }, Math.min(delay, 2147483647));
        }
        content.replaceChildren(warning(error, settings, openSettings), retry);
      }
    }
    node.append(header, content);
    host.prepend(node);
    host.setAttribute("data-fa-records-host", "");
    node.scrollIntoView({ block: "start" });
    dismiss.focus({ preventScroll: true });
    onChange();
    load();
    return true;
  }
  return { open, close, sync() {
    if (active && (!active.node.isConnected || active.path !== location.pathname)) close(false);
  }, get opened() { return Boolean(active); } };
}
