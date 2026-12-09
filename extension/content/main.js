import { DEFAULTS } from "../shared/config.js";
import { send, request } from "../shared/rpc.js";
import { category } from "../shared/engine.js";
import { translator } from "../shared/i18n.js";
import {
  accountNickname, accountSignedOut, mainRegion, nativeRoster, nativeScoreboard, noticeHost,
  pageLanguage, roomRoute, rosterCards, scoreboardRows, selectedMap, sidebar
} from "./adapter.js";
import { readScoreboard } from "./scoreboard.js";
import {
  Panel, button, element, finalRatingBadge, forecastView, navButton, owned, playerDetails, playerStats, prediction, recordsView, rivalDetails,
  status, warning
} from "./view.js";

const panel = new Panel();
const decorations = new Map();
const roomShells = new Set();
let state = { ...DEFAULTS, enabled: false };
let settingsLanguage = DEFAULTS.language;
let connected = false;
let connectionRevision;
let route = null;
let model = null;
let roomError = null;
let roomRequest;
let refreshTimer;
let finalAttempts = 0;
let pendingPaint;
let stateRead = 0;
let navigation;
let strip;
let stripHost;
let stripKey;
let sidebarNode;
let observedNickname = "";
let localFinal = null;
const instance = crypto.randomUUID();
document.documentElement.dataset.faInstance = instance;
const currentInstance = () => document.documentElement.dataset.faInstance === instance && Boolean(chrome.runtime?.id);

const recoverable = error => ["unavailable", "rate", "not-found", "proxy-response", "upstream-auth",
  "unauthorized", "forbidden"].includes(error?.code);
const retryDelay = (error, fallback = 10_000) => Number.isFinite(error?.retryAt)
  ? Math.max(750, Math.min(2_147_000_000, error.retryAt - Date.now())) : fallback;

function currentNickname() {
  return accountNickname() || (observedNickname && !accountSignedOut() ? observedNickname : "");
}

// When an update starts in an already open tab, clear elements left by its prior script.
document.documentElement.removeAttribute("data-fa-room");
for (const node of document.querySelectorAll("[data-fa-owned]:not(.fa-wallpaper)")) node.remove();
for (const node of document.querySelectorAll("[data-fa-room-shell]")) node.removeAttribute("data-fa-room-shell");
for (const node of document.querySelectorAll("[data-fa-glow],.fa-compact-sidebar")) {
  node.removeAttribute("data-fa-glow");
  node.classList.remove("fa-compact-sidebar");
}

const openSettings = () => send("open-settings").catch(() => {});
const roomFeatures = () => state.statistics || state.rating || state.borealis ||
  state.predict || state.rival || state.mvp || state.form;
const wantsFinal = () => state.rating || state.borealis || state.mvp;

function personal(type, trigger) {
  if (!state.enabled || !state[type]) return false;
  const t = translator(state.language);
  const signal = panel.show(t(type), t, trigger);
  panel.body.replaceChildren(status(t("loading")));
  let timer;
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  async function load() {
    if (signal.aborted) return;
    try {
      const data = await request({ type, nickname: currentNickname() }, { signal });
      if (signal.aborted) return;
      const view = type === "records" ? recordsView : forecastView;
      panel.body.replaceChildren(view(data, state, openSettings));
    } catch (error) {
      if (signal.aborted) return;
      panel.body.replaceChildren(warning(error, state, openSettings));
      if (recoverable(error) && error.code !== "not-found") timer = setTimeout(load, retryDelay(error));
    }
  }
  load();
  return true;
}

