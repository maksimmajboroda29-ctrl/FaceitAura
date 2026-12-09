import { ID, MATCH_ID, NICKNAME } from "../shared/api-routes.js";

const includes = text => "[data-testid='" + text + "']";
const sidebarSelector = [
  "aside nav", "nav[aria-orientation='vertical']", includes("sidebar-navigation"),
  includes("left-sidebar"), includes("sidebar"), "nav", "[role='navigation']"
].join(",");
const cardSelector = [
  "[data-player-id]", "[data-testid='player-card']", "[data-testid='matchroom-player']",
  "[data-testid='roster-player']", "li"
].join(",");
const nicknameSelector = "[data-testid='player-nickname'],[data-testid='player-name']";
export const faceitNickname = "[class*='Nickname__Name-']";
export const nativeRoster = "[class*='Roster__Wrapper-']";
export const nativeCard = nativeRoster + " [class*='ListContentPlayer__Background-']";
export const nativeScoreboard = "[class*='Scoreboard__Main-']";

export function avatarKey(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".faceit-cdn.net")) return "";
    const id = url.pathname.match(/\/images\/([a-f\d-]+)\.[a-z]+$/i)?.[1];
    return ID.test(id ?? "") ? id.toLowerCase() : "";
  } catch { return ""; }
}

function avatarOf(node) {
  return avatarKey(node.querySelector("img[class*='Avatar__Image-']")?.getAttribute("src"));
}

export function roomRoute(path = location.pathname) {
  const parts = path.split("/").filter(Boolean);
  const index = parts.indexOf("room");
  if (index < 1 || parts[index - 1] !== "cs2" || !MATCH_ID.test(parts[index + 1] ?? "")) return null;
  return { id: parts[index + 1], overview: !parts[index + 2] || parts[index + 2] === "overview",
    scoreboard: parts[index + 2] === "scoreboard" };
}

export function pageLanguage(fallback) {
  const urlLocale = location.pathname.split("/")[1]?.toLowerCase();
  const locale = /^(ru|en)(?:-|$)/.test(urlLocale ?? "") ? urlLocale : document.documentElement.lang;
  const language = locale?.toLowerCase().split(/[-_]/)[0];
  return language === "ru" || language === "en" ? language : fallback;
}

export function mainRegion() {
  return document.querySelector("main,[role='main'],#main-content,#content,[data-testid='matchroom']");
}

export function sidebar() {
  return [...document.querySelectorAll(sidebarSelector)].find(node => {
    if (node.closest("header,footer,[data-fa-owned]")) return false;
    const box = node.getBoundingClientRect();
    if (box.height < 130 || box.width < 45 || box.width > 360 || box.left < -2 || box.left > 220) return false;
    return [...node.querySelectorAll("a[href]")].filter(link => link.getClientRects().length).length >= 2;
  }) ?? null;
}

function fromLink(link) {
  const href = link.getAttribute("href");
  if (!href) return "";
  try {
    const url = new URL(href, location.href);
    if (url.origin !== location.origin) return "";
    const path = url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?players\/([^/]+)/i);
    const name = path ? decodeURIComponent(path[1]) : "";
    return NICKNAME.test(name) ? name : "";
  } catch {
    return "";
  }
}

export function accountNickname() {
  const owner = "[data-testid='my-profile-link'],[data-testid='current-user'],[data-testid='account-menu']," +
    "[data-testid='user-menu'],[data-testid='user-avatar-menu'],[data-testid='user-profile-menu']," +
    "[data-testid='my-profile'],header a[aria-label='My profile' i],header a[aria-label='Мой профиль' i]";
  for (const account of document.querySelectorAll(owner)) {
    const explicit = account.getAttribute("data-nickname") ?? account.getAttribute("data-player-nickname");
    if (NICKNAME.test(explicit ?? "")) return explicit;
    const links = account.matches("a[href]") ? [account] : [...account.querySelectorAll("a[href*='/players/']")];
    const names = [...new Set(links.map(fromLink).filter(Boolean))];
    if (names.length === 1) return names[0];
  }
  for (const button of document.querySelectorAll("header [aria-haspopup][aria-controls], [role='banner'] [aria-haspopup][aria-controls]")) {
    const label = button.getAttribute("aria-label") ?? "";
    if (!/(account|user menu|my profile|аккаунт|меню пользователя|мой профиль)/i.test(label)) continue;
    const menu = document.getElementById(button.getAttribute("aria-controls"));
    const names = [...new Set([...menu?.querySelectorAll("a[href*='/players/']") ?? []].map(fromLink).filter(Boolean))];
    if (names.length === 1) return names[0];
  }
  return "";
}

