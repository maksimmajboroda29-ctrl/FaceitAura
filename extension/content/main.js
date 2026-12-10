import { CARD_METRICS, DEFAULTS } from "../shared/config.js";
import { send, request } from "../shared/rpc.js";
import { category } from "../shared/engine.js";
import { translator } from "../shared/i18n.js";
import {
  accountNickname, accountSignedOut, inactiveRegion, mainRegion, mainSelector, nativeElo, nativeRoster, nativeScoreboard, noticeHost,
  pageLanguage, predictionHost, roomRoute, rosterCards, rosterFingerprint, scoreboardRows, selectedMap, sidebar
} from "./adapter.js";
import { readScoreboard } from "./scoreboard.js";
import { createBorealis } from "./borealis.js";
import { createRecordsPage } from "./records.js";
import { createForecastPage } from "./forecast.js";
import {
  Panel, button, element, navButton, owned, playerDetails, playerStats, prediction, rivalDetails,
  status, warning
} from "./view.js";

const panel = new Panel();
const borealis = createBorealis();
const decorations = new Map();
const roomShells = new Set();
const behindRoom = new Set();
const inactiveMain = `:is(${mainSelector}):is(${inactiveRegion}), :is(${inactiveRegion}) :is(${mainSelector})`;
let state = { ...DEFAULTS, enabled: false };
let settingsLanguage = DEFAULTS.language;
let connected = null;
let connectionRevision;
let route = null;
let model = null;
let roomError = null;
let roomRequest;
let roomProgress = null;
let requestedMap = "";
let requestedRoster = "";
let lastRosterRefresh = -Infinity;
let refreshTimer;
let finalAttempts = 0;
let pendingPaint;
let suspended = false;
let stateRead = 0;
let navigation;
let strip;
let stripHost;
let stripKey;
let predictStrip;
let predictKey;
let sidebarNode;
let observedNickname = "";
let localFinal = null;
let rivalStatus;
const instance = crypto.randomUUID();
const lifecycle = new AbortController();
const listening = { signal: lifecycle.signal };
document.documentElement.dataset.faInstance = instance;
const currentInstance = () => document.documentElement.dataset.faInstance === instance && Boolean(chrome.runtime?.id);