function renderNavigation() {
  const host = state.enabled && (state.sidebar || state.records || state.forecast) ? sidebar() : null;
  for (const stale of document.querySelectorAll("#fa-sidebar-features,.fa-nav[data-fa-owned]")) {
    if (stale !== navigation) stale.remove();
  }
  if (sidebarNode !== host || !state.sidebar) sidebarNode?.classList.remove("fa-compact-sidebar");
  sidebarNode = host;
  if (state.sidebar) host?.classList.add("fa-compact-sidebar");
  if (!host || (!state.records && !state.forecast)) {
    navigation?.remove();
    navigation = null;
    return;
  }
  const key = [state.language, state.records, state.forecast].join(":");
  const features = ["records", "forecast"].filter(item => state[item]);
  if (navigation?.parentElement === host && navigation.dataset.key === key &&
    navigation.children.length === features.length &&
    features.every((item, index) => navigation.children[index].id === "fa-sidebar-" + item)) return;
  navigation?.remove();
  const t = translator(state.language);
  navigation = owned(element("div", "fa-nav"));
  navigation.id = "fa-sidebar-features";
  navigation.dataset.faMenu = "";
  navigation.dataset.key = key;
  for (const item of features) {
    const control = navButton(item, t(item), event => personal(item, event.currentTarget));
    control.id = "fa-sidebar-" + item;
    control.dataset.faFeature = item;
    navigation.append(control);
  }
  host.append(navigation);
}

function removeDecoration(record) {
  record.inline?.remove();
  record.stats?.remove();
  record.badges?.remove();
  record.extras?.remove();
  record.glow?.remove();
  record.card.removeAttribute("data-fa-glow");
}

function clearDecorations() {
  for (const record of decorations.values()) removeDecoration(record);
  decorations.clear();
}

function playerView(player, mount, presentation) {
  const key = JSON.stringify([player, state.language, state.statistics, state.rating, state.form,
    state.rival, state.mvp, state.borealis, state.intensity, presentation.finished,
    presentation.mvp === player.id, presentation.rivalCoverage, presentation.source, Boolean(mount.cell)]);
  const existing = decorations.get(player.id);
  if (existing?.card === mount.card && existing.nickname === mount.nickname && existing.key === key &&
    (!existing.stats || existing.stats.isConnected) && (!existing.badges || existing.badges.isConnected) &&
    (!existing.glow || existing.glow.isConnected)) return;
  if (existing) removeDecoration(existing);
  for (const node of mount.card.querySelectorAll("[data-fa-owned]")) node.remove();
  while (mount.after?.nextElementSibling?.matches(".fa-native-player-extras[data-fa-owned]")) {
    mount.after.nextElementSibling.remove();
  }
  mount.card.removeAttribute("data-fa-glow");
  const t = translator(state.language);
  const record = { ...mount, key };
  decorations.set(player.id, record);
  const rating = presentation.finished ? player.final?.rating : player.summary?.aura;
  const tier = category(rating);
  const auraHost = mount.cell ?? mount.card;
  if (state.borealis && state.intensity > 0 && tier?.glow) {
    auraHost.dataset.faGlow = tier.glow;
    record.glow = owned(element("span", "fa-borealis"));
    record.glow.setAttribute("aria-hidden", "true");
    auraHost.append(record.glow);
  }
  if ((mount.cell || !player.summary) && state.rating && Number.isFinite(rating)) {
    record.stats = owned(finalRatingBadge(rating, t));
    if (!mount.cell) mount.card.append(record.stats);
    else record.stats = null;
  } else if (!mount.cell && player.summary && (state.statistics || state.rating || state.form)) {
    if (mount.after && state.rating && Number.isFinite(rating)) {
      record.inline = owned(finalRatingBadge(rating, t));
      mount.card.append(record.inline);
    }
    record.stats = playerStats(player, presentation, state, event => {
      panel.show(player.nickname, t, event.currentTarget);
      panel.body.append(playerDetails(player, presentation, state));
    });
    if (mount.after) {
      record.extras = owned(element("div", "fa-native-player-extras"));
      record.extras.append(record.stats);
      mount.after.after(record.extras);
    } else mount.card.append(record.stats);
  }
  const badges = owned(element("span", "fa-badges"));
  if (state.mvp && presentation.mvp === player.id) {
    const crown = element("span", "fa-crown", "♛");
    crown.setAttribute("role", "img");
    crown.setAttribute("aria-label", t("mvpHint"));
    crown.title = t("mvpHint");
    badges.append(crown);
  }
  if (!mount.cell && state.rival && player.rival) {
    const rival = button("↔", event => {
      panel.show("Aura Rival · " + player.nickname, t, event.currentTarget);
      panel.body.append(rivalDetails(player.rival, presentation.rivalCoverage, state.language));
    }, "fa-rival");
    rival.setAttribute("aria-label", "Aura Rival · " + player.nickname);
    rival.title = "Aura Rival";
    if (mount.after) {
      if (!record.extras) {
        record.extras = owned(element("div", "fa-native-player-extras"));
        mount.after.after(record.extras);
      }
      record.extras.append(rival);
    } else badges.append(rival);
  }
  if (badges.childElementCount) {
    record.badges = badges;
    const originalControl = mount.nickname?.closest("a,button") ?? mount.nickname;
    if (mount.cell) {
      if (record.stats) record.stats.prepend(badges);
      else {
        badges.classList.add("fa-scoreboard-rating");
        mount.cell.append(badges);
      }
    } else if (!player.summary && record.stats) {
      record.stats.prepend(badges);
    } else if (originalControl && originalControl !== mount.card && mount.card.contains(originalControl)) {
      originalControl.after(badges);
    } else mount.card.prepend(badges);
  }
}

