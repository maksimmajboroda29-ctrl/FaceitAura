import { CARD_METRICS, DEFAULTS, IMAGE_LIMIT, WALLPAPER_ASSET, decodeImage, encodeImage, imageMime, ranges } from "../shared/config.js";
import { errorText, translator } from "../shared/i18n.js";
import { request, send } from "../shared/rpc.js";

const app = document.querySelector("#app");
const state = { settings: { ...DEFAULTS }, connection: {} };
const sections = ["appearance", "statistics", "rating", "prediction", "performance"];
const labels = { appearance: "themeEnabled", statistics: "statsToggle", rating: "Aura Rating",
  borealis: "Aura Borealis", predict: "Aura Predict", rival: "Aura Rival", mvp: "Aura MVP", form: "Aura Form" };
const imageAccept = "image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif";
const requestedSection = location.hash.slice(1);
let active = sections.includes(requestedSection) ? requestedSection : "appearance";
let t = translator(state.settings.language);
let controls;
let feedback;
let shortcuts;
let preview;
let thumb;
let previewRevision;
let pending = Promise.resolve();
let notification;
let healthRequest;
let healthTimer;

function node(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

function action(text, callback, style = "button") {
  const el = node("button", style, text);
  el.type = "button";
  el.addEventListener("click", callback);
  return el;
}

function notify(message, error = false) {
  clearTimeout(notification);
  feedback.textContent = message;
  feedback.classList.toggle("error", error);
  if (!error) notification = setTimeout(() => { feedback.textContent = ""; }, 4000);
}

function showError(error) {
  notify(errorText(error, t, state.settings.language), true);
}

function update(action) {
  pending = pending.catch(() => {}).then(action).then(next => {
    if (!next) return;
    const language = state.settings.language;
    state.settings = next;
    if (language !== next.language || !app.querySelector(".settings-body")) render();
    else sync();
  });
  pending.catch(showError);
  return pending;
}

function save(key, value) {
  return update(() => send("settings", { patch: { [key]: value } }));
}

function control(key, type, display = labels[key] ?? key) {
  const label = node("label", "field" + (type === "range" ? " slider-field" : ""));
  const title = node("span", "field-title", t(display));
  const input = node("input");
  input.name = key;
  input.type = type;
  let out;
  if (type === "checkbox") {
    input.className = "switch";
  } else if (type === "range") {
    input.min = 0;
    input.max = ranges[key];
    out = node("output", "range-value");
    input.addEventListener("input", () => {
      out.value = measure(key, +input.value);
      drawPreview({ ...state.settings, [key]: +input.value });
    });
  } else if (type === "color") {
    out = node("output", "range-value");
    input.addEventListener("input", () => {
      out.value = input.value.toUpperCase();
      drawPreview({ ...state.settings, [key]: input.value });
    });
  }
  input.addEventListener("change", () => {
    const value = type === "checkbox" ? input.checked : type === "range" ? +input.value : input.value;
    save(key, value).catch(() => {});
  });
  controls.set(key, { input, out });
  if (type === "range") {
    const line = node("span", "range-label");
    line.append(title, out);
    label.append(line, input);
  } else label.append(title, ...(out ? [out] : []), input);
  return label;
}

const measure = (key, value) => value + (["blur", "panelBlur", "radius"].includes(key) ? " px" : "%");

async function testImage(data) {
  const blob = decodeImage(data);
  const bitmap = await createImageBitmap(blob).catch(() => { throw { code: "image" }; });
  const { width, height } = bitmap;
  bitmap.close();
  if (!width || !height || width * height > 12_000_000) {
    throw { code: "image" };
  }
}

function fileButton(text, accept, load) {
  const input = node("input");
  input.type = "file";
  input.accept = accept;
  input.hidden = true;
  const button = action(text, () => input.click());
  input.addEventListener("change", async () => {
    if (!input.files.length) return;
    const file = input.files[0];
    input.value = "";
    try { await load(file); } catch (error) { showError(error); }
  });
  const wrapper = node("span");
  wrapper.append(button, input);
  return wrapper;
}

function download(data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = node("a");
  anchor.href = url;
  anchor.download = "faceitaura-theme.json";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fieldset(title) {
  const group = node("fieldset");
  group.append(node("legend", "", title));
  return group;
}

function appearance(container) {
  preview = node("div", "preview");
  preview.setAttribute("aria-label", t("preview"));
  const image = node("img", "preview-image");
  image.alt = "";
  const shade = node("span", "preview-shade");
  const sample = node("span", "preview-panel");
  const caption = node("span", "preview-caption", t("preview"));
  caption.append(node("strong", "wallpaper-title", t("sakura")));
  sample.append(caption, node("span", "preview-indicator"));
  preview.append(image, shade, sample);
  const group = fieldset(t("appearance"));
  const row = node("div", "field");
  row.append(node("span", "field-title", t("wallpaper")));
  const options = node("span", "cluster");
  options.append(fileButton(t("choose"), imageAccept, async file => {
    if (file.size > IMAGE_LIMIT) throw { code: "image" };
    const type = imageMime(new Uint8Array(await file.slice(0, 12).arrayBuffer()));
    if (!type) throw { code: "image" };
    const data = await encodeImage(new Blob([file], { type }));
    await testImage(data);
    await update(() => send("set-wallpaper", { image: data }));
    notify(t("saved"));
  }), action(t("remove"), () => update(() => send("set-wallpaper")).catch(() => {}), "button muted-button"));
  row.append(options);
  group.append(control("appearance", "checkbox"), control("sidebar", "checkbox"), control("cleanUi", "checkbox"), row,
    ...["blur", "darkness"].map(key => control(key, "range")),
    control("glass", "checkbox"),
    ...["transparency", "panelBlur"].map(key => control(key, "range")),
    control("accent", "color"), control("radius", "range"));
  const themes = node("div", "cluster theme-actions");
  themes.append(fileButton(t("import"), "application/json,.json", async file => {
    if (file.size > IMAGE_LIMIT * 1.4) throw { code: "theme" };
    let theme;
    try { theme = JSON.parse(await file.text()); } catch { throw { code: "theme" }; }
    if (theme?.wallpaper != null) await testImage(theme.wallpaper);
    await update(() => send("import", { theme }));
    notify(t("saved"));
  }), action(t("export"), () => pending.then(() => send("export")).then(download).catch(showError)),
  action(t("resetTheme"), () => update(() => send("reset-theme")).catch(() => {})),
  action(t("restore"), () => update(() => send("restore")).catch(() => {}), "button muted-button"));
  container.append(preview, group, themes);
}

function drawPreview(settings = state.settings) {
  if (!preview) return;
  const active = settings.enabled && settings.appearance;
  preview.classList.toggle("preview-themed", active);
  preview.style.setProperty("--preview-image-blur", (active ? settings.blur : 0) + "px");
  preview.style.setProperty("--preview-dim", active ? settings.darkness / 100 : .16);
  preview.style.setProperty("--preview-tint", active && settings.glass ? 1 - settings.transparency / 100 : .95);
  preview.style.setProperty("--preview-panel-blur", active && settings.glass ? settings.panelBlur + "px" : "0px");
  preview.style.setProperty("--preview-accent", active ? settings.accent : DEFAULTS.accent);
  preview.style.setProperty("--preview-radius", (active ? settings.radius : DEFAULTS.radius) + "px");
  const image = preview.querySelector("img");
  const imageUrl = settings.wallpaper
    ? (previewRevision === settings.wallpaper ? thumb : null)
    : settings.builtinWallpaper && chrome.runtime.getURL(WALLPAPER_ASSET);
  preview.querySelector(".wallpaper-title").textContent = t(settings.wallpaper ? "customWallpaper" :
    settings.builtinWallpaper ? "sakura" : "appearance");
  if (active && imageUrl) {
    if (image.src !== imageUrl) image.src = imageUrl;
  } else image.removeAttribute("src");
}

function textInput(key, type, value, placeholder) {
  const label = node("label", "text-field");
  label.append(node("span", "", t(key)));
  const input = node("input");
  input.name = key;
  input.type = type;
  input.maxLength = key === "nickname" ? 32 : 4096;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.value = value || "";
  if (placeholder) input.placeholder = placeholder;
  label.append(input);
  return { label, input };
}

function stopHealth() {
  clearTimeout(healthTimer);
  healthRequest?.abort();
}

function checkHealth(statusLine, showPending = true) {
  stopHealth();
  if (showPending) {
    statusLine.dataset.state = "pending";
    statusLine.textContent = t("checking");
  }
  if (!state.connection.proxy) {
    statusLine.dataset.state = "offline";
    statusLine.textContent = t("no-api");
    return;
  }
  healthRequest = new AbortController();
  const { signal } = healthRequest;
  request({ type: "verify" }, { signal }).then(() => {
    if (signal.aborted) return;
    statusLine.dataset.state = "online";
    statusLine.textContent = t("connected");
    healthTimer = setTimeout(() => {
      if (!signal.aborted && statusLine.isConnected && !document.hidden) checkHealth(statusLine, false);
    }, 30_000);
  }).catch(error => {
    if (signal.aborted) return;
    statusLine.dataset.state = "offline";
    statusLine.textContent = errorText(error, t, state.settings.language);
    if (Number.isFinite(error.retryAt)) {
      healthTimer = setTimeout(() => {
        if (!signal.aborted && statusLine.isConnected) checkHealth(statusLine);
      }, Math.max(1000, Math.min(2_147_000_000, error.retryAt - Date.now())));
    }
  });
}

function apiForm() {
  const section = fieldset(t("connection"));
  const statusLine = node("p", "api-status", t("checking"));
  statusLine.setAttribute("role", "status");
  const heading = node("div", "api-summary");
  heading.append(node("strong", "", t("automatic")), statusLine);
  const player = node("p", "connection-detail", t("detectHint"));
  chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) =>
    tab ? chrome.tabs.sendMessage(tab.id, { type: "account" }) : null
  ).then(account => {
    if (account?.nickname) player.textContent = t("detected") + " · " + account.nickname;
  }).catch(() => {});
  const nickname = textInput("nickname", "text", state.settings.nickname);
  nickname.input.addEventListener("change", () => save("nickname", nickname.input.value).catch(() => {}));
  const advanced = node("details", "connection-advanced");
  advanced.append(node("summary", "", t("advancedProxy")));
  if (state.connection.custom) advanced.open = true;
  const form = node("form", "api-form");
  const proxy = textInput("proxy", "url", state.connection.custom, "https://");
  const token = textInput("proxyToken", "password", "", state.connection.proxyToken ? t("savedSecret") : "");
  const commands = node("div", "cluster api-actions");
  const submit = node("button", "button primary", t("saveConnection"));
  submit.type = "submit";
  const clear = action(t("clearCredentials"), async () => {
    try {
      const result = await send("proxy", { proxy: "", proxyToken: "" });
      state.connection = result.connection;
      render();
      notify(t("saved"));
    } catch (error) { showError(error); }
  }, "button muted-button");
  const verify = action(t("verify"), () => checkHealth(statusLine));
  commands.append(submit, ...(state.connection.custom ? [clear] : []));
  form.append(proxy.label, token.label, commands);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    try {
      let proxyURL = "";
      if (proxy.input.value.trim()) {
        proxyURL = new URL(proxy.input.value.trim());
        if (proxyURL.protocol !== "https:" || proxyURL.username || proxyURL.password || proxyURL.search || proxyURL.hash) {
          throw { code: "proxy" };
        }
        const granted = await chrome.permissions.request({ origins: [proxyURL.origin + "/*"] });
        if (!granted) throw { code: "proxy-permission" };
      }
      const result = await send("proxy", {
        proxy: proxyURL ? proxyURL.href : "",
        proxyToken: token.input.value, keepProxyToken: !token.input.value && state.connection.proxyToken
      });
      state.connection = result.connection;
      render();
      notify(t("saved"));
    } catch (error) { showError(error); }
  });
  advanced.append(form);
  section.append(heading, player, nickname.label, verify, advanced);
  queueMicrotask(() => { if (statusLine.isConnected) checkHealth(statusLine); });
  return section;
}