const recoverable = error => ["unavailable", "warming", "rate", "not-found", "proxy-response", "upstream-auth",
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
for (const node of document.querySelectorAll("[data-fa-room-behind]")) node.removeAttribute("data-fa-room-behind");
for (const node of document.querySelectorAll("[data-fa-records-host]")) node.removeAttribute("data-fa-records-host");
for (const node of document.querySelectorAll("[data-fa-hide-native-elo]")) node.removeAttribute("data-fa-hide-native-elo");
for (const node of document.querySelectorAll("[data-fa-glow],.fa-compact-sidebar")) {
  node.removeAttribute("data-fa-glow");
  node.classList.remove("fa-compact-sidebar");
}

const openSettings = (section = "statistics") => send("open-settings", { section }).catch(() => {});
const workspaceChanged = () => {
  if (workspaceOpen()) stopRequests();
  else queueMicrotask(() => { if (!workspaceOpen() && roomNeedsRefresh()) fetchRoom(); });
  schedulePaint();
};
const recordsPage = createRecordsPage(() => state, () => currentNickname(), openSettings, workspaceChanged);
const forecastPage = createForecastPage(() => state, () => currentNickname(), openSettings, workspaceChanged);
const workspaceOpen = () => recordsPage.opened || forecastPage.opened;
const roomFeatures = () => state.rating || state.borealis || state.mvp || !route?.scoreboard &&
  (state.statistics || state.predict || state.rival || state.form);
const wantsFinal = () => state.rating || state.borealis || state.mvp ||
  state.statistics && Object.keys(CARD_METRICS).some(key => state[key]);
const roomNeedsRefresh = () => !model?.terminal || !model?.finalReady || route?.overview && model.view === "scoreboard";

function personal(type, trigger) {
  if (!state.enabled || !state[type]) return false;
  panel.close();
  if (type === "records") {
    forecastPage.close(false);
    return recordsPage.open(trigger);
  }
  recordsPage.close(false);
  return forecastPage.open(trigger);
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
  record.stats?.remove();
  record.detail?.remove();
  record.badges?.remove();
  record.extras?.remove();
  record.card.removeAttribute("data-fa-glow");
  record.card.removeAttribute("data-fa-card-stats");
  for (const node of record.eloNodes) node.removeAttribute("data-fa-hide-native-elo");
}

function clearDecorations() {
  for (const record of decorations.values()) removeDecoration(record);
  decorations.clear();
  borealis.sync([]);
}

function playerView(player, mount, presentation) {
  const eloNodes = mount.cell ? [] : nativeElo(mount.card);
  const key = JSON.stringify([player, state.language, state.statistics, state.rating, state.form,
    state.rival, state.mvp, state.borealis, state.intensity, presentation.finished,
    presentation.mvp === player.id, presentation.rivalCoverage, presentation.source, Boolean(mount.cell),
    Object.keys(CARD_METRICS).map(metric => state[metric])]);
  const existing = decorations.get(player.id);
  if (existing?.card === mount.card && existing.nickname === mount.nickname && existing.key === key &&
    (!existing.stats || existing.stats.isConnected) && (!existing.badges || existing.badges.isConnected) &&
    (!existing.detail || existing.detail.isConnected) &&
    existing.eloNodes.length === eloNodes.length && existing.eloNodes.every((node, index) => node === eloNodes[index])) return;
  if (existing) removeDecoration(existing);
  for (const node of mount.card.querySelectorAll("[data-fa-owned]")) node.remove();
  for (const node of mount.card.querySelectorAll("[data-fa-hide-native-elo]")) node.removeAttribute("data-fa-hide-native-elo");
  while (mount.after?.nextElementSibling?.matches(".fa-native-player-extras[data-fa-owned]")) {
    mount.after.nextElementSibling.remove();
  }
  mount.card.removeAttribute("data-fa-glow");
  mount.card.removeAttribute("data-fa-card-stats");
  const t = translator(state.language);
  const record = { ...mount, key, eloNodes };
  decorations.set(player.id, record);
  const rating = presentation.finished ? player.final?.rating : player.cardAura?.rating;
  const tier = category(rating);
  if (state.borealis && state.intensity > 0 && tier?.glow) {
    mount.card.dataset.faGlow = tier.glow;
  }
  const extras = () => {
    if (!record.extras) {
      record.extras = owned(element("div", "fa-native-player-extras"));
      (mount.after ?? mount.card).after(record.extras);
    }
    return record.extras;
  };
  if (!mount.cell) {
    const stats = playerStats(player, presentation, state, eloNodes.length > 0);
    if (stats) {
      record.stats = stats;
      mount.card.dataset.faCardStats = "";
      if (Number.isFinite(player.currentElo) && state.statistics && state.showElo) {
        for (const node of eloNodes) node.dataset.faHideNativeElo = "";
      }
      mount.card.append(stats);
    }
    if (stats || state.form && player.summary) {
      record.detail = owned(button(t("playerMore"), event => {
        panel.show(player.nickname, t, event.currentTarget);
        panel.body.append(playerDetails(player, presentation, state));
      }, "fa-player-detail"));
      record.detail.setAttribute("aria-label", player.nickname + " · " + t("roomStats"));
      extras().append(record.detail);
    }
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
    const rival = button("↔ " + (player.rival.together + player.rival.opposed), event => {
      panel.show("Aura Rival · " + player.nickname, t, event.currentTarget);
      panel.body.append(rivalDetails(player.rival, presentation.rivalCoverage, state.language));
    }, "fa-rival");
    rival.setAttribute("aria-label", "Aura Rival · " + player.nickname);
    rival.title = "Aura Rival";
    extras().append(rival);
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
    } else if (originalControl && originalControl !== mount.card && mount.card.contains(originalControl)) {
      originalControl.after(badges);
    } else mount.card.prepend(badges);
  }
}