export function accountSignedOut() {
  const controls = document.querySelectorAll("[data-testid='login-button'],header button,[role='banner'] button");
  return [...controls].some(control => control.getClientRects().length &&
    (control.getAttribute("data-testid") === "login-button" ||
      /^(log in|sign in|войти)$/i.test(control.getAttribute("aria-label") ?? control.textContent.trim())));
}

export function selectedMap() {
  const item = mainRegion()?.querySelector("[data-testid='selected-map']," +
    "[data-testid='voting-map'][data-selected='true'],[data-testid='map-pick'][aria-selected='true']");
  const value = item?.getAttribute("data-map-name") ?? item?.querySelector("img[alt]")?.alt ?? item?.textContent;
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/^de_/, "").replace(/[^a-z0-9]/g, "") : "";
}

export function rosterCards(teams) {
  const region = mainRegion() ?? document.querySelector("[data-testid='matchroom']");
  if (!region) return new Map();
  const players = teams.flatMap(team => team.players);
  const byName = new Map(players.map(player => [player.nickname.toLowerCase(), player.id]));
  const byId = new Map(players.map(player => [player.id, player]));
  const found = new Map();
  const unresolved = [];
  for (const card of region.querySelectorAll(nativeCard)) {
    const nickname = card.querySelector(faceitNickname);
    if (!nickname || !card.getClientRects().length) continue;
    const id = byName.get(nickname?.textContent.trim().toLowerCase());
    const trigger = card.closest("[data-base-ui-click-trigger],a,button,[role='button']");
    const mount = { card, nickname, after: trigger ?? card, avatar: avatarOf(card) };
    if (id && !found.has(id)) found.set(id, mount);
    else unresolved.push(mount);
  }
  for (const mount of unresolved) {
    if (!mount.avatar || unresolved.filter(entry => entry.avatar === mount.avatar).length !== 1) continue;
    const matching = players.filter(player => (ID.test(player.avatar ?? "") ? player.avatar : avatarKey(player.avatar)) === mount.avatar);
    if (matching.length === 1 && !found.has(matching[0].id)) found.set(matching[0].id, mount);
  }
  if (found.size === players.length) return found;
  const anchors = [...region.querySelectorAll("a[href*='/players/'],[data-player-id]," + nicknameSelector)];
  const sightings = new Map();
  for (const anchor of anchors) {
    if (anchor.closest("[data-fa-owned], table, [role='table'], nav, [role='dialog'], header, footer")) continue;
    const name = fromLink(anchor) || (anchor.matches(nicknameSelector) ? anchor.textContent.trim() : "");
    const rawId = anchor.getAttribute("data-player-id");
    const id = ID.test(rawId ?? "") ? rawId : byName.get(name.toLowerCase());
    if (byId.has(id)) sightings.set(anchor, id);
  }
  const split = new WeakMap();
  function playerIds(node) {
    if (!split.has(node)) {
      split.set(node, new Set([...sightings.entries()].filter(([anchor]) => node.contains(anchor)).map(([, id]) => id)));
    }
    return split.get(node);
  }
  for (const [anchor, id] of sightings) {
    if (found.has(id) || !anchor.getClientRects().length) continue;
    const candidate = anchor.closest(cardSelector);
    let card = candidate && !candidate.closest("a,button") && playerIds(candidate).size === 1 ? candidate : null;
    if (!card) {
      // Profile links can sit inside another control. Only use a wrapper whose siblings show other roster members.
      for (let node = anchor.parentElement, depth = 0; node && node !== region && depth < 6;
        node = node.parentElement, depth += 1) {
        if (node.closest("a,button") || playerIds(node).size !== 1) continue;
        if (node.parentElement && playerIds(node.parentElement).size > 1) {
          card = node;
          break;
        }
      }
    }
    if (!card || foundHasCard(found, card)) continue;
    const nickname = [...sightings].find(([node, nodeId]) => nodeId === id && node !== card && card.contains(node) &&
      (node.matches(nicknameSelector) || node.matches("a") && node.textContent.trim()))?.[0] ?? null;
    found.set(id, { card, nickname });
  }
  return found;
}

export function scoreboardRows() {
  return [...document.querySelectorAll(nativeScoreboard + " tbody tr")].flatMap(row => {
    const cell = row.querySelector("td[data-column='player']");
    const nickname = cell?.querySelector(faceitNickname);
    const name = nickname?.textContent.trim();
    return NICKNAME.test(name ?? "") && row.getClientRects().length
      ? [{ row, cell, nickname, name, avatar: avatarOf(cell) }] : [];
  });
}

function foundHasCard(found, card) {
  return [...found.values()].some(entry => entry.card === card || entry.card.contains(card) || card.contains(entry.card));
}

export function noticeHost() {
  const main = mainRegion();
  if (!main) return null;
  const explicit = main.querySelector("[data-testid='matchroom-summary'],[data-testid='matchroom-content']");
  return explicit ?? main;
}
