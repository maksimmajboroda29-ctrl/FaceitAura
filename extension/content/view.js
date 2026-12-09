import { category, forecastElo, predictionInputs, predictTeams } from "../shared/engine.js";
import { errorText, translator } from "../shared/i18n.js";
import { MATCH_ID } from "../shared/api-routes.js";

export function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function owned(node) {
  node.dataset.faOwned = "";
  return node;
}

export function button(text, action, className = "fa-button") {
  const node = element("button", className, text);
  node.type = "button";
  node.addEventListener("click", action);
  return node;
}

export function navButton(feature, label, action) {
  const node = button("", action, "fa-nav-button");
  const ns = "http://www.w3.org/2000/svg";
  const icon = document.createElementNS(ns, "svg");
  icon.setAttribute("viewBox", "0 0 20 20");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("class", "fa-nav-icon");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  path.setAttribute("d", feature === "records"
    ? "M6 3h8v5a4 4 0 0 1-8 0V3ZM6 5H3v2a3 3 0 0 0 3 3m8-5h3v2a3 3 0 0 1-3 3m-4 2v5m-3 0h6"
    : "M3 3v14h14M6 12l3-3 3 2 5-6m-4 0h4v4");
  icon.append(path);
  node.append(icon, element("span", "fa-nav-label", label));
  node.title = label;
  return node;
}

const fixed = (value, digits = 0) => Number.isFinite(value) ? value.toFixed(digits) : "N/A";
const percent = value => Number.isFinite(value) ? fixed(value * 100, 1) + "%" : "N/A";
const signed = value => Number.isFinite(value) && value > 0 ? "+" + value : fixed(value);
const date = (value, language) => Number.isFinite(value)
  ? new Intl.DateTimeFormat(language, { dateStyle: "medium" }).format(value) : "N/A";

function aura(value, count, t) {
  const tier = category(value);
  const node = element("span", "fa-score", fixed(value, 2));
  if (tier) {
    node.style.color = tier.color;
    node.title = tier.name;
    node.setAttribute("aria-label", fixed(value, 2) + ", " + tier.name);
  }
  if (Number.isFinite(count)) {
    const certainty = count >= 16 ? "High Confidence" : count >= 8 ? "Medium Confidence" : "Low Confidence";
    const detail = count + "/20 · " + t(certainty);
    node.append(element("small", "fa-sample", detail));
  }
  return node;
}

export function finalRatingBadge(value, t) {
  const node = element("span", "fa-scoreboard-rating");
  node.append(element("span", "fa-label", "Aura"), aura(value, null, t));
  node.title = t("matchAura");
  return node;
}

function outcomes(results, t) {
  const row = element("span", "fa-outcomes");
  for (const result of results ?? []) {
    const pill = element("span", result === true ? "fa-won" : result === false ? "fa-lost" : "", result === true
      ? (t("win") === "Win" ? "W" : "В") : result === false ? (t("loss") === "Loss" ? "L" : "П") : "–");
    pill.title = result === true ? t("win") : result === false ? t("loss") : t("missing");
    pill.setAttribute("aria-label", pill.title);
    row.append(pill);
  }
  return row.childElementCount ? row : element("span", "", t("missing"));
}

function list(items, className = "fa-metrics") {
  const node = element("dl", className);
  for (const [label, value] of items) {
    const row = element("div", "fa-metric");
    const term = element("dt", "", label);
    const result = element("dd");
    result.append(value ?? "N/A");
    row.append(term, result);
    node.append(row);
  }
  return node;
}

function metrics(player, t) {
  const s = player.summary;
  return [
    ["ELO", fixed(player.elo)], [t("avgKills"), fixed(s?.kills, 1)], ["K/D", fixed(s?.kd, 2)],
    ["K/R", fixed(s?.kr, 2)], ["ADR", fixed(s?.adr, 1)],
    ["HS%", Number.isFinite(s?.hs) ? fixed(s.hs, 1) + "%" : "N/A"],
    [t("winrate"), percent(s?.winrate)]
  ];
}

export function playerStats(player, model, settings, open) {
  const t = translator(settings.language);
  const node = owned(button("", open, "fa-player-stats"));
  node.setAttribute("aria-label", player.nickname + " · " + t("roomStats"));
  if (settings.statistics) {
    const items = metrics(player, t);
    items[6][0] = t("compactWinrate");
    const grid = element("span", "fa-inline-metrics");
    for (const [label, value] of items) {
      const metric = element("span", "fa-inline-metric");
      metric.append(element("span", "fa-inline-label", label), element("span", "fa-inline-value", value));
      grid.append(metric);
    }
    node.append(grid);
  }
  if (settings.statistics || settings.rating) {
    const footer = element("span", "fa-card-footer");
    if (settings.statistics) footer.append(outcomes(player.summary?.results, t));
    if (settings.rating) {
      footer.append(element("span", "fa-label", "Aura"),
        aura(player.summary?.aura, player.summary?.auraCount ?? 0, t));
      if (model.finished) footer.append(element("span", "fa-label", t("matchAura")), aura(player.final?.rating, null, t));
    }
    node.append(footer);
  } else node.textContent = "Aura Form";
  return node;
}