function switchTab(tab, focus) {
  active = tab;
  render();
  if (focus) app.querySelector('[aria-selected="true"]').focus();
}

function navTabs() {
  const tabs = node("nav", "sections");
  tabs.setAttribute("role", "tablist");
  sections.forEach((section, index) => {
    const tab = action(t(section), () => switchTab(section, true), "tab");
    tab.setAttribute("role", "tab");
    tab.id = "tab-" + section;
    tab.setAttribute("aria-selected", String(active === section));
    tab.setAttribute("aria-controls", "settings-body");
    tab.tabIndex = active === section ? 0 : -1;
    tab.addEventListener("keydown", event => {
      const next = {
        ArrowLeft: (index + sections.length - 1) % sections.length,
        ArrowRight: (index + 1) % sections.length, Home: 0, End: sections.length - 1
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      switchTab(sections[next], true);
    });
    tabs.append(tab);
  });
  return tabs;
}

function launchFeature(feature) {
  return async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      const reply = tab ? await chrome.tabs.sendMessage(tab.id, { type: "show-feature", feature }) : null;
      if (!reply?.opened) throw new Error();
      if (chrome.extension.getViews({ type: "popup" }).includes(window)) window.close();
    } catch { notify(t("openFaceit"), true); }
  };
}

function render() {
  stopHealth();
  t = translator(state.settings.language);
  document.documentElement.lang = state.settings.language;
  controls = new Map();
  preview = null;
  const header = node("header", "topbar");
  const brand = node("div", "brand");
  const mark = node("img", "mark");
  mark.alt = "";
  mark.src = chrome.runtime.getURL("assets/icon-32.png");
  brand.append(mark, node("h1", "", "FaceitAura"));
  const language = node("select");
  language.setAttribute("aria-label", t("language"));
  for (const [value, text] of [["en", "English"], ["ru", "Русский"]]) {
    const option = node("option", "", text);
    option.value = value;
    language.append(option);
  }
  language.value = state.settings.language;
  language.addEventListener("change", () => save("language", language.value).catch(() => {}));
  header.append(brand, language);
  const body = node("section", "settings-body");
  body.id = "settings-body";
  body.setAttribute("role", "tabpanel");
  body.setAttribute("aria-labelledby", "tab-" + active);
  switch (active) {
    case "appearance":
      appearance(body);
      break;
    case "statistics": {
      const group = fieldset(t("statistics"));
      group.append(...["statistics", "form", "rival", "records", "recordNotifications"].map(key => control(key, "checkbox")));
      const metrics = fieldset(t("cardMetrics"));
      metrics.append(...Object.entries(CARD_METRICS).map(([key, label]) => control(key, "checkbox", label)));
      body.append(group, metrics, apiForm());
      break;
    }
    case "rating": {
      const group = fieldset(t("rating"));
      group.append(...["rating", "mvp", "borealis"].map(key => control(key, "checkbox")), control("intensity", "range"));
      body.append(group);
      break;
    }
    case "prediction": {
      const group = fieldset(t("prediction"));
      group.append(control("predict", "checkbox"), control("forecast", "checkbox"));
      body.append(group);
      break;
    }
    case "performance": {
      const group = fieldset(t("performance"));
      group.append(control("animations", "checkbox"));
      const reset = action(t("reset"), () => update(() => send("reset")).then(() => notify(t("saved"))).catch(() => {}));
      body.append(group, reset);
      break;
    }
  }
  shortcuts = node("div", "cluster shortcuts");
  feedback = node("p", "feedback");
  feedback.setAttribute("role", "status");
  const popup = chrome.extension.getViews({ type: "popup" }).includes(window);
  if (popup) app.classList.add("popup");
  app.replaceChildren(header, control("enabled", "checkbox"), shortcuts, navTabs(), body, feedback);
  app.setAttribute("aria-busy", "false");
  sync();
}