function themeRoom() {
  if (workspaceOpen()) return;
  const next = new Set();
  const inactive = new Set();
  if (route && state.enabled) {
    const main = mainRegion();
    for (const anchor of main?.querySelectorAll(nativeRoster + "," + nativeScoreboard) ?? []) {
      for (let node = anchor.parentElement; node && node !== main; node = node.parentElement) {
        next.add(node);
      }
    }
    if (next.size && main && !main.closest(inactiveRegion)) {
      for (const hidden of document.querySelectorAll(inactiveMain)) {
        if (hidden !== main && !hidden.contains(main) && !main.contains(hidden)) inactive.add(hidden);
      }
    }
  }
  for (const node of roomShells) if (!next.has(node)) node.removeAttribute("data-fa-room-shell");
  for (const node of next) if (!roomShells.has(node)) node.setAttribute("data-fa-room-shell", "");
  roomShells.clear();
  for (const node of next) roomShells.add(node);
  for (const node of behindRoom) if (!inactive.has(node)) node.removeAttribute("data-fa-room-behind");
  for (const node of inactive) if (!behindRoom.has(node)) node.setAttribute("data-fa-room-behind", "");
  behindRoom.clear();
  for (const node of inactive) behindRoom.add(node);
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

function renderPrediction(active) {
  const host = state.enabled && state.predict && route?.overview && !workspaceOpen() ? predictionHost() : null;
  if (!host) {
    predictStrip?.remove();
    return;
  }
  const source = roomProgress?.phase === "closed" ? roomProgress : model;
  const phase = active?.finished ? "closed" : (source?.phase ?? roomProgress?.phase);
  const result = source?.forecast;
  const loading = phase !== "closed" && connected && !roomError && (!model || model.pending ||
    Boolean(roomRequest && (!result || (!model.map && requestedMap !== result.map))));
  const error = phase === "closed" ? null : connected === false ? { code: "no-api" } :
    roomError ?? (!loading && result?.a == null ? model?.error : null);
  const display = { phase, loading, result, error };
  const signature = JSON.stringify([state.language, phase, loading, error, result?.map, result?.names,
    result?.a, result?.b, result?.confidence, result?.factors]);
  for (const duplicate of document.querySelectorAll("#fa-aura-predict[data-fa-owned]")) {
    if (duplicate !== predictStrip) duplicate.remove();
  }
  if (predictStrip?.parentElement === host && predictKey === signature) return;
  const expanded = predictStrip?.querySelector("details")?.open;
  predictStrip?.remove();
  predictStrip = prediction(display, state, openSettings);
  if (expanded) predictStrip.querySelector("details")?.setAttribute("open", "");
  predictKey = signature;
  host.prepend(predictStrip);
}

function renderRoom() {
  if (workspaceOpen()) {
    borealis.sync([]);
    return;
  }
  const supported = route?.overview || route?.scoreboard;
  const host = state.enabled && supported && roomFeatures() ? noticeHost() : null;
  if (host && route.scoreboard && wantsFinal()) localFinal = readScoreboard() ?? localFinal;
  const active = presentationModel();
  const t = translator(state.language);
  let variant = "";
  const predicting = host && route.overview && state.predict;
  if (host && active?.source === "scoreboard") variant = "local-match";
  else if (host && !connected && !predicting) variant = "no-api";
  else if (host && roomError && !predicting) variant = "error";
  else if (host && !active && !predicting) variant = "loading";
  else if (host && !predicting && model?.error && !model.teams.some(team => team.players.some(player => player.summary?.games))) {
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
  const scoreboardLink = host && !connected && route.overview
    ? [...host.querySelectorAll("a[href]")].find(link => link.pathname.endsWith("/" + route.id + "/scoreboard"))?.href : null;
  const incompleteLocal = variant === "local-match" && route.overview && cards.size < 10;
  const signature = JSON.stringify([variant, state.language, roomError, model?.error, scoreboardLink,
    missedCards ? [cards.size, model.playerCount] : null,
    incompleteLocal ? cards.size : null]);
  if (stripHost !== host || stripKey !== signature || (variant && !strip?.isConnected)) {
    strip?.remove();
    strip = null;
    stripHost = host;
    stripKey = signature;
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
      (strip ??= owned(element("div", "fa-strip"))).append(link);
    }
    if (strip) host.prepend(strip);
  }
  renderPrediction(active);
  const rivalHost = host && route.overview && state.rival ? predictionHost() : null;
  for (const duplicate of document.querySelectorAll(".fa-rival-status[data-fa-owned]")) {
    if (duplicate !== rivalStatus) duplicate.remove();
  }
  const coverage = model?.rivalCoverage;
  if (rivalHost && (coverage || roomError || connected === false)) {
    const sampled = coverage?.matches ?? 0;
    const incomplete = coverage?.error || coverage?.limited || coverage?.unverified;
    const note = !coverage || !sampled && incomplete ? t("rivalUnavailable") :
      sampled + "/100 · " + t("rivalSample") + (!sampled ? " · " + t("rivalNoSample") : incomplete ? " · " + t("rivalUnknown") :
        !model.teams.some(team => team.players.some(player => player.rival)) ? " · " + t("rivalNoMatches") : "");
    if (!rivalStatus) rivalStatus = owned(element("div", "fa-rival-status"));
    const message = "Aura Rival · " + note;
    if (rivalStatus.textContent !== message) rivalStatus.textContent = message;
    if (rivalStatus.parentElement !== rivalHost) rivalHost.append(rivalStatus);
  } else rivalStatus?.remove();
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
  borealis.sync([...cards.values()].map(mount => mount.card));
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
  roomProgress = null;
  clearTimeout(refreshTimer);
}

function poll(delay) {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(fetchRoom, delay);
}

async function fetchRoom(refreshRoster = false) {
  if (lifecycle.signal.aborted || suspended || !(route?.overview || route?.scoreboard) || !state.enabled || !connected ||
    !roomFeatures() || roomRequest || document.hidden || workspaceOpen()) return;
  const controller = new AbortController();
  roomRequest = controller;
  requestedMap = state.predict && route.overview ? selectedMap() : "";
  requestedRoster = state.predict && route.overview ? rosterFingerprint() : "";
  const { signal } = controller;
  try {
    const data = await request({ type: "room", id: route.id, view: route.scoreboard ? "scoreboard" : "overview",
      nickname: route.overview ? currentNickname() : "", map: requestedMap,
      refreshRoster: refreshRoster === true }, {
      signal, progress: data => { roomProgress = data; schedulePaint(); }
    });
    if (signal.aborted) return;
    model = data;
    roomError = null;
    if (recoverable(data.error) && data.error.code !== "not-found") {
      poll(retryDelay(data.error));
    } else if (data.pending) poll(1000);
    else if (data.finished && wantsFinal() && !data.finalReady && finalAttempts < 3) {
      finalAttempts += 1;
      poll(45_000);
    } else if (!data.terminal) poll(30_000);
  } catch (error) {
    if (signal.aborted) return;
    roomError = error;
    if (recoverable(error)) poll(retryDelay(error, 30_000));
  } finally {
    if (roomRequest === controller) {
      roomRequest = null;
      roomProgress = null;
    }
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
    predictStrip?.remove();
    predictStrip = null;
    requestedMap = "";
    requestedRoster = "";
    lastRosterRefresh = -Infinity;
  }
  roomError = null;
  finalAttempts = 0;
  if (roomNeedsRefresh()) fetchRoom();
}

function schedulePaint() {
  if (lifecycle.signal.aborted || suspended) return;
  if (!currentInstance()) { dispose(); return; }
  const home = /^\/(?:[a-z]{2}(?:[-_][a-z]{2})?\/)?home\/?$/i.test(location.pathname);
  document.documentElement.toggleAttribute("data-fa-clean-home", state.enabled && state.cleanUi && home);
  if (pendingPaint) return;
  pendingPaint = setTimeout(() => {
    pendingPaint = null;
    if (!currentInstance()) { dispose(); return; }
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
    recordsPage.sync();
    forecastPage.sync();
    if (state.predict && route?.overview && model?.phase === "prematch" && !workspaceOpen() && !roomRequest && !roomError &&
      !(model.error?.retryAt > Date.now())) {
      const latestRoster = rosterFingerprint();
      const rosterChanged = requestedRoster && latestRoster && latestRoster !== requestedRoster;
      requestedRoster ||= latestRoster;
      if (rosterChanged && performance.now() - lastRosterRefresh >= 10_000) {
        lastRosterRefresh = performance.now();
        fetchRoom(true);
      } else if (!model.map && selectedMap() !== requestedMap) fetchRoom();
    }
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
    const newEloDemand = state.statistics && state.showElo && !previous.showElo;
    const newMetricDemand = state.statistics && Object.keys(CARD_METRICS).some(key => key !== "showElo" && state[key] && !previous[key]);
    const dataChanged = connectionRevision !== snapshot.revision || newEloDemand || newMetricDemand ||
      dataSettings.some(key => previous[key] !== state[key]);
    connectionRevision = snapshot.revision;
    if (dataChanged || !connected) {
      stopRequests();
      model = null;
      roomError = null;
      finalAttempts = 0;
    }
    if (!state.enabled || previous.records !== state.records || previous.forecast !== state.forecast ||
      previous.language !== state.language || dataChanged) panel.close();
    if (!state.enabled || !state.records || previous.language !== state.language || dataChanged) recordsPage.close(false);
    if (!state.enabled || !state.forecast || previous.language !== state.language || dataChanged) forecastPage.close(false);
    if (!state.enabled) observer.disconnect();
    else if (!previous.enabled) observePage();
    if (connected && !model) fetchRoom();
    schedulePaint();
  } catch {
    // A reload of an unpacked extension can invalidate the old content context.
  }
}

const navigationDOM = "aside,nav,[role='navigation'],header,[role='banner'],[class*='_accountRow']," +
  "[data-testid='account-menu'],[data-testid='my-profile-link'],#fa-sidebar-features";
const roomDOM = nativeRoster + "," + nativeScoreboard + ",[data-player-id],[data-testid='matchroom-player']," +
  "[data-testid='selected-map'],[data-testid='voting-map'],[data-testid='map-pick'],[data-testid='matchroom-summary']," +
  "[class*='styles__Grid-sc-defb941-']";
const roomShell = "main,[role='main'],#main-content,#canvas-body,#content";
const observer = new MutationObserver(records => {
  if (!currentInstance()) { dispose(); return; }
  if (!state.enabled) return;
  if (records.some(record => {
    const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
    if (!target || target.closest("[data-fa-owned]")) return false;
    const supported = route?.overview || route?.scoreboard;
    const scoped = navigationDOM + (supported ? "," + roomDOM : "");
    if (record.type !== "childList") return target.closest(scoped) !== null || Boolean(supported &&
      ["inert", "aria-hidden"].includes(record.attributeName) && (target.matches(mainSelector) || target.querySelector(mainSelector)));
    const relevant = [...record.addedNodes, ...record.removedNodes].some(node => {
      if (node.nodeType !== 1) return false;
      if (node.matches("#fa-sidebar-features,.fa-nav[data-fa-owned]")) return node !== navigation || !node.isConnected;
      if (node.hasAttribute("data-fa-owned")) return false;
      const selector = scoped + (supported || workspaceOpen() ? "," + roomShell : "");
      return node.matches(selector) || node.querySelector(selector) ||
        (supported && !model?.playerCount && target.matches(roomShell));
    });
    return relevant || Boolean(target.closest(scoped) &&
      [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType !== 1 || !node.hasAttribute("data-fa-owned")));
  })) schedulePaint();
});
function observePage() {
  observer.observe(document.documentElement, {
    childList: true, subtree: true, attributes: true, characterData: true,
    attributeFilter: ["data-fa-instance", "href", "data-testid", "data-selected", "aria-selected",
      "data-map-name", "data-nickname", "aria-controls", "aria-expanded", "aria-hidden", "inert"]
  });
}
function suspend() {
  suspended = true;
  observer.disconnect();
  clearTimeout(pendingPaint);
  pendingPaint = null;
  stopRequests();
  borealis.sync([]);
  panel.close();
  recordsPage.close(false);
  forecastPage.close(false);
}
function dispose() {
  if (lifecycle.signal.aborted) return;
  lifecycle.abort();
  suspend();
}
window.navigation?.addEventListener("currententrychange", schedulePaint, listening);
window.addEventListener("popstate", schedulePaint, listening);
window.addEventListener("pagehide", event => { if (event.persisted) suspend(); else dispose(); }, listening);
document.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.defaultPrevented || panel.dialog.open) return;
  recordsPage.close();
  forecastPage.close();
}, listening);
window.addEventListener("pageshow", event => {
  if (!event.persisted) return;
  if (!currentInstance()) return;
  suspended = false;
  if (state.enabled) observePage();
  stateChanged();
  fetchRoom();
}, listening);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopRequests();
  else if (roomNeedsRefresh()) fetchRoom();
}, listening);
window.addEventListener("online", () => fetchRoom(), listening);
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
