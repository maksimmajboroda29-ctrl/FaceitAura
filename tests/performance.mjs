import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { promisify } from "node:util";
import { chromium } from "playwright-core";
import { players, roomId, routeData } from "./fixtures.mjs";

const extension = resolve(process.argv[2] ?? "dist/faceitaura");
const idleSeconds = Number(process.argv[3] ?? 45);
const cpuRate = Number(process.argv[4] ?? 1);
const temp = await mkdtemp(join(tmpdir(), "faceitaura-bench-"));
const root = "https://www.faceit.com";
const roster = team => '<div class="Roster__Wrapper-bench">' + team.map(player =>
  '<div data-base-ui-click-trigger><div class="ListContentPlayer__Background-bench"><span class="Nickname__Name-bench">' +
  player.nickname + '</span><button>Invite</button></div></div>').join("") + '</div>';
const fixture = `<!doctype html><html lang="en"><meta charset="utf-8"><style>
  body{margin:0;background:#15151b;color:#eee;font:14px system-ui} aside{float:left;width:160px} nav{display:block;min-height:300px}
  nav a{display:block} main{margin-left:175px;background:#15151b}.roster{display:grid;grid-template-columns:1fr 1fr 1fr}
  .ListContentPlayer__Background-bench{min-height:48px;background:#181820}.sample{display:grid;grid-template-columns:repeat(5,1fr);gap:4px}
  .sample article{height:38px;background:#222226}.noise{font-variant-numeric:tabular-nums}
  </style><body><div id="root"><header><a data-testid="my-profile-link" href="/en/players/MyPlayer">MyPlayer</a></header>
  <aside><nav data-testid="sidebar-navigation"><a href="/en/cs2">CS2</a><a href="/en/players/MyPlayer">Player</a></nav></aside>
  <main><section data-testid="matchroom-summary"><span data-testid="selected-map" data-map-name="Mirage">Mirage</span></section>
  <div class="roster">${roster(players.slice(0, 5))}<div><button>Ready</button></div>${roster(players.slice(5))}</div>
  <section class="sample">${Array.from({ length: 400 }, (_, i) => `<article><span class="noise">${i}</span></article>`).join("")}</section></main></div></body>`;

async function workingSet() {
  if (process.platform !== "win32") return null;
  const command = `
    $items = Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'chrome-headless-shell.exe'"
    $anchor = $items | Where-Object { $_.CommandLine -like '*${temp.split(/[\\/]/).at(-1)}*' -and $_.CommandLine -notlike '*--type=*' } | Select-Object -First 1
    if (!$anchor) { exit }
    $ids = [System.Collections.Generic.HashSet[int]]::new()
    [void]$ids.Add($anchor.ProcessId)
    do { $previous = $ids.Count; foreach ($item in $items) { if ($ids.Contains($item.ParentProcessId)) { [void]$ids.Add($item.ProcessId) } } } while ($ids.Count -ne $previous)
    (Get-Process -Id ([int[]]$ids) -ErrorAction SilentlyContinue | Measure-Object WorkingSet64 -Sum).Sum`;
  try {
    const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], { windowsHide: true });
    const bytes = Number(stdout.trim());
    return bytes > 0 ? Math.round(bytes / 104857.6) / 10 : null;
  } catch { return null; }
}

let context;
try {
  context = await chromium.launchPersistentContext(temp, {
    channel: "chromium", headless: true, viewport: { width: 1200, height: 900 },
    args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension]
  });
  await context.route(root + "/**", route => route.fulfill({ body: fixture, contentType: "text/html" }));
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
  const paths = ["/players", "/matches/" + roomId, ...players.flatMap(({ player_id }) =>
    ["", "/history", "/games/cs2/stats"].map(suffix => "/players/" + player_id + suffix))];
  const responses = Object.fromEntries(paths.map(path => [path, routeData(new URL(root + path))]));
  await worker.evaluate(data => {
    globalThis.benchmarkRequests = [];
    globalThis.fetch = async function (input, options) {
      const path = new URL(input).pathname.replace(/^\/faceit/, "");
      globalThis.benchmarkRequests.push(path);
      await new Promise(resolve => setTimeout(resolve, 25));
      options.signal.throwIfAborted();
      return Response.json(data[path] ?? {}, { status: data[path] ? 200 : 404 });
    };
  }, responses);
  const requestCount = () => worker.evaluate(() => globalThis.benchmarkRequests.length);
  const page = context.pages()[0];
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const room = "/en/cs2/room/" + roomId;
  const client = await context.newCDPSession(page);
  await client.send("Performance.enable");
  if (cpuRate > 1) await client.send("Emulation.setCPUThrottlingRate", { rate: cpuRate });
  const start = performance.now();
  await page.goto(root + room);
  await page.waitForFunction(() => document.querySelectorAll(".fa-player-stats").length === 10);
  const loadMs = Math.round(performance.now() - start);
  const coldRequests = await requestCount();
  const snapshot = async () => {
    await client.send("HeapProfiler.collectGarbage");
    const { metrics } = await client.send("Performance.getMetrics");
    const data = Object.fromEntries(metrics.map(({ name, value }) => [name, value]));
    const dom = await page.evaluate(() => ({
      owned: new Set([...document.querySelectorAll("[data-fa-owned]")].flatMap(node => [node, ...node.querySelectorAll("*")])).size,
      marked: document.querySelectorAll("[data-fa-surface]").length,
      navigation: document.querySelectorAll(".fa-nav").length, stats: document.querySelectorAll(".fa-player-stats").length
    }));
    return { ...dom, heapMiB: Math.round(data.JSHeapUsedSize / 10485.76) / 100, task: data.TaskDuration,
      layout: data.LayoutCount, listeners: data.JSEventListeners, workingSetMiB: await workingSet() };
  };
  const cold = await snapshot();
  const path = { room, outer: "/en/players/MyPlayer" };
  await page.evaluate(async ({ room, outer }) => {
    for (let i = 0; i < 100; i++) {
      const next = i % 2 === 0 ? outer : room;
      history.pushState({}, "", next);
      if (i % 10 === 0) document.querySelector("nav").replaceWith(document.querySelector("nav").cloneNode(true));
      await new Promise(resolve => setTimeout(resolve, 120));
      if (document.querySelectorAll(".fa-nav").length !== 1) throw new Error("Sidebar lifecycle at transition " + i);
    }
  }, path);
  await page.waitForFunction(() => document.querySelectorAll(".fa-player-stats").length === 10);
  const spa = await snapshot();
  const spaRequests = await requestCount() - coldRequests;
  const idleStart = await snapshot();
  await page.evaluate(async ms => {
    const nodes = [...document.querySelectorAll(".noise")];
    const end = performance.now() + ms;
    let tick = 0;
    while (performance.now() < end) {
      for (let index = 0; index < 8; index++) nodes[(tick + index) % nodes.length].textContent = "Clock " + tick;
      tick++;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }, idleSeconds * 1000);
  const idleEnd = await snapshot();
  const idleRequests = await requestCount() - spaRequests - coldRequests;
  assert.deepEqual(errors, []);
  assert.equal(spa.owned, cold.owned);
  assert.equal(idleEnd.owned, spa.owned);
  console.log(JSON.stringify({ loadMs, coldRequests, spaRequests, idleRequests, cold, spa, idleStart, idleEnd, idleSeconds, cpuRate }, null, 2));
} finally {
  await context?.close();
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
