import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { finishedId, playerId, players, roomId, routeData, scoreboard } from "./fixtures.mjs";

const profile = await mkdtemp(join(tmpdir(), "faceitaura-browser-"));
const extension = join(profile, "extension");
const proxy = "https://stats.example.test/faceit";
execFileSync(process.execPath, [fileURLToPath(new URL("../scripts/package-extension.mjs", import.meta.url)),
  proxy, extension]);
const contextOptions = {
  headless: true,
  viewport: { width: 1200, height: 900 },
  acceptDownloads: true
};
const extensionArgs = ["--disable-extensions-except=" + extension, "--load-extension=" + extension];
const settingsPath = "/settings/index.html";
const site = "https://www.faceit.com";
const matchPath = id => "/en/cs2/room/" + id;
const sampleImage = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4AWL6z8DwHwAAAP//A3ONEwAAAAZJREFUAwAFCgIByRpMngAAAABJRU5ErkJggg==", "base64");
const animatedImage = Buffer.from(
  "47494638396101000100800000ff00000000ff21ff0b4e45545343415045322e300301000000" +
  "21f904000a0000002c000000000100010000020244010021f904000a0000002c00000000010001000002024c01003b", "hex"
);
const recoveryId = "1-9abcdeff-0000-4000-8000-000000000003";
const rateId = "1-9abcdeff-0000-4000-8000-000000000004";
const deniedId = "1-9abcdeff-0000-4000-8000-000000000005";
const matchingAvatar = '<img class="Avatar__Image-fixture" src="https://distribution.faceit-cdn.net/images/' +
  playerId(0) + '.jpg" alt="">';
const body = '<div id="root"><div class="workspace-shell"><header><div class="fixture_accountRow"><button class="fixture_profileLink" ' +
  'aria-haspopup="dialog" data-base-ui-click-trigger><span class="fixture_nickname">MyPlayer</span> Online</button></div></header>' +
  '<aside><nav data-testid="sidebar-navigation"><a href="/en/cs2">CS2</a><a href="/en/cs2">Leagues</a></nav></aside>' +
  '<main id="main-content"><h1>Matchroom</h1><section data-testid="matchroom-summary">' +
  '<span data-testid="selected-map" data-map-name="Mirage">Mirage</span></section><div id="canvas-body"><div class="styles__MainHolder-sc-5d25c638-fixture">' +
  '<a href="/en/matchmaking" style="display: contents"><span class="Button__StyledBase-fixture">Matchmaking</span></a><div class="rosters styles__Grid-sc-defb941-fixture">' +
  [players.slice(0, 5), players.slice(5)].map(team => '<div class="styles__Column-sc-defb941-fixture"><div class="Roster__Wrapper-fixture">' + team.map(player =>
    '<div data-base-ui-click-trigger aria-haspopup="dialog"><div class="ListContentPlayer__Background-fixture" data-fixture-id="' + player.player_id + '">' +
    (player.player_id === playerId(0) ? matchingAvatar : "") + '<span class="Nickname__Name-fixture">' + player.nickname + '</span>' +
    '<span class="native-elo"><img alt="Elo"><span>' + player.faceit_elo + '</span></span><img alt="Skill level 10">' +
    '<button class="native">Native action</button></div></div>').join("") + '</div></div>')
    .join('<div class="styles__Column-sc-defb941-fixture" data-native-center><button id="native-ready">Ready</button></div>') +
  '</div></div></div></main></div></div>';
const finalResults = scoreboard().rounds[0].teams.map((team, index) => {
  const items = team.players.map(player => {
    const nick = players.find(item => item.player_id === player.player_id).nickname;
    const stats = player.player_stats;
    const renamed = player.player_id === playerId(0);
    return '<tr><td data-column="player">' + (renamed ? matchingAvatar : "") +
      '<span class="Nickname__Name-fixture">' + (renamed ? "PreviousNickname" : nick) +
      '</span></td><td data-column="kills">' + stats.Kills + '</td><td data-column="deaths">' + stats.Deaths +
      '</td><td data-column="adr">' + stats.ADR + '</td><td data-column="kr">' + (+stats.Kills / 24).toFixed(2) +
      '</td></tr>';
  });
  return '<div class="styles__TeamCard-sc-5837879e-fixture"><span>' +
    [11, 13][index] + '</span></div><table><tbody>' + items.join("") + '</tbody></table>';
}).join("");
const fixture = '<!doctype html><html><meta charset="utf-8"><title>Matchroom fixture</title><style>' +
  'body{margin:0;background:#15151b;color:#eee;font:14px system-ui;} header{height:50px;padding-left:12px} ' +
  '#root{background:#17171d;min-height:100vh}.workspace-shell{background:linear-gradient(#202028,#1c1c24);min-height:100vh}' +
  'a{color:inherit;} aside{float:left;width:105px} nav{min-height:400px;background:#222;} nav a{display:block} ' +
  'main{margin-left:120px;padding:8px 20px;background:#17171d;} ul{flex:1;display:grid;gap:7px;margin:0;padding:0;} ' +
  '#canvas-body div[class*="styles__MainHolder-"]{background:#121212;border:1px solid white;padding:3px} ' +
  '[class*="Roster__Wrapper-"]{display:grid;flex:1;gap:4px} [class*="ListContentPlayer__Background-"]{display:flex;justify-content:space-between;background:#121212;padding:6px} ' +
  '.ListContentPlayer__Background-fixture{min-height:52px;position:relative}.ListContentPlayer__Background-fixture>.Avatar__Image-fixture{position:absolute;top:3px;left:2px;width:47px;height:62px}.ListContentPlayer__Background-fixture>.Avatar__Image-fixture+.Nickname__Name-fixture{margin-left:49px} ' +
  '[class*="Button__StyledBase-"]{background:rgb(255,75,0);color:white;display:inline-block;padding:5px} ' +
  'td[data-column=player]{position:sticky;left:0;width:165px} td{padding:5px;} ' +
  '.fa-player-stats{grid-column:1/-1}.rosters{display:flex;gap:13px}.rosters>div{flex:1;min-width:0} </style><body>' + body + '</body></html>';

