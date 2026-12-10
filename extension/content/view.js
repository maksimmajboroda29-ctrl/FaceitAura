import { category } from "../shared/engine.js";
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

export const fixed = (value, digits = 0) => Number.isFinite(value) ? value.toFixed(digits) : "N/A";
const percent = value => Number.isFinite(value) ? fixed(value * 100, 1) + "%" : "N/A";
export const signed = value => Number.isFinite(value) && value > 0 ? "+" + value : fixed(value);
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

function metrics(player, settings, t, showElo = true) {
  if (!settings.statistics) return [];
  const s = player.cardSummary;
  const number = (value, digits = 0) => Number.isFinite(value) ? fixed(value, digits) : "—";
  const percentage = value => Number.isFinite(value) ? percent(value) : "—";
  const entries = [
    ["showKills", t("avgKills"), number(s?.kills, 1)],
    ["showKd", "K/D", number(s?.kd, 2)], ["showKr", "K/R", number(s?.kr, 2)], ["showAdr", "ADR", number(s?.adr, 1)],
    ["showHs", "HS%", percentage(Number.isFinite(s?.hs) ? s.hs / 100 : null)],
    ["showWinrate", t("winrate"), percentage(s?.winrate)]
  ];
  if (showElo) entries.push(["showElo", t("currentElo"), number(player.currentElo)]);
  return entries.filter(([key]) => settings[key]);
}

function cardPeriod(player, t) {
  const size = player.cardSummary?.games ?? 0;
  return t("cardLastThirty") + (size < 30 ? " · " + size + "/30" : "");
}

export function playerStats(player, model, settings, hasNativeElo) {
  const t = translator(settings.language);
  const items = metrics(player, settings, t, !hasNativeElo || Number.isFinite(player.currentElo));
  const showRating = settings.rating && settings.showAura;
  if (!items.length && !showRating) return null;
  const node = owned(element("span", "fa-player-stats"));
  if (items.length) {
    const history = element("span", "fa-card-rolling");
    history.dataset.period = "last-30";
    const grid = element("span", "fa-inline-metrics");
    for (const [key, label, value] of items) {
      const metric = element("span", "fa-inline-metric");
      const short = key === "showWinrate" ? t("compactWinrate") : key === "showElo" ? "ELO" : label;
      metric.dataset.metric = key;
      metric.append(element("span", "fa-inline-label", short), element("span", "fa-inline-value", value));
      metric.firstChild.title = label;
      grid.append(metric);
    }
    history.append(element("span", "fa-label fa-card-period", cardPeriod(player, t)), grid);
    node.append(history);
  }
  if (showRating) {
    const label = t(model.finished ? "matchAura" : "recentAura");
    const rating = model.finished ? player.final?.rating : player.cardAura?.rating;
    const score = aura(rating, null, t);
    const corner = element("span", "fa-card-aura");
    corner.dataset.metric = "showAura";
    corner.dataset.auraPeriod = model.finished ? "match" : "last-20";
    corner.title = label;
    score.setAttribute("aria-label", label + " · " + fixed(rating, 2));
    if (!Number.isFinite(rating)) score.textContent = "—";
    corner.append(element("span", "fa-inline-label", "Aura"), score);
    node.append(corner);
  }
  return node;
}

