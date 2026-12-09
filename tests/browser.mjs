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
const matchingAvatar = '<img class="Avatar__Image-fixture" src="https://distribution.faceit-cdn.net/images/' +
  playerId(0) + '.jpg" alt="">';
const body = '<div id="root"><div class="workspace-shell"><header><a data-testid="my-profile-link" href="/en/players/MyPlayer">MyPlayer</a></header>' +
  '<aside><nav data-testid="sidebar-navigation"><a href="/en/cs2">CS2</a><a href="/en/cs2">Leagues</a></nav></aside>' +
  '<main id="main-content"><h1>Matchroom</h1><section data-testid="matchroom-summary">' +
  '<span data-testid="selected-map" data-map-name="Mirage">Mirage</span></section><div id="canvas-body"><div class="styles__MainHolder-sc-5d25c638-fixture">' +
  '<a href="/en/matchmaking" style="display: contents"><span class="Button__StyledBase-fixture">Matchmaking</span></a><div class="rosters">' +
  [players.slice(0, 5), players.slice(5)].map(team => '<div class="Roster__Wrapper-fixture">' + team.map(player =>
    '<div data-base-ui-click-trigger aria-haspopup="dialog"><div class="ListContentPlayer__Background-fixture" data-fixture-id="' + player.player_id + '">' +
    (player.player_id === playerId(0) ? matchingAvatar : "") + '<span class="Nickname__Name-fixture">' + player.nickname + '</span>' +
    '<button class="native">Native action</button></div></div>').join("") + '</div>').join("") +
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
  '[class*="Button__StyledBase-"]{background:rgb(255,75,0);color:white;display:inline-block;padding:5px} ' +
  'td[data-column=player]{position:sticky;left:0;width:165px} td{padding:5px;} ' +
  '.fa-player-stats{grid-column:1/-1}.rosters{display:flex;gap:13px} </style><body>' + body + '</body></html>';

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
    for (const suffix of ["/games/cs2/stats", "/stats/cs2", "/history"]) {
      paths.push("/players/" + player.player_id + suffix);
    }
  }
  const responses = Object.fromEntries(paths.map(path => [path, routeData(new URL(site + path))]));
  for (const id of [recoveryId, rateId]) responses["/matches/" + id] = { ...responses["/matches/" + roomId], match_id: id };
  await worker.evaluate(fixtures => {
    globalThis.browserTest = { requests: [], failure: 0 };
    globalThis.fetch = async (input, options) => {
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
  assert.equal(await sitePage.locator(".workspace-shell").evaluate(node => getComputedStyle(node).backgroundImage), "none");
  assert.equal(await sitePage.locator("main").evaluate(node => getComputedStyle(node).backgroundColor), "rgba(0, 0, 0, 0)");
  await waitCount(sitePage, ".fa-nav-button svg", 2);
  if (process.env.FACEITAURA_TEST_SCREENSHOT) {
    const folder = process.env.FACEITAURA_TEST_SCREENSHOT;
    await mkdir(folder, { recursive: true });
    await sitePage.screenshot({ path: join(folder, "fixture.png") });
  }
  assert.equal(await worker.evaluate(() => globalThis.browserTest.requests.length), 0);
  for (let transition = 0; transition < 30; transition += 1) {
    const language = transition % 2 ? "en" : "ru";
    const paths = ["/home", "/matchmaking", "/cs2/room/" + roomId, "/cs2/room/" + roomId + "/scoreboard"];
    await sitePage.evaluate(({ language, transition, path }) => {
      const sidebar = document.querySelector("aside nav");
      const replacement = sidebar.cloneNode(true);
      replacement.append(replacement.querySelector(".fa-nav").cloneNode(true));
      sidebar.replaceWith(replacement);
      history.pushState({}, "", "/" + language + path + "?transition=" + transition);
    }, { language, transition, path: paths[transition % paths.length] });
    await sitePage.getByRole("button", { name: language === "ru" ? "Рекорды" : "Records", exact: true }).waitFor();
    await waitCount(sitePage, ".fa-nav", 1);
    assert.equal(await sitePage.locator("#fa-sidebar-records").count(), 1);
    assert.equal(await sitePage.locator("#fa-sidebar-forecast").count(), 1);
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
    getComputedStyle(node).backdropFilter), /blur\(5px\)/);
  assert.equal(await sitePage.locator(".Button__StyledBase-fixture").evaluate(node =>
    getComputedStyle(node).backgroundColor), "rgb(233, 155, 184)");
  assert.ok(await worker.evaluate(() => globalThis.browserTest.requests.every(item => item.authorization === undefined)));
  const stats = sitePage.locator(".fa-player-stats").first();
  await stats.click();
  await sitePage.getByRole("dialog").getByText("Aura Form", { exact: true }).waitFor();
  await sitePage.keyboard.press("Escape");
  await sitePage.locator(".native").first().evaluate(button => button.addEventListener("click", () =>
    button.setAttribute("data-clicked", "true")));
  await sitePage.locator(".native").first().click();
  assert.equal(await sitePage.locator(".native").first().getAttribute("data-clicked"), "true");
  const before = await sitePage.locator(".fa-predict-result").textContent();
  await sitePage.locator('[data-testid="selected-map"]').evaluate(node => {
    node.setAttribute("data-map-name", "Inferno");
  });
  await sitePage.waitForFunction(previous => document.querySelector(".fa-predict-result").textContent !== previous, before);
  await sitePage.locator('[data-fixture-id="' + playerId() + '"] .fa-borealis').waitFor();
  await sitePage.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await sitePage.locator(".fa-borealis").first().evaluate(node =>
    getComputedStyle(node, "::after").animationName), "none");
  await sitePage.locator(".fa-rival").first().click();
  await sitePage.getByRole("dialog").getByText("Matches as teammates", { exact: true }).waitFor();
  await sitePage.keyboard.press("Escape");
  await sitePage.getByRole("button", { name: "Records", exact: true }).click();
  await sitePage.getByRole("dialog").getByText("Match MVPs", { exact: true }).waitFor();
  assert.ok(await sitePage.locator(".fa-record-link").count());
  await sitePage.keyboard.press("Escape");
  await sitePage.getByRole("button", { name: "ELO Forecast", exact: true }).click();
  await sitePage.getByRole("dialog").getByText("Chance of gaining ELO", { exact: true }).waitFor();
  await sitePage.getByRole("button", { name: "20 matches", exact: true }).click();
  assert.equal(await sitePage.getByRole("button", { name: "20 matches", exact: true }).getAttribute("aria-pressed"), "true");
  await sitePage.keyboard.press("Escape");
  console.log("PASS API connection, 10 original cards, form, prediction, Rival, Records and ELO Forecast");

  await sitePage.evaluate(path => history.pushState({}, "", path), matchPath(finishedId));
  await sitePage.locator(".fa-crown[title='Match MVP']").waitFor();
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
  await sitePage.locator(".fa-player-stats").first().click();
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

  await worker.evaluate(() => { globalThis.browserTest.failure = 503; });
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
  assert.equal(await sitePage.locator("td[data-fa-glow] .fa-borealis").count(), 1);
  await sitePage.evaluate(path => history.pushState({}, "", path), "/ru/cs2/room/" + rateId);
  await waitCount(sitePage, ".ListContentPlayer__Background-fixture > .fa-scoreboard-rating", 10);
  console.log("PASS final rating, Borealis and MVP from native results with the proxy unavailable");
  await settings.locator('input[name="enabled"]').uncheck();
  await waitCount(sitePage, "[data-fa-owned]", 0);
  await settings.getByRole("tab", { name: "Performance" }).click();
  await settings.getByRole("button", { name: "Reset settings" }).click();
  await settings.locator('input[name="enabled"]:checked').waitFor();
  await sitePage.waitForFunction(() => document.querySelector(".fa-wallpaper canvas")?.width >= 1600);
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