let context;
let extensionId;
let worker;
let sitePage;
const errors = [];

async function start() {
  context = await chromium.launchPersistentContext(profile, {
    ...contextOptions, channel: "chromium", args: extensionArgs
  });
  worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker", { timeout: 12_000 });
  extensionId ??= new URL(worker.url()).host;
  context.on("page", page => page.on("pageerror", error => errors.push(error.message)));
  await context.route("https://www.faceit.com/**", route => route.fulfill({
    status: 200, contentType: "text/html; charset=utf-8", body: fixture,
    headers: { "Content-Security-Policy": "default-src 'none'; img-src 'none'; style-src 'unsafe-inline'" }
  }));
  const paths = ["/matches/" + roomId, "/matches/" + finishedId, "/matches/" + finishedId + "/stats", "/players"];
  for (const player of players) {
    for (const suffix of ["", "/games/cs2/stats", "/stats/cs2", "/history"]) {
      paths.push("/players/" + player.player_id + suffix);
    }
  }
  const responses = Object.fromEntries(paths.map(path => [path, routeData(new URL(site + path))]));
  for (const id of [recoveryId, rateId, deniedId]) responses["/matches/" + id] = { ...responses["/matches/" + roomId], match_id: id };
  await worker.evaluate(fixtures => {
    globalThis.browserTest = { requests: [], failure: 0, fixtures, offset: 0 };
    const now = Date.now;
    Date.now = () => now() + globalThis.browserTest.offset;
    globalThis.fetch = async function (input, options) {
      if (this !== globalThis) throw new TypeError("Worker fetch requires its global receiver");
      options.signal.throwIfAborted();
      const url = new URL(input);
      if (url.origin !== "https://stats.example.test") throw new Error("Unexpected network origin");
      globalThis.browserTest.requests.push({ path: url.pathname, authorization: options.headers.Authorization });
      const failure = globalThis.browserTest.failure;
      if (failure) return Response.json({}, { status: failure, headers: { "Retry-After": failure === 429 ? "60" : "1" } });
      const path = url.pathname.replace(/^\/faceit/, "");
      const payload = path === "/status" ? { status: "ok", checkedAt: Date.now() } : fixtures[path];
      return Response.json(payload ?? {}, { status: payload ? 200 : 404 });
    };
  }, responses);
}

async function openSettings() {
  const page = await context.newPage();
  await page.goto("chrome-extension://" + extensionId + settingsPath);
  await page.locator("#app[aria-busy='false']").waitFor();
  return page;
}

const waitCount = (page, selector, count) => page.waitForFunction(({ selector, count }) =>
  document.querySelectorAll(selector).length === count, { selector, count }, { timeout: 14_000 });