function themeRoom() {
  const next = new Set();
  if (route && state.enabled) {
    const main = mainRegion();
    for (const anchor of main?.querySelectorAll(nativeRoster + "," + nativeScoreboard) ?? []) {
      for (let node = anchor.parentElement; node && node !== main; node = node.parentElement) {
        next.add(node);
      }
    }
  }
  for (const node of roomShells) if (!next.has(node)) node.removeAttribute("data-fa-room-shell");
  for (const node of next) if (!roomShells.has(node)) node.setAttribute("data-fa-room-shell", "");
  roomShells.clear();
  for (const node of next) roomShells.add(node);
}

function presentationModel() {
  if (!localFinal || !wantsFinal() || model?.finalReady) return model;
  if (!model) return localFinal;
  const scoreboard = new Map(localFinal.teams.flatMap(team =>
    team.players.map(player => [player.id, player.final])));
  const players = model.teams.flatMap(team => team.players);
  if (players.length !== 10 || players.some(player => !scoreboard.has(player.nickname.toLowerCase()))) return localFinal;
  return {
    ...model, finished: true, terminal: true, finalReady: true, source: "scoreboard",
    mvp: players.find(player => player.nickname.toLowerCase() === localFinal.mvp)?.id,
    teams: model.teams.map(team => ({ ...team, players: team.players.map(player => ({
      ...player, final: scoreboard.get(player.nickname.toLowerCase())
    })) }))
  };
}