export function prediction({ result, phase, loading, error }, settings, openSettings) {
  const t = translator(settings.language);
  const node = owned(element("section", "fa-strip fa-prediction"));
  node.id = "fa-aura-predict";
  node.setAttribute("aria-label", "Aura Predict");
  const header = element("div", "fa-strip-heading");
  header.append(element("strong", "", "Aura Predict"));
  if (result) header.append(element("span", "fa-label", t(result.confidence)));
  node.append(header);
  const message = phase === "closed" ? t(result ? "predictFrozen" : "predictNoSnapshot") :
    loading ? t("predictLoading") : result?.a === null || !result && !error ? t("predictUnavailable") : "";
  if (message) {
    const status = element("small", "fa-label fa-predict-status", message);
    status.setAttribute("role", "status");
    node.append(status);
  }
  if (error) {
    const notice = element("div", "fa-strip-heading");
    notice.append(element("small", "fa-label", errorText(error, t, settings.language)));
    if (["no-api", "forbidden", "unauthorized", "upstream-auth"].includes(error.code)) {
      notice.append(button(t("settings"), () => openSettings("statistics")));
    }
    node.append(notice);
  }
  if (!result) return node;

  const names = [result.names?.[0] || t("teamA"), result.names?.[1] || t("teamB")];
  const labels = { elo: "predictElo", aura: "recentAura", map: "predictMap", form: "predictForm", synergy: "together" };
  const percent = new Intl.NumberFormat(settings.language, { style: "percent", minimumFractionDigits: 1,
    maximumFractionDigits: 1 });
  const display = (factor, index) => {
    const value = result.factors.find(entry => entry.key === factor)?.observed[index];
    if (!Number.isFinite(value)) return "—";
    if (factor === "map" || factor === "form") return percent.format(value);
    return value.toLocaleString(settings.language, { maximumFractionDigits: factor === "elo" ? 0 : 2 });
  };
  const summary = element("div", "fa-predict-summary");
  const descriptor = key => element("span", "fa-label", t(labels[key]));
  summary.append(element("span"), ...names.map(name => element("strong", "fa-predict-team", name)));
  if (Number.isFinite(result.a)) {
    summary.append(element("span", "fa-label", t("predictWin")), ...[result.a, result.b].map(chance =>
      element("strong", "fa-predict-result", percent.format(chance / 100))));
  }
  node.append(summary);
  if (Number.isFinite(result.a)) {
    const track = element("div", "fa-track");
    track.setAttribute("aria-hidden", "true");
    const fill = element("div", "fa-fill");
    fill.style.width = result.a + "%";
    track.append(fill);
    node.append(track);
  }
  const metrics = element("div", "fa-predict-summary");
  for (const key of ["elo", "aura", "map", "form"]) {
    metrics.append(descriptor(key), ...[0, 1].map(index => element("span", "fa-predict-metric", display(key, index))));
  }
  node.append(metrics);
  node.append(element("small", "fa-label", result.map ? t("selectedMap") + " · " +
    result.map[0].toUpperCase() + result.map.slice(1) : t("predictNoMap")));
  const details = element("details", "fa-predict-details");
  details.append(element("summary", "", t("predictExplain")), element("p", "fa-label", t("predictMethod")));
  const factors = element("ul", "fa-predict-factors");
  for (const factor of result.factors) {
    const used = factor.effective ? percent.format(factor.effective) : t("predictUnused");
    factors.append(element("li", "", t(labels[factor.key]) + " · " + percent.format(factor.weight) + " → " + used));
  }
  details.append(factors);
  node.append(details);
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
  const fixable = ["no-api", "unauthorized", "forbidden", "upstream-auth", "nickname"].includes(error?.code);
  return status(errorText(error, t, language), fixable ? button(t("settings"), () => openSettings("statistics")) : null);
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

export function formView(summary, t) {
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
  const items = metrics(player, settings, t);
  if (items.length) {
    root.append(element("small", "fa-label", cardPeriod(player, t)), list(items.map(([, label, value]) => [label, value])));
    root.append(list([[t("lastFive"), outcomes(player.cardSummary?.results, t)]]));
  }
  if (settings.rating) {
    const ratings = model.finished ? [[t("matchAura"), aura(player.final?.rating, null, t)]] :
      [[t("recentAura"), aura(player.cardAura?.rating, player.cardAura?.count ?? 0, t)]];
    root.append(list(ratings));
  }
  if (settings.form) root.append(formView(player.summary, t));
  return root;
}

export function rivalDetails(rival, coverage, language) {
  const t = translator(language);
  const winRate = (wins, losses) => wins + losses > 0 ? percent(wins / (wins + losses)) : "—";
  const root = element("div", "fa-detail-stack");
  root.append(list([
    [t("encounters"), String(rival.together + rival.opposed)],
    [t("together"), String(rival.together)], [t("opposed"), String(rival.opposed)],
    [t("allyWins"), String(rival.allyWins)], [t("rivalWins"), String(rival.wins)],
    [t("allyLosses"), String(rival.allyLosses)], [t("rivalLosses"), String(rival.losses)],
    [t("allyRate"), winRate(rival.allyWins, rival.allyLosses)], [t("rivalRate"), winRate(rival.wins, rival.losses)],
    [t("lastEncounter"), date(rival.last, language)],
    [t("rivalSample"), String(coverage.matches) + "/100"]
  ]));
  if (coverage.unverified || coverage.limited || coverage.error || rival.encounters.some(match => match.won === null)) {
    root.append(element("p", "fa-label", t("rivalUnknown")));
  }
  root.append(element("h3", "", t("rivalHistory")));
  const history = element("ol", "fa-encounters");
  for (const encounter of rival.encounters) {
    const row = element("li", "fa-encounter");
    const result = typeof encounter.won === "boolean" ? t(encounter.won ? "win" : "loss") : "—";
    row.append(matchLink(encounter.id, language, date(encounter.date, language)),
      element("span", "fa-label", t(encounter.together ? "together" : "opposed")),
      element("span", encounter.won === true ? "fa-win-text" : encounter.won === false ? "fa-loss-text" : "", result));
    history.append(row);
  }
  root.append(history);
  return root;
}

function matchLink(id, language, label) {
  if (!MATCH_ID.test(id ?? "")) return element("span", "", label);
  const link = element("a", "fa-record-link", label);
  link.href = "/" + (language === "ru" ? "ru" : "en") + "/cs2/room/" + id;
  return link;
}

export function recordsView(data, settings, openSettings) {
  const t = translator(settings.language);
  const root = element("div", "fa-detail-stack");
  root.append(element("p", "fa-label", data.player.nickname + " · " +
    t("personalSample") + " · " + data.recordCoverage.matches + " " + t("matches")));
  const grid = element("div", "fa-record-grid");
  const partialMvp = data.recordCoverage.mvpChecked < data.recordCoverage.mvpMatches;
  for (const [key, entry] of Object.entries(data.entries)) {
    const card = element("article", "fa-record-card");
    card.dataset.record = key;
    const digits = ["kd", "kr", "best"].includes(key) ? 2 : key === "highest" ? 1 : 0;
    card.append(element("h3", "", t(key)), element("strong", "fa-record-value", entry ?
      (key === "mvps" && partialMvp ? "≥ " : "") + fixed(entry.value, digits) : "—"));
    if (!entry) card.append(element("small", "fa-label", t("recordsUnavailable")));
    if (entry?.date) card.append(element("small", "fa-label", [date(entry.date, settings.language),
      ...entry.maps.map(map => map[0].toUpperCase() + map.slice(1))].join(" · ")));
    if (Number.isFinite(entry?.covered) && entry.covered < data.recordCoverage.matches) {
      card.append(element("small", "fa-label", t("personalSample") + " · " + entry.covered + "/" + data.recordCoverage.matches));
    }
    if (entry?.id) card.append(matchLink(entry.id, settings.language, t("recordMatchLink")));
    grid.append(card);
  }
  root.append(grid);
  root.append(element("p", "fa-label", t("mvpSample") + " · " + data.recordCoverage.mvpChecked +
    "/" + data.recordCoverage.mvpMatches + (partialMvp ? " · " + t("recordsPartial") : "")));
  if (data.archiveLimited) root.append(status(t("recordsArchive")));
  if (data.improved.length) {
    const notice = element("p", "fa-record-toast", t("personalBest") + " · " + data.improved.map(t).join(", "));
    notice.setAttribute("role", "status");
    root.prepend(notice);
  }
  if (data.error) root.append(warning(data.error, settings, openSettings));
  return root;
}