try {
  await start();
  let settings = await openSettings();
  sitePage = await context.newPage();
  await sitePage.goto(site + "/en/cs2");
  await sitePage.locator("html[data-fa-wallpaper]:not([data-fa-pending])").waitFor();
  assert.ok(await sitePage.locator(".fa-wallpaper canvas").evaluate(canvas => canvas.width >= 1600));
  assert.deepEqual(await sitePage.locator("html").evaluate(root =>
    ["blur", "dim", "tint", "accent", "radius"].map(name => root.style.getPropertyValue("--fa-" + name))),
  ["2px", "0.3", "0.65", "#E99BB8", "10px"]);
  assert.deepEqual(await sitePage.locator(".workspace-shell").evaluate(node => [node.dataset.faSurface,
    getComputedStyle(node).backgroundImage, document.querySelector('main').dataset.faSurface]), ["shell-gradient", "none", "shell"]);
  assert.equal(await sitePage.locator("main").evaluate(node => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
  await waitCount(sitePage, ".fa-nav-button svg", 2);
  if (process.env.FACEITAURA_TEST_SCREENSHOT) {
    const folder = process.env.FACEITAURA_TEST_SCREENSHOT;
    await mkdir(folder, { recursive: true });
    await sitePage.screenshot({ path: join(folder, "fixture.png") });
  }
  assert.equal(await worker.evaluate(() => globalThis.browserTest.requests.length), 0);
  await sitePage.evaluate(() => {
    history.pushState({}, "", "/ru/home");
    document.querySelector("#canvas-body").insertAdjacentHTML("afterbegin", `<div id="home-premium"
      class="native style__Banner-sc-87de9ff3-0 fixture" style="height:180px">Обновить сейчас</div>
      <section id="home-feed"><div role="alert">Important notice</div>
      <div id="other-promo" class="style__Banner-sc-87de9ff3-0">Other placement</div></section>`);
  });
  const premium = sitePage.locator("#home-premium");
  const feed = sitePage.locator("#home-feed");
  await premium.waitFor({ state: "visible" });
  const originalTop = (await feed.boundingBox()).y;
  const cleanUi = settings.locator('input[name="cleanUi"]');
  assert.equal(await cleanUi.isChecked(), false);
  await cleanUi.check();
  await premium.waitFor({ state: "hidden" });
  assert.equal(originalTop - (await feed.boundingBox()).y, 180);
  await sitePage.getByRole("alert").getByText("Important notice").waitFor();
  await sitePage.locator("#other-promo").waitFor({ state: "visible" });
  await sitePage.evaluate(() => history.pushState({}, "", "/en/players/MyPlayer"));
  await premium.waitFor({ state: "visible" });
  await sitePage.evaluate(() => {
    history.pushState({}, "", "/pt-BR/home");
    const banner = document.querySelector("#home-premium");
    banner.replaceWith(banner.cloneNode(true));
  });
  await premium.waitFor({ state: "hidden" });
  await cleanUi.uncheck();
  await premium.waitFor({ state: "visible" });
  assert.equal((await feed.boundingBox()).y, originalTop);
  await cleanUi.check();
  await premium.waitFor({ state: "hidden" });
  console.log("PASS Clean UI removes the exact home banner and its 180px slot, restores it live and follows SPA routes");
  for (const path of ["/en/home", "/en/players/MyPlayer", "/en/players/MyPlayer/stats/cs2",
    "/en/players/MyPlayer/history", "/en/calendar", "/en/matchmaking"]) {
    await sitePage.evaluate(path => {
      history.pushState({}, "", path);
      document.querySelector("#deep-panel")?.parentElement.remove();
      document.querySelector("main").insertAdjacentHTML("beforeend", `<section><article><div><div id="deep-panel"
        style="width:350px;height:140px;background:#151515;color:#eee"><span id="panel-text">Stats</span>
        <div data-result="win" style="width:200px;height:50px;background:#173628;color:#89e0b8">Win</div></div></div></article></section>`);
    }, path);
    await sitePage.locator("#deep-panel[data-fa-surface='panel']").waitFor();
    assert.equal(await sitePage.locator("#panel-text").evaluate(el => getComputedStyle(el).opacity), "1");
    assert.equal(await sitePage.locator("[data-result=win]").evaluate(el => getComputedStyle(el).backgroundColor), "rgb(23, 54, 40)");
  }
  for (const [name, value] of [["transparency", 100], ["panelBlur", 20]]) {
    await settings.locator('input[name="' + name + '"]').evaluate((input, value) => {
      input.value = value;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, value);
  }
  await sitePage.waitForFunction(() => {
    const panel = getComputedStyle(document.querySelector("#deep-panel"));
    return panel.backgroundColor === "rgba(18, 18, 25, 0)" && panel.backdropFilter === "blur(20px)";
  });
  await settings.locator('input[name="glass"]').uncheck();
  await sitePage.waitForFunction(() => !document.documentElement.hasAttribute("data-fa-glass") &&
    !!document.querySelector(".fa-wallpaper canvas") &&
    getComputedStyle(document.querySelector("#deep-panel")).backgroundColor === "rgb(21, 21, 21)");
  await settings.locator('input[name="glass"]').check();
  console.log("PASS deep panels, semantic colors and live Glass UI controls across page routes");
  await sitePage.evaluate(() => {
    document.body.insertAdjacentHTML("beforeend", `<div data-base-ui-popper-positioner id="glass-portal">
      <div role="dialog" id="profile-popup" style="width:320px;background:#121212;color:#eee">
        <div id="profile-picture" data-testid="player-avatar" style="width:100px;height:70px;background:#1b1b1b">
          <img alt="Player avatar" width="50" height="50"></div>
        <div id="profile-elo" style="width:260px;height:34px;background:#151515">1000</div>
        <div id="profile-recent" style="width:260px;height:70px;background:linear-gradient(#171717,#1b1b1b)">
          <span id="popover-text">Profile statistics</span>
          <div id="profile-chart" data-chart style="width:150px;height:32px;background:#222"><canvas></canvas></div>
        </div>
        <button id="profile-action" style="background:#ff5500;color:#121212">Profile</button>
        <div id="latent-stats" style="display:none"><div id="profile-loaded" style="width:260px;height:50px;background:#202020">More</div></div>
      </div></div>
      <div role="alertdialog" id="glass-modal" style="width:240px;height:70px;background:#141414">
        <div style="width:190px;height:45px;background:#202020">Modal</div></div>`);
  });
  const portal = sitePage.locator("#glass-portal");
  const popup = portal.locator("#profile-popup");
  const panelColor = element => element.evaluate(node => getComputedStyle(node).backgroundColor);
  await popup.locator("[data-fa-surface='panel-gradient']").waitFor();
  assert.equal(await popup.getAttribute("data-fa-frost"), "");
  assert.equal(await portal.locator("#profile-elo").getAttribute("data-fa-frost"), null);
  assert.equal(await panelColor(portal.locator("#profile-elo")), "rgba(18, 18, 25, 0)");
  assert.equal(await panelColor(portal.locator("#profile-chart")), "rgb(34, 34, 34)");
  assert.equal(await panelColor(portal.locator("#profile-picture")), "rgb(27, 27, 27)");
  assert.equal(await portal.locator("#popover-text").evaluate(node => getComputedStyle(node).opacity), "1");
  assert.equal(await panelColor(portal.locator("#profile-action")), "rgb(233, 155, 184)");
  assert.equal(await sitePage.locator("#glass-modal").getAttribute("data-fa-frost"), "");
  await portal.locator("#latent-stats").evaluate(node => { node.style.display = "block"; });
  await popup.locator("#profile-loaded[data-fa-surface='panel']").waitFor();
  await sitePage.evaluate(() => {
    const stable = document.querySelector("#deep-panel");
    window.glassStableWrites = 0;
    const observer = new MutationObserver(records => { window.glassStableWrites += records.length; });
    observer.observe(stable, { attributes: true, attributeFilter: ["data-fa-surface", "data-fa-frost"] });
    document.querySelector("#glass-portal").style.transform = "translate(2px)";
    document.querySelector("#profile-loaded").append(document.createElement("p"));
  });
  await portal.locator("#profile-loaded").evaluate(node => { node.style.background = "#285537"; });
  await sitePage.waitForFunction(() => !document.querySelector("#profile-loaded").hasAttribute("data-fa-surface"));
  assert.equal(await sitePage.evaluate(() => window.glassStableWrites), 0);
  await settings.locator('input[name="glass"]').uncheck();
  await sitePage.waitForFunction(() => !document.querySelector("[data-fa-surface],[data-fa-frost],[data-fa-native-accent]"));
  assert.equal(await panelColor(popup), "rgb(18, 18, 18)");
  assert.equal(await panelColor(portal.locator("#profile-action")), "rgb(255, 85, 0)");
  assert.equal(await popup.evaluate(node => getComputedStyle(node).backdropFilter), "none");
  assert.match(await portal.locator("#profile-recent").evaluate(node => getComputedStyle(node).backgroundImage), /linear-gradient/);
  await settings.locator('input[name="glass"]').check();
  await popup.waitFor();
  await sitePage.locator("#profile-popup[data-fa-surface='panel']").waitFor();
  await sitePage.evaluate(() => { document.querySelector("#glass-portal").remove(); document.querySelector("#glass-modal").remove(); });
  console.log("PASS dynamic profile portal, nested panels, modal, media protection, local updates and full Glass UI restoration");
  for (let transition = 0; transition < 30; transition += 1) {
    const language = transition % 2 ? "en" : "ru";
    const paths = ["/home", "/matchmaking", "/cs2/room/" + roomId, "/cs2/room/" + roomId + "/scoreboard"];
    await sitePage.evaluate(({ language, transition, path }) => {
      const sidebar = document.querySelector("aside nav");
      const replacement = sidebar.cloneNode(true);
      replacement.append(replacement.querySelector(".fa-nav").cloneNode(true));
      sidebar.replaceWith(replacement);
      history.pushState({}, "", "/" + language + path + "?transition=" + transition);
      document.querySelector("#spa-glass-panel")?.remove();
      document.querySelector("main").insertAdjacentHTML("beforeend", `<div id="spa-glass-panel" style="width:240px;height:70px;background:#151515">${transition}</div>`);
    }, { language, transition, path: paths[transition % paths.length] });
    await sitePage.getByRole("button", { name: language === "ru" ? "Рекорды" : "Records", exact: true }).waitFor();
    await waitCount(sitePage, ".fa-nav", 1);
    assert.equal(await sitePage.locator("#fa-sidebar-records").count(), 1);
    assert.equal(await sitePage.locator("#fa-sidebar-forecast").count(), 1);
    await sitePage.locator("#spa-glass-panel[data-fa-surface='panel']").waitFor();
    await waitCount(sitePage, ".fa-wallpaper", 1);
  }
  console.log("PASS 30 SPA transitions with replaced sidebars and injected duplicates");

  await settings.locator('input[type=file][accept*="image/gif"]').setInputFiles({
    name: "wallpaper.gif", mimeType: "image/gif", buffer: animatedImage
  });
  await sitePage.bringToFront();
  await sitePage.waitForFunction(() => {
    const canvas = document.querySelector(".fa-wallpaper canvas");
    return canvas?.width === 1 && canvas.getContext("2d").getImageData(0, 0, 1, 1).data[2] > 200;
  });
  await settings.locator('input[type=file][accept*="image/png"]').setInputFiles({
    name: "wallpaper.png", mimeType: "image/png", buffer: sampleImage
  });
  await settings.getByRole("status").getByText("Saved").waitFor();
  await sitePage.waitForFunction(() => {
    const canvas = document.querySelector(".fa-wallpaper canvas");
    return canvas?.width === 1 && canvas.getContext("2d").getImageData(0, 0, 1, 1).data[0] === 255;
  });
  assert.equal(await sitePage.locator(".fa-wallpaper canvas").evaluate(canvas =>
    canvas.getContext("2d").getImageData(0, 0, 1, 1).data[0]), 255);
  assert.equal(await sitePage.locator("main").evaluate(el => getComputedStyle(el).opacity), "1");
  await settings.locator('input[name="blur"]').evaluate(input => {
    input.value = 17;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await sitePage.waitForFunction(() => document.documentElement.style.getPropertyValue("--fa-blur") === "17px");
  const downloadReady = settings.waitForEvent("download");
  await settings.getByRole("button", { name: "Export", exact: true }).click();
  const theme = JSON.parse(await readFile(await (await downloadReady).path(), "utf8"));
  assert.equal(theme.appearance.blur, 17);
  assert.equal(theme.wallpaper, "data:image/png;base64," + sampleImage.toString("base64"));
  assert.deepEqual(Object.keys(theme).sort(), ["appearance", "builtinWallpaper", "format", "wallpaper"]);
  await settings.getByRole("button", { name: "Restore site appearance", exact: true }).click();
  await waitCount(sitePage, ".fa-wallpaper", 0);
  assert.equal(await sitePage.locator("html").getAttribute("data-fa-theme"), null);
  await waitCount(sitePage, ".fa-compact-sidebar", 0);
  assert.notEqual(await sitePage.locator(".workspace-shell").evaluate(node => getComputedStyle(node).backgroundImage), "none");
  await settings.getByRole("button", { name: "Reset theme", exact: true }).click();
  await sitePage.waitForFunction(() => document.querySelector(".fa-wallpaper canvas")?.width >= 1600);
  assert.equal(await settings.locator('input[name="blur"]').inputValue(), "2");
  await settings.locator('input[type=file][accept*="application/json"]').setInputFiles({
    name: "theme.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(theme))
  });
  await sitePage.locator("html[data-fa-wallpaper]").waitFor();
  await settings.getByRole("combobox", { name: "Language" }).selectOption("ru");
  await settings.getByRole("tab", { name: "Статистика" }).waitFor();
  await sitePage.evaluate(() => history.pushState({}, "", "/ru/cs2"));
  const ruForecast = sitePage.getByRole("button", { name: "Прогноз ELO", exact: true });
  await ruForecast.waitFor();
  assert.equal(await ruForecast.evaluate(button => button.scrollWidth <= button.clientWidth + 1), true);
  console.log("PASS built-in theme at startup, restrictive CSP, unblocked wrappers, wallpaper upload, settings and sidebar");
  await worker.evaluate(() => chrome.storage.local.set({ credentials: { key: "fixture-migration-only" } }));
  await context.close();
  await start();
  settings = await openSettings();
  assert.equal(await worker.evaluate(async () => Object.hasOwn(await chrome.storage.local.get("credentials"), "credentials")), false);
  await settings.getByRole("tab", { name: "Оформление" }).waitFor();
  assert.equal(await settings.locator('input[name="blur"]').inputValue(), "17");
  assert.equal(await settings.locator('input[name="transparency"]').inputValue(), "100");
  assert.equal(await settings.locator('input[name="panelBlur"]').inputValue(), "20");
  assert.equal(await settings.locator('input[name="cleanUi"]').isChecked(), true);
  sitePage = await context.newPage();
  await sitePage.goto(site + matchPath(roomId));
  await sitePage.locator("html[data-fa-wallpaper]").waitFor();
  assert.equal(await sitePage.locator(".fa-wallpaper canvas").evaluate(canvas => canvas.width), 1);
  console.log("PASS theme image, preferences and language persist across browser restart");
  await settings.getByRole("combobox", { name: "Язык" }).selectOption("en");
  await settings.getByRole("tab", { name: "Statistics" }).click();
  await settings.locator('.api-status[data-state="online"]').waitFor({ timeout: 8000 });
  assert.equal(await settings.locator('[name="apiKey"]').count(), 0);
  await sitePage.bringToFront();
  await waitCount(sitePage, ".fa-player-stats", 10);
  await waitCount(sitePage, ".fa-native-player-extras", 10);
  assert.equal(await sitePage.locator(".styles__MainHolder-sc-5d25c638-fixture").evaluate(node =>
    getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
  assert.equal(await sitePage.locator(".styles__MainHolder-sc-5d25c638-fixture").evaluate(node =>
    getComputedStyle(node).borderTopColor), "rgba(0, 0, 0, 0)");
  assert.match(await sitePage.locator(".ListContentPlayer__Background-fixture").first().evaluate(node =>
    getComputedStyle(node).backdropFilter), /blur\(20px\)/);
  assert.equal(await sitePage.locator(".Button__StyledBase-fixture").evaluate(node =>
    getComputedStyle(node).backgroundColor), "rgb(233, 155, 184)");
  assert.ok(await worker.evaluate(() => globalThis.browserTest.requests.every(item => item.authorization === undefined)));
  const firstCard = sitePage.locator('[data-fixture-id="' + playerId() + '"]');
  const stats = firstCard.locator(":scope > .fa-player-stats");
  assert.equal(await stats.locator(".fa-card-rolling").getAttribute("data-period"), "last-30");
  assert.equal(await stats.locator(".fa-card-period").textContent(), "Last 30");
  assert.equal(await sitePage.locator('[data-fixture-id="' + playerId(1) + '"] .fa-card-period').textContent(), "Last 30 · 22/30");
  assert.equal(await stats.locator("[data-metric]").count(), 8);
  assert.equal(await stats.locator('[data-metric="showElo"] .fa-inline-value').textContent(), "2300");
  assert.equal(await firstCard.locator(".native-elo").isVisible(), false);
  assert.equal(await firstCard.locator('[alt="Skill level 10"]').getAttribute("data-fa-hide-native-elo"), null);
  assert.equal(await stats.locator(".fa-card-aura").getAttribute("data-aura-period"), "last-20");
  assert.equal(await stats.locator(".fa-card-aura .fa-score").evaluate(node => getComputedStyle(node).fontSize), "18px");
  const avatarRight = await firstCard.locator(".Avatar__Image-fixture").evaluate(node => node.getBoundingClientRect().right);
  const rollingRight = await stats.locator(".fa-card-rolling").evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return { left: bounds.left, bottom: bounds.bottom, right: bounds.right };
  });
  const corner = await stats.locator(".fa-card-aura").evaluate(node => {
    const bounds = node.getBoundingClientRect();
    return { left: bounds.left, bottom: bounds.bottom };
  });
  assert.ok(rollingRight.left >= avatarRight && corner.left >= rollingRight.right);
  assert.ok(Math.abs(rollingRight.bottom - corner.bottom) <= 1);
  await sitePage.evaluate(() => {
    document.querySelector("main").insertAdjacentHTML("beforebegin", '<main id="old-page" inert><p>Previous page text</p></main>');
  });
  await sitePage.waitForFunction(() => getComputedStyle(document.querySelector("#old-page")).contentVisibility === "hidden");
  assert.equal(await firstCard.isVisible(), true);
  await sitePage.locator("#old-page").evaluate(node => node.remove());
  await sitePage.setViewportSize({ width: 840, height: 900 });
  await sitePage.evaluate(path => history.replaceState({}, "", path), "/ru/cs2/room/" + roomId);
  await sitePage.getByRole("button", { name: "Прогноз ELO", exact: true }).waitFor();
  assert.ok(await stats.locator(".fa-inline-value").evaluateAll(nodes =>
    nodes.every(node => node.scrollWidth <= node.clientWidth + 1)));
  assert.ok(await stats.locator(".fa-inline-label").evaluateAll(nodes =>
    nodes.every(node => node.scrollWidth <= node.clientWidth + 1)));
  await sitePage.setViewportSize({ width: 1200, height: 900 });
  await sitePage.evaluate(path => history.replaceState({}, "", path), matchPath(roomId));
  await sitePage.getByRole("button", { name: "ELO Forecast", exact: true }).waitFor();
  await settings.locator('input[name="showAdr"]').uncheck();
  await waitCount(sitePage, '.fa-player-stats [data-metric="showAdr"]', 0);
  assert.equal(await stats.locator("[data-metric]").count(), 7);
  await settings.locator('input[name="showAdr"]').check();
  await waitCount(sitePage, '.fa-player-stats [data-metric="showAdr"]', 10);
  await settings.locator('input[name="showElo"]').uncheck();
  await waitCount(sitePage, '.fa-player-stats [data-metric="showElo"]', 0);
  await firstCard.locator('.native-elo img[alt="Elo"]').waitFor({ state: "visible" });
  await settings.locator('input[name="showElo"]').check();
  await waitCount(sitePage, '.fa-player-stats [data-metric="showElo"]', 10);
  const details = sitePage.locator(".fa-player-detail").first();
  await details.click();
  await sitePage.getByRole("dialog").getByText("Aura Form", { exact: true }).waitFor();
  await sitePage.keyboard.press("Escape");
  await sitePage.locator(".native").first().evaluate(button => button.addEventListener("click", () =>
    button.setAttribute("data-clicked", "true")));
  await sitePage.locator(".native").first().click();
  assert.equal(await sitePage.locator(".native").first().getAttribute("data-clicked"), "true");
  const predictionNode = sitePage.locator("#fa-aura-predict");
  await waitCount(sitePage, "[data-native-center] > #fa-aura-predict .fa-predict-result", 2);
  assert.equal(await predictionNode.getByText("Team Cedar", { exact: true }).count(), 1);
  assert.equal(await predictionNode.getByText("Team Stone", { exact: true }).count(), 1);
  await predictionNode.getByText("How the forecast works", { exact: true }).click();
  assert.equal(await predictionNode.locator("details[open]").count(), 1);
  await sitePage.locator("#native-ready").evaluate(button => button.onclick = () => button.dataset.clicked = "yes");
  await sitePage.locator("#native-ready").click();
  assert.equal(await sitePage.locator("#native-ready").getAttribute("data-clicked"), "yes");
  const countPlayerRequests = () => worker.evaluate(() => globalThis.browserTest.requests.filter(item =>
    /\/players\/.+\/(games\/cs2\/stats|history)$/.test(item.path)).length);
  const playerRequests = await countPlayerRequests();
  const before = await sitePage.locator(".fa-predict-result").first().textContent();
  await sitePage.locator('[data-testid="selected-map"]').evaluate(node => {
    node.setAttribute("data-map-name", "Inferno");
  });
  await sitePage.waitForFunction(previous => document.querySelector(".fa-predict-result").textContent !== previous, before);
  assert.equal(await countPlayerRequests(), playerRequests);
  assert.equal(await predictionNode.locator("details[open]").count(), 1);
  await settings.getByRole("tab", { name: "Prediction" }).click();
  const predictToggle = settings.locator('input[name="predict"]');
  await predictToggle.uncheck();
  await waitCount(sitePage, "#fa-aura-predict", 0);
  await predictToggle.check();
  await sitePage.bringToFront();
  await waitCount(sitePage, "#fa-aura-predict .fa-predict-result", 2);
  const beforeSwap = await sitePage.locator(".fa-predict-result").first().textContent();
  await worker.evaluate(id => {
    const { faction1, faction2 } = globalThis.browserTest.fixtures["/matches/" + id].teams;
    [faction1.roster[4], faction2.roster[4]] = [faction2.roster[4], faction1.roster[4]];
  }, roomId);
  await sitePage.evaluate(({ left, right }) => {
    const leftCard = document.querySelector(`[data-fixture-id="${left}"]`).parentElement;
    const rightCard = document.querySelector(`[data-fixture-id="${right}"]`).parentElement;
    const place = document.createComment("swapping roster players");
    leftCard.replaceWith(place);
    rightCard.replaceWith(leftCard);
    place.replaceWith(rightCard);
  }, { left: playerId(4), right: playerId(9) });
  await sitePage.waitForFunction(previous => {
    const chance = document.querySelector(".fa-predict-result")?.textContent;
    return chance && chance !== previous;
  }, beforeSwap);
  assert.equal(await countPlayerRequests(), playerRequests);
  await sitePage.locator(".fa-borealis-layer > .fa-borealis:not([hidden])").first().waitFor();
  assert.equal(await firstCard.locator(".fa-borealis").count(), 0);
  const exterior = await firstCard.evaluate(card => {
    card.style.overflow = "hidden";
    const layer = document.querySelector(".fa-borealis-layer");
    return { parent: layer.parentElement.tagName, clip: getComputedStyle(layer).clipPath,
      background: getComputedStyle(card.querySelector(".fa-player-stats")).backgroundColor };
  });
  assert.equal(exterior.parent, "HTML");
  assert.match(exterior.clip, /path\(evenodd/);
  assert.equal(exterior.background, "rgba(0, 0, 0, 0)");
  await sitePage.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await sitePage.locator(".fa-borealis").first().evaluate(node =>
    getComputedStyle(node, "::after").animationName), "none");
  await settings.getByRole("tab", { name: "Rating" }).click();
  const intensity = settings.locator('input[name="intensity"]');
  for (const amount of [0, 65]) {
    await intensity.evaluate((slider, value) => {
      slider.value = String(value);
      slider.dispatchEvent(new Event("change", { bubbles: true }));
    }, amount);
    if (amount === 0) await waitCount(sitePage, ".fa-borealis-layer", 0);
    else await waitCount(sitePage, ".fa-borealis-layer", 1);
  }
  await sitePage.bringToFront();
  await sitePage.locator(".fa-rival").first().click();
  await sitePage.getByRole("dialog").getByRole("term").filter({ hasText: "Matches as teammates" }).waitFor();
  await sitePage.getByRole("dialog").getByText("Shared match history", { exact: true }).waitFor();
  assert.ok(await sitePage.getByRole("dialog").locator(".fa-encounters .fa-record-link").count());
  await sitePage.keyboard.press("Escape");
  await sitePage.getByRole("button", { name: "Records", exact: true }).click();
  const recordsPage = sitePage.locator("#fa-records-page");
  await recordsPage.getByText("Aura MVP awards", { exact: true }).waitFor();
  assert.ok(await recordsPage.locator(".fa-record-link").count());
  assert.equal(await recordsPage.locator(".fa-record-card").count(), 9);
  await recordsPage.getByRole("button", { name: "Last 100 matches", exact: true }).click();
  assert.equal(await recordsPage.getByRole("button", { name: "Last 100 matches" }).getAttribute("aria-pressed"), "true");
  await recordsPage.getByRole("button", { name: "All available history", exact: true }).click();
  await recordsPage.getByRole("button", { name: "Cancel loading" }).click();
  await recordsPage.getByText("Loading cancelled.", { exact: false }).waitFor();
  await sitePage.keyboard.press("Escape");
  await recordsPage.waitFor({ state: "detached" });
  await sitePage.getByRole("button", { name: "ELO Forecast", exact: true }).click();
  const eloPage = sitePage.locator("#fa-elo-page");
  await eloPage.getByText("Chance of gaining ELO", { exact: true }).waitFor();
  await eloPage.getByRole("button", { name: "20 matches", exact: true }).click();
  assert.equal(await eloPage.getByRole("button", { name: "20 matches", exact: true }).getAttribute("aria-pressed"), "true");
  await eloPage.getByRole("spinbutton", { name: "Target ELO" }).fill("100000");
  await eloPage.locator(".fa-elo-target output").getByText("0%", { exact: true }).waitFor();
  await eloPage.getByRole("slider", { name: "Match on the chart" }).press("Home");
  await eloPage.getByText(/Match on the chart 0 · 2300/).waitFor();
  await sitePage.keyboard.press("Escape");
  await eloPage.waitFor({ state: "detached" });
  await waitCount(sitePage, "#fa-aura-predict .fa-predict-result", 2);
  console.log("PASS API connection, 10 original cards, form, prediction, Rival, Records and ELO Forecast");

  const preMatch = await sitePage.locator(".fa-predict-result").allTextContents();
  assert.equal(preMatch.reduce((sum, chance) => sum + Math.round(parseFloat(chance) * 10), 0), 1000);
  await worker.evaluate(async id => {
    const testState = globalThis.browserTest;
    testState.offset += 16_000;
    const match = testState.fixtures["/matches/" + id];
    match.status = "ONGOING";
    match.started_at = Math.floor(Date.now() / 1000);
    match.voting = { map: { pick: ["de_mirage"] } };
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("faceitaura");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise((resolve, reject) => {
      const transaction = db.transaction("api", "readwrite");
      transaction.objectStore("api").delete("default:https://stats.example.test/faceit:/matches/" + id);
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, roomId);
  await sitePage.reload();
  await sitePage.bringToFront();
  await predictionNode.getByText("Saved pre-match forecast", { exact: true }).waitFor();
  assert.deepEqual(await sitePage.locator(".fa-predict-result").allTextContents(), preMatch);
  await sitePage.evaluate(path => history.pushState({}, "", path), "/ru/cs2/room/" + roomId);
  await sitePage.evaluate(() => document.querySelector(".rosters").replaceWith(document.querySelector(".rosters").cloneNode(true)));
  await waitCount(sitePage, "#fa-aura-predict", 1);
  await predictionNode.getByText("Сохранённый предматчевый прогноз", { exact: true }).waitFor();
  console.log("PASS center placement, map and roster changes, toggle, cached history, frozen forecast, SPA and Russian localization");

  const historyRequestsBeforeResults = await countPlayerRequests();
  await sitePage.evaluate(path => history.pushState({}, "", path), matchPath(finishedId));
  await sitePage.locator(".fa-crown[title='Match MVP']").waitFor();
  await predictionNode.getByText("No saved pre-match forecast", { exact: true }).waitFor();
  assert.equal(await sitePage.locator(".fa-predict-result").count(), 0);
  const completedCard = firstCard.locator(".fa-player-stats:has([data-aura-period='match'])");
  await completedCard.waitFor();
  assert.equal(await completedCard.locator(".fa-card-period").textContent(), "Last 30");
  assert.equal(await completedCard.locator('[data-metric="showKills"] .fa-inline-value').textContent(), "25.3");
  assert.equal(await completedCard.locator('[data-metric="showAdr"] .fa-inline-value').textContent(), "96.2");
  assert.equal(await completedCard.locator('[data-metric="showElo"] .fa-inline-value').textContent(), "2300");
  assert.equal(await firstCard.locator(".native-elo").isVisible(), false);
  assert.equal(await countPlayerRequests(), historyRequestsBeforeResults);
  assert.equal(await sitePage.locator(".fa-crown").count(), 1);
  assert.equal(await sitePage.locator('[data-fixture-id="' + playerId() + '"] .fa-crown').count(), 1);
  await waitCount(sitePage, ".fa-player-stats", 10);
  await sitePage.evaluate(() => {
    const roster = document.querySelector(".rosters");
    const copy = roster.cloneNode(true);
    for (const stats of copy.querySelectorAll(".fa-player-stats")) stats.dataset.testCloned = "";
    roster.replaceWith(copy);
  });
  await waitCount(sitePage, "[data-test-cloned]", 0);
  await sitePage.locator(".fa-player-detail").first().click();
  await sitePage.getByRole("dialog").getByText("Aura Form", { exact: true }).waitFor();
  await sitePage.keyboard.press("Escape");
  await waitCount(sitePage, ".fa-crown", 1);
  await waitCount(sitePage, ".fa-player-stats", 10);
  assert.equal(await sitePage.locator(".fa-nav").count(), 1);
  await sitePage.evaluate(() => history.pushState({}, "", "/en/cs2"));
  await waitCount(sitePage, ".fa-player-stats", 0);
  await waitCount(sitePage, ".fa-crown", 0);
  await waitCount(sitePage, ".fa-borealis", 0);
  console.log("PASS History API navigation, DOM replacement, one match MVP, and room cleanup");

  await worker.evaluate(() => {
    globalThis.browserTest.offset = 0;
    globalThis.browserTest.failure = 503;
  });
  await sitePage.evaluate(path => history.pushState({}, "", path), matchPath(recoveryId));
  await sitePage.getByText("FACEIT data could not be loaded.", { exact: false }).waitFor();
  await worker.evaluate(() => { globalThis.browserTest.failure = 0; });
  await waitCount(sitePage, ".fa-player-stats", 10);
  await worker.evaluate(() => { globalThis.browserTest.failure = 429; });
  await sitePage.evaluate(path => history.pushState({}, "", path), matchPath(rateId));
  await sitePage.getByText("FACEIT request limit reached.", { exact: false }).waitFor();
  await sitePage.evaluate(({ path, results }) => {
    history.pushState({}, "", path);
    document.querySelector(".rosters").insertAdjacentHTML("afterend",
      '<div class="Scoreboard__Main-fixture"><div class="styles__Section-sc-d46db5ac-fixture">' +
      results.replace('data-column="adr">130', 'data-column="adr">–') + '</div></div>');
  }, { path: "/ru/cs2/room/" + rateId + "/scoreboard", results: finalResults });
  await sitePage.getByText("Достигнут лимит запросов FACEIT.", { exact: false }).waitFor();
  assert.equal(await sitePage.locator(".fa-crown").count(), 0);
  await sitePage.locator('td[data-column="adr"]').first().evaluate(cell => { cell.textContent = "130"; });
  await waitCount(sitePage, "td[data-fa-aura-column]", 10);
  await sitePage.locator(".fa-crown[title='Лучший игрок матча']").waitFor();
  assert.equal(await sitePage.locator("td[data-fa-glow]").count(), 1);
  await waitCount(sitePage, ".fa-borealis-layer > .fa-borealis", 1);
  await sitePage.evaluate(path => history.pushState({}, "", path), "/ru/cs2/room/" + rateId);
  await waitCount(sitePage, '.ListContentPlayer__Background-fixture > .fa-player-stats [data-metric="showAura"]', 10);
  console.log("PASS final rating, Borealis and MVP from native results with the proxy unavailable");
  await settings.locator('input[name="enabled"]').uncheck();
  await waitCount(sitePage, "[data-fa-owned]", 0);
  await settings.getByRole("tab", { name: "Performance" }).click();
  await settings.getByRole("button", { name: "Reset settings" }).click();
  await settings.locator('input[name="enabled"]:checked').waitFor();
  await sitePage.waitForFunction(() => document.querySelector(".fa-wallpaper canvas")?.width >= 1600);
  await worker.evaluate(() => {
    globalThis.browserTest.failure = 403;
    globalThis.browserTest.offset = 62_000;
  });
  await sitePage.bringToFront();
  await sitePage.evaluate(path => history.pushState({}, "", path), matchPath(deniedId));
  const settingsPage = context.waitForEvent("page");
  await predictionNode.getByRole("button", { name: "Settings" }).click();
  const deepLink = await settingsPage;
  await deepLink.getByRole("tab", { name: "Statistics", selected: true }).waitFor();
  assert.equal(new URL(deepLink.url()).hash, "#statistics");
  await deepLink.close();
  assert.deepEqual(errors, []);
  if (process.env.FACEITAURA_TEST_SCREENSHOT) {
    const folder = process.env.FACEITAURA_TEST_SCREENSHOT;
    await mkdir(folder, { recursive: true });
    await settings.getByRole("tab", { name: "Appearance" }).click();
    await settings.setViewportSize({ width: 430, height: 665 });
    await settings.screenshot({ path: join(folder, "settings.png"), fullPage: true });
  }
  console.log("PASS automatic API recovery, rate limit feedback, global disable and preset reset");
} catch (error) {
  if (sitePage && !sitePage.isClosed()) {
    const state = await sitePage.evaluate(() => ({
      url: location.pathname, hidden: document.hidden, cards: document.querySelectorAll(".fa-player-stats").length,
      owned: [...document.querySelectorAll("[data-fa-owned]")].map(node => String(node.className)),
      notes: [...document.querySelectorAll(".fa-strip")].map(node => node.textContent)
    }));
    console.error("Fixture state:", state, "page errors:", errors);
  }
  if (worker) {
    console.error("Fixture request paths:", await worker.evaluate(() =>
      globalThis.browserTest?.requests.map(item => item.path)).catch(() => []));
  }
  throw error;
} finally {
  await context?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