document.addEventListener("visibilitychange", () => {
  const statusLine = app.querySelector(".api-status");
  if (document.hidden) stopHealth();
  else if (statusLine) checkHealth(statusLine, false);
});

function sync() {
  for (const [key, { input, out }] of controls) {
    if (input.type === "checkbox") input.checked = state.settings[key];
    else input.value = state.settings[key];
    if (out) out.value = input.type === "range" ? measure(key, +input.value) : input.value.toUpperCase();
  }
  shortcuts.replaceChildren();
  if (state.settings.enabled && app.classList.contains("popup")) {
    for (const key of ["records", "forecast"]) {
      if (state.settings[key]) shortcuts.append(action(t(key), launchFeature(key), "button shortcut"));
    }
  }
  if (app.classList.contains("popup")) {
    shortcuts.append(action("↗", () => chrome.runtime.openOptionsPage(), "button shortcut icon-button"));
    shortcuts.lastElementChild.setAttribute("aria-label", t("openSettings"));
    shortcuts.lastElementChild.title = t("openSettings");
  }
  drawPreview();
  if (!preview || !state.settings.wallpaper || state.settings.wallpaper === previewRevision) return;
  send("wallpaper").then(data => {
    if (data.revision !== state.settings.wallpaper) return;
    thumb = data.image;
    previewRevision = data.revision;
    drawPreview();
  }).catch(showError);
}

try {
  Object.assign(state, await send("state"));
  render();
} catch (error) {
  render();
  showError(error);
}