function renderRoom() {
  const supported = route?.overview || route?.scoreboard;
  const host = state.enabled && supported && roomFeatures() ? noticeHost() : null;
  if (host && route.scoreboard && wantsFinal()) localFinal = readScoreboard() ?? localFinal;
  const active = presentationModel();
  const t = translator(state.language);
  let variant = "";
  let siteMap = "";
  if (host && active?.source === "scoreboard") variant = "local-match";
  else if (host && !connected) variant = "no-api";
  else if (host && roomError) variant = "error";
  else if (host && !active) variant = "loading";
  else if (host && route.overview && state.predict && active && !active.terminal && !active.loading) {
    variant = "prediction";
    siteMap = selectedMap();
  } else if (host && model?.error && !model.teams.some(team => team.players.some(player => player.summary?.games))) {
    variant = "partial";
  }
  const cards = new Map();
  if (active && !active.loading && host) {
    if (route.overview) {
      for (const [id, card] of rosterCards(active.teams)) cards.set(id, card);
    } else if (active.finished) {
      const names = new Map(active.teams.flatMap(team => team.players.map(player => [player.nickname.toLowerCase(), player.id])));
      for (const row of scoreboardRows()) {
        const id = names.get(row.name.toLowerCase());
        if (id) cards.set(id, { card: row.cell, cell: row.cell, nickname: row.nickname });
      }
    }
  }
  const missedCards = host && route.overview && model && !model.loading &&
    cards.size < model.playerCount &&
    (state.statistics || state.rating || state.borealis || state.rival || state.mvp || state.form);
  if (!variant && missedCards) variant = "adapter";
  const scoreboardLink = variant === "no-api" && route?.overview
    ? [...host.querySelectorAll("a[href]")].find(link => link.pathname.endsWith("/" + route.id + "/scoreboard"))?.href : null;
  const incompleteLocal = variant === "local-match" && route.overview && cards.size < 10;
  const signature = JSON.stringify([variant, state.language, siteMap, roomError, model?.error, scoreboardLink,
    missedCards ? [cards.size, model.playerCount] : null,
    incompleteLocal ? cards.size : null,
    variant === "prediction" ? model.teams : null]);
  if (stripHost !== host || stripKey !== signature || (variant && !strip?.isConnected)) {
    strip?.remove();
    strip = null;
    stripHost = host;
    stripKey = signature;
    if (variant === "prediction") {
      strip = prediction(model, state, siteMap);
      if (missedCards) strip.append(element("small", "fa-label", t("matchedCards") + " · " + cards.size + "/" + model.playerCount));
    }
    if (variant === "adapter") strip = status(t("matchedCards") + " · " + cards.size + "/" + model.playerCount);
    if (variant === "local-match") {
      strip = status(t(connected && !roomError ? "scoreboardSource" : "scoreboardAura"));
      if (incompleteLocal) strip.append(element("small", "fa-label", t("matchedCards") + " · " + cards.size + "/10"));
    }
    if (variant === "loading") strip = status(t("loading"));
    if (variant === "no-api") strip = warning({ code: "no-api" }, state, openSettings);
    if (variant === "error") strip = warning(roomError, state, openSettings);
    if (variant === "partial") strip = warning(model.error, state, openSettings);
    if (scoreboardLink) {
      const link = element("a", "fa-room-scoreboard-link", t("openScoreboard"));
      link.href = scoreboardLink;
      strip.append(link);
    }
    if (strip) host.prepend(strip);
  }
  for (const [id, record] of decorations) {
    if (cards.has(id)) continue;
    removeDecoration(record);
    decorations.delete(id);
  }
  for (const team of active?.teams ?? []) {
    for (const player of team.players) {
      const mount = cards.get(player.id);
      if (mount) playerView(player, mount, active);
    }
  }
  renderAuraColumns(host && route.scoreboard && state.rating && active?.finished ? active : null);
}

function renderAuraColumns(active) {
  if (!active) {
    for (const cell of document.querySelectorAll("[data-fa-aura-column]")) cell.remove();
    return;
  }
  const players = new Map(active.teams.flatMap(team => team.players.map(player => [player.nickname.toLowerCase(), player])));
  const tables = new Set();
  for (const { row, name } of scoreboardRows()) {
    tables.add(row.closest("table"));
    const rating = players.get(name.toLowerCase())?.final?.rating;
    let column = row.querySelector(":scope > td[data-fa-aura-column]");
    if (!column) {
      column = owned(element("td", "fa-aura-column"));
      column.dataset.faAuraColumn = "";
      row.append(column);
    }
    const value = Number.isFinite(rating) ? rating.toFixed(2) : "—";
    if (column.textContent !== value) column.textContent = value;
    column.style.color = category(rating)?.color ?? "";
  }
  for (const table of tables) {
    const head = table.tHead ?? table.createTHead();
    if (head.querySelector("[data-fa-aura-column]")) continue;
    const label = owned(element("th", "fa-aura-column", "Aura"));
    label.scope = "col";
    label.dataset.faAuraColumn = "";
    (head.rows[head.rows.length - 1] ?? head.insertRow()).append(label);
  }
}

function stopRequests() {
  roomRequest?.abort();
  roomRequest = null;
  clearTimeout(refreshTimer);
}

function poll(delay) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(fetchRoom, delay);
}

async function fetchRoom() {
  if (!(route?.overview || route?.scoreboard) || !state.enabled || !connected || !roomFeatures() || roomRequest || document.hidden) return;
  const controller = new AbortController();
  roomRequest = controller;
  const { signal } = controller;
  try {
    const data = await request({ type: "room", id: route.id, nickname: currentNickname() }, { signal });
    if (signal.aborted) return;
    model = data;
    roomError = null;
    if (recoverable(data.error) && data.error.code !== "not-found") {
      poll(retryDelay(data.error));
    } else if (data.finished && wantsFinal() && !data.finalReady && finalAttempts < 3) {
      finalAttempts += 1;
      poll(45_000);
    } else if (!data.terminal) poll(30_000);
  } catch (error) {
    if (signal.aborted) return;
    roomError = error;
    if (recoverable(error)) poll(retryDelay(error, 30_000));
  } finally {
    if (roomRequest === controller) roomRequest = null;
    if (!signal.aborted) schedulePaint();
  }
}