export function prediction(model, settings, siteMap) {
  const t = translator(settings.language);
  const map = model.map || siteMap;
  const [a, b] = model.teams;
  const result = predictTeams(predictionInputs(a, map), predictionInputs(b, map));
  const node = owned(element("section", "fa-strip fa-prediction"));
  node.setAttribute("aria-label", "Aura Predict");
  const header = element("div", "fa-strip-heading");
  header.append(element("strong", "", "Aura Predict"),
    element("span", "fa-label", [t("experimental"), t(result.confidence)].join(" · ")));
  const numbers = element("div", "fa-predict-teams");
  numbers.append(element("span", "", a.name || t("teamA")),
    element("strong", "fa-predict-result", result.a === null ? t("insufficient") :
      fixed(result.a, 1) + "%  |  " + fixed(result.b, 1) + "%"),
    element("span", "", b.name || t("teamB")));
  node.append(header, numbers);
  if (Number.isFinite(result.a)) {
    const track = element("div", "fa-track");
    const fill = element("div", "fa-fill");
    fill.style.width = result.a + "%";
    track.append(fill);
    node.append(track);
  }
  if (map) node.append(element("small", "fa-label fa-map", t("selectedMap") + " · " + map));
  if (model.error && result.a === null) {
    node.append(element("small", "fa-label", errorText(model.error, t, settings.language)));
  }
  return node;
}

export function status(text, settingsAction) {
  const node = owned(element("div", "fa-strip fa-message", text));
  node.setAttribute("role", "status");
  if (settingsAction) node.append(settingsAction);
  return node;
}

export function warning(error, settings, openSettings) {
  const { language } = settings;
  const t = translator(language);
  const fixable = ["no-api", "unauthorized", "forbidden", "nickname"].includes(error?.code);
  return status(errorText(error, t, language), fixable ? button(t("settings"), openSettings) : null);
}

export class Panel {
  constructor() {
    this.dialog = owned(element("dialog", "fa-dialog"));
    this.dialog.setAttribute("aria-labelledby", "fa-panel-title");
    this.dialog.addEventListener("click", event => {
      if (event.target === this.dialog) {
        const box = this.dialog.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) {
          this.close();
        }
      }
    });
    this.dialog.addEventListener("close", () => {
      if (this.dialog.open) return;
      this.request?.abort();
      this.dialog.remove();
      if (this.trigger?.isConnected) this.trigger.focus({ preventScroll: true });
    });
  }

  show(title, t, trigger) {
    this.request?.abort();
    this.request = new AbortController();
    this.trigger = trigger;
    const heading = element("header", "fa-dialog-heading");
    const label = element("h2", "", title);
    label.id = "fa-panel-title";
    const dismiss = button("×", () => this.close(), "fa-close");
    dismiss.setAttribute("aria-label", t("close"));
    heading.append(label, dismiss);
    this.body = element("div", "fa-dialog-body");
    this.dialog.replaceChildren(heading, this.body);
    if (!this.dialog.isConnected) document.body.append(this.dialog);
    if (!this.dialog.open) this.dialog.showModal();
    dismiss.focus({ preventScroll: true });
    return this.request.signal;
  }

  close() {
    this.request?.abort();
    if (this.dialog.open) this.dialog.close();
  }
}

function formView(summary, t) {
  const form = summary?.form;
  const panel = element("section", "fa-form");
  const title = element("h3", "", "Aura Form");
  panel.append(title, element("span", "fa-form-state", form?.state ? t(form.state) : t("insufficient")));
  const points = form?.points ?? [];
  if (points.some(Number.isFinite)) {
    const chart = element("div", "fa-form-chart");
    chart.setAttribute("role", "img");
    chart.setAttribute("aria-label", t("formChart") + " · " + points.map(point => fixed(point, 2)).join(", "));
    for (const point of points) {
      const bar = element("span", "fa-form-bar");
      const tier = category(point);
      if (tier) {
        bar.style.height = point * 10 + "%";
        bar.style.backgroundColor = tier.color;
      }
      bar.title = fixed(point, 2);
      chart.append(bar);
    }
    panel.append(chart);
  }
  panel.append(list([
    [t("recentAura"), aura(summary?.aura, summary?.auraCount ?? 0, t)],
    [t("recentFive"), aura(form?.recentAura == null ? null : Math.round(form.recentAura * 100) / 100, null, t)],
    [t("fiveAdr"), fixed(form?.recentAdr, 1)], [t("olderAdr"), fixed(form?.baselineAdr, 1)],
    [t("winrate"), percent(form?.winrate)],
    [t("eloChange"), signed(form?.eloDelta) + (form?.eloCount ? " (" + form.eloCount + ")" : "")]
  ]));
  return panel;
}

export function playerDetails(player, model, settings) {
  const t = translator(settings.language);
  const root = element("div", "fa-detail-stack");
  if (settings.statistics) {
    root.append(list([...metrics(player, t), [t("lastFive"), outcomes(player.summary?.results, t)]]));
  }
  if (settings.rating) {
    const ratings = [[t("recentAura"), aura(player.summary?.aura, player.summary?.auraCount ?? 0, t)]];
    if (model.finished) ratings.unshift([t("matchAura"), aura(player.final?.rating, null, t)]);
    root.append(list(ratings));
  }
  if (settings.form) root.append(formView(player.summary, t));
  return root;
}

export function rivalDetails(rival, coverage, language) {
  const t = translator(language);
  return list([
    [t("together"), String(rival.together)], [t("opposed"), String(rival.opposed)],
    [t("allyWins"), String(rival.allyWins)], [t("rivalWins"), String(rival.wins)],
    [t("allyLosses"), String(rival.allyLosses)], [t("rivalLosses"), String(rival.losses)],
    [t("lastEncounter"), date(rival.last, language)],
    [t("historyRange"), date(coverage.from, language) + " – " + date(coverage.to, language) +
      " · " + coverage.matches + " " + t("matches")]
  ]);
}

function recordValue(key, entry, language) {
  const value = fixed(entry?.value, key === "best" ? 2 : key === "highest" ? 1 : 0);
  if (!MATCH_ID.test(entry?.id ?? "")) return value;
  const link = element("a", "fa-record-link", value);
  link.href = "/" + (language === "ru" ? "ru" : "en") + "/cs2/room/" + entry.id;
  return link;
}

export function recordsView(data, settings, openSettings) {
  const t = translator(settings.language);
  const root = element("div", "fa-detail-stack");
  root.append(element("p", "fa-label", data.player.nickname + " · " +
    t("personalSample") + " · " + data.recordCoverage.matches + " " + t("matches")));
  root.append(list(Object.entries(data.entries).map(([key, entry]) => [t(key), recordValue(key, entry, settings.language)])));
  root.append(element("p", "fa-label", t("mvpSample") + " · " + data.recordCoverage.mvpChecked +
    "/" + data.recordCoverage.mvpMatches));
  if (data.improved.length) {
    const notice = element("p", "fa-record-toast", t("personalBest") + " · " + data.improved.map(t).join(", "));
    notice.setAttribute("role", "status");
    root.prepend(notice);
  }
  if (data.error) root.append(warning(data.error, settings, openSettings));
  return root;
}

export function forecastView(data, settings, openSettings) {
  const t = translator(settings.language);
  const root = element("div", "fa-detail-stack");
  const controls = element("div", "fa-periods");
  const metricsRegion = element("div", "fa-detail-stack");
  const cached = new Map();
  const select = horizon => {
    for (const control of controls.children) control.setAttribute("aria-pressed", String(+control.dataset.horizon === horizon));
    if (!cached.has(horizon)) cached.set(horizon, forecastElo(data.player.elo, data.matches, horizon));
    const forecast = cached.get(horizon);
    metricsRegion.replaceChildren(list([
      [t("currentElo"), fixed(data.player.elo)], [t("expectedElo"), fixed(forecast?.expected)],
      [t("delta"), signed(forecast?.change)], [t("chances"), percent(forecast?.increase)],
      [t("range"), forecast ? fixed(forecast.lower) + " – " + fixed(forecast.upper) : "N/A"],
      [t("recentForm"), data.summary.form.state ? t(data.summary.form.state) : t("insufficient")]
    ]), element("p", "fa-label", forecast ?
      t("experimental") + " · " + t("eloCoverage") + " " + forecast.samples : t("eloMissing")));
  };
  for (const horizon of [5, 10, 20]) {
    const tab = button(horizon + " " + t("matches"), () => select(horizon));
    tab.dataset.horizon = horizon;
    controls.append(tab);
  }
  select(5);
  root.append(element("p", "fa-label", data.player.nickname), controls, metricsRegion);
  if (settings.form) root.append(formView(data.summary, t));
  if (data.error) root.append(warning(data.error, settings, openSettings));
  return root;
}