function routeChanged() {
  const next = roomRoute();
  if (next?.id === route?.id && next?.overview === route?.overview && next?.scoreboard === route?.scoreboard) return;
  const sameMatch = next && next.id === route?.id;
  stopRequests();
  clearDecorations();
  panel.close();
  route = next;
  document.documentElement.toggleAttribute("data-fa-room", Boolean(next));
  if (!sameMatch) {
    model = null;
    localFinal = null;
  }
  roomError = null;
  finalAttempts = 0;
  if (!model?.terminal || !model?.finalReady) fetchRoom();
}

function schedulePaint() {
  if (!currentInstance()) { observer.disconnect(); return; }
  if (pendingPaint) return;
  pendingPaint = setTimeout(() => {
    pendingPaint = null;
    if (!currentInstance()) return;
    state.language = pageLanguage(settingsLanguage);
    const nickname = state.enabled ? currentNickname() : "";
    if (nickname !== observedNickname) {
      const changedRoom = route && route.id === roomRoute()?.id && state.rival;
      observedNickname = nickname;
      if (changedRoom) {
        stopRequests();
        fetchRoom();
      }
    }
    routeChanged();
    themeRoom();
    renderNavigation();
    renderRoom();
  }, 80);
}

async function stateChanged() {
  const version = ++stateRead;
  try {
    const snapshot = await send("state");
    if (version !== stateRead) return;
    const previous = state;
    settingsLanguage = snapshot.settings.language;
    state = { ...snapshot.settings, language: pageLanguage(settingsLanguage) };
    connected = snapshot.connection;
    const dataSettings = ["enabled", "nickname", "statistics", "predict", "rival", "rating", "borealis", "mvp", "form"];
    const dataChanged = connectionRevision !== snapshot.revision || dataSettings.some(key => previous[key] !== state[key]);
    connectionRevision = snapshot.revision;
    if (dataChanged || !connected || roomError) {
      stopRequests();
      model = null;
      roomError = null;
      finalAttempts = 0;
    }
    if (!state.enabled || previous.records !== state.records || previous.forecast !== state.forecast ||
      previous.language !== state.language || dataChanged) panel.close();
    if (connected && !model) fetchRoom();
    schedulePaint();
  } catch {
    // A reload of an unpacked extension can invalidate the old content context.
  }
}

const observer = new MutationObserver(records => {
  if (!currentInstance()) { observer.disconnect(); return; }
  if (!state.enabled) return;
  if (records.some(record => {
    if ([...record.addedNodes, ...record.removedNodes].some(node =>
      node === navigation || node.matches?.("#fa-sidebar-features,.fa-nav[data-fa-owned]"))) return true;
    if (record.target.closest?.("[data-fa-owned]")) return false;
    return record.type !== "childList" || [...record.addedNodes, ...record.removedNodes]
      .some(node => node.nodeType !== 1 || !node.hasAttribute("data-fa-owned"));
  })) schedulePaint();
});
function observePage() {
  observer.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, characterData: true,
    attributeFilter: ["data-fa-instance", "href", "data-testid", "data-selected", "aria-selected",
      "data-map-name", "data-nickname", "aria-controls", "aria-expanded"]
  });
}
observePage();
window.navigation?.addEventListener("currententrychange", schedulePaint);
window.addEventListener("popstate", schedulePaint);
window.addEventListener("pagehide", () => {
  observer.disconnect();
  stopRequests();
});
window.addEventListener("pageshow", event => {
  if (!event.persisted) return;
  if (!currentInstance()) return;
  observePage();
  stateChanged();
  fetchRoom();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopRequests();
  else if (!model?.terminal || !model?.finalReady) fetchRoom();
});
window.addEventListener("online", fetchRoom);
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.type === "changed") stateChanged();
  if (message.type === "show-feature" && ["records", "forecast"].includes(message.feature)) {
    respond({ opened: personal(message.feature) });
  }
  if (message.type === "account") respond({ nickname: currentNickname() });
});
stateChanged();
schedulePaint();
