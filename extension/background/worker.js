import { FaceitApi } from "./api.js";
import { createService } from "./service.js";
import { predictionStore } from "./predictions.js";
import { recordChanges } from "./personal-records.js";
import { read, write, remove, clear, pruneExpired } from "./db.js";
import { DEFAULTS, sanitize, pickTheme, THEME_KEYS, decodeImage, encodeImage } from "../shared/config.js";
import { DEFAULT_PROXY } from "./proxy-config.js";

const initialized = (async () => {
  await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
  const { credentials, proxyConnection, settings } = await chrome.storage.local.get(["credentials", "proxyConnection", "settings"]);
  const patch = {};
  if (settings && typeof settings.builtinWallpaper !== "boolean") patch.settings = { ...settings, builtinWallpaper: false };
  if (credentials?.proxy && !proxyConnection) {
    patch.proxyConnection = { proxy: credentials.proxy, proxyToken: credentials.proxyToken, revision: crypto.randomUUID() };
  }
  if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  if (credentials) await chrome.storage.local.remove("credentials");
})();
const faceit = ["https://www.faceit.com/*", "https://faceit.com/*"];
let mutations = Promise.resolve();
let proxyService;
let prunedAt = 0;

function serialize(operation) {
  const result = mutations.then(operation);
  mutations = result.catch(() => {});
  return result;
}

function trusted(sender) {
  return sender.id === chrome.runtime.id && sender.url?.startsWith(chrome.runtime.getURL("settings/"));
}

function content(sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0) return false;
  return faceit.some(host => sender.url?.startsWith(host.slice(0, -1)));
}

async function session() {
  await initialized;
  const data = await chrome.storage.local.get(["settings", "proxyConnection"]);
  const stored = data.proxyConnection;
  const connection = {
    proxy: stored?.proxy || DEFAULT_PROXY, proxyToken: stored?.proxy ? stored.proxyToken : "",
    revision: stored?.proxy ? stored.revision : "default:" + DEFAULT_PROXY
  };
  return { settings: sanitize(data.settings), connection, stored };
}

async function broadcast() {
  const tabs = await chrome.tabs.query({ url: faceit });
  await Promise.allSettled(tabs.map(tab => chrome.tabs.sendMessage(tab.id, { type: "changed" })));
}

async function storeSettings(settings) {
  const next = sanitize(settings);
  await chrome.storage.local.set({ settings: next });
  await broadcast();
  return next;
}

async function storeTheme(theme, image, current) {
  const wallpaper = image ? Math.max(Date.now(), current.wallpaper + 1) : 0;
  if (wallpaper) await write("wallpaper", wallpaper, image);
  let next;
  try {
    next = await storeSettings({ ...current, ...theme, wallpaper });
  } catch (error) {
    if (wallpaper) await remove("wallpaper", wallpaper).catch(() => {});
    throw error;
  }
  if (current.wallpaper) await remove("wallpaper", current.wallpaper).catch(() => {});
  return next;
}

function proxyBase(value) {
  if (!value) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("proxy");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

async function setProxy(message, stored) {
  let proxy;
  try { proxy = proxyBase(message.proxy?.trim()); } catch { throw new Error("proxy"); }
  const proxyToken = typeof message.proxyToken === "string" ? message.proxyToken.trim() : "";
  if (proxyToken.length > 4096 || /\s/.test(proxyToken)) throw new Error("credential");
  if (proxy && !(await chrome.permissions.contains({ origins: [new URL(proxy).origin + "/*"] }))) {
    throw new Error("proxy-permission");
  }
  if (proxy) {
    await chrome.storage.local.set({ proxyConnection: { proxy, proxyToken, revision: crypto.randomUUID() } });
  } else await chrome.storage.local.remove("proxyConnection");
  proxyService = null;
  await clear("api").catch(() => {});
  if (stored?.proxy && new URL(stored.proxy).origin !== (proxy && new URL(proxy).origin)) {
    const previous = new URL(stored.proxy).origin;
    if (!faceit.includes(previous + "/*") && (!DEFAULT_PROXY || previous !== new URL(DEFAULT_PROXY).origin)) {
      await chrome.permissions.remove({ origins: [previous + "/*"] }).catch(() => {});
    }
  }
  await broadcast();
  const next = await session();
  return { settings: next.settings, connection: connectionView(next.connection, next.stored) };
}

function connectionView(connection, stored) {
  return { proxy: connection.proxy, custom: stored?.proxy ?? "", proxyToken: Boolean(connection.proxyToken) };
}

const safeError = error => ({
  code: error?.code ?? (["image", "proxy", "proxy-permission", "credential", "theme", "disabled"].includes(error?.message)
    ? error.message : "unavailable"),
  retryAt: error?.retryAt ?? null
});

async function handle(message, sender) {
  const isSettings = trusted(sender);
  const isContent = content(sender);
  if (!isSettings && !isContent) return undefined;
  const { settings, connection, stored } = await session();
  if (message.type === "appearance-state") return settings;
  if (message.type === "state") {
    return { settings, connection: isSettings ? connectionView(connection, stored) : Boolean(connection.proxy),
      revision: connection.revision };
  }
  if (message.type === "wallpaper" && (isSettings || settings.enabled && settings.appearance)) {
    const blob = await read("wallpaper", settings.wallpaper);
    return { revision: settings.wallpaper, image: await encodeImage(blob) };
  }
  if (message.type === "open-settings" && isContent) {
    const section = ["statistics", "prediction"].includes(message.section) ? message.section : "statistics";
    await chrome.tabs.create({ url: chrome.runtime.getURL("settings/index.html#" + section) });
    return true;
  }
  if (!isSettings) return undefined;

  return serialize(async () => {
    const { settings: current, stored } = await session();
    switch (message.type) {
      case "settings": {
        const patch = { ...message.patch };
        delete patch.wallpaper;
        delete patch.builtinWallpaper;
        return storeSettings({ ...current, ...patch });
      }
      case "proxy":
        return setProxy({
          proxy: message.proxy, proxyToken: message.keepProxyToken ? stored?.proxyToken : message.proxyToken
        }, stored);
      case "reset":
        return storeTheme({ ...DEFAULTS }, null, current);
      case "restore":
        return storeTheme({ ...pickTheme(DEFAULTS), appearance: false, builtinWallpaper: false, sidebar: false }, null, current);
      case "reset-theme":
        return storeTheme({ ...pickTheme(DEFAULTS), builtinWallpaper: true }, null, current);
      case "set-wallpaper":
        return storeTheme({ appearance: Boolean(message.image) || current.appearance, builtinWallpaper: !message.image },
          message.image ? decodeImage(message.image) : null, current);
      case "export":
        return {
          format: "faceitaura-theme", appearance: pickTheme(current),
          wallpaper: await encodeImage(await read("wallpaper", current.wallpaper)),
          builtinWallpaper: current.builtinWallpaper
        };
      case "import": {
        const theme = message.theme;
        if (theme?.format !== "faceitaura-theme" || !theme.appearance ||
          !THEME_KEYS.every(key => ["glass", "panelBlur"].includes(key) || Object.hasOwn(theme.appearance, key))) throw new Error("theme");
        const image = theme.wallpaper == null ? null : decodeImage(theme.wallpaper);
        return storeTheme({ ...pickTheme(sanitize(theme.appearance)),
          builtinWallpaper: !image && theme.builtinWallpaper === true }, image, current);
      }
      default:
        return undefined;
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (["show-feature", "account"].includes(message?.type)) return false;
  handle(message ?? {}, sender).then(data => respond({ ok: true, data }),
    error => respond({ ok: false, error: safeError(error) }));
  return true;
});

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  if (!["install", "update"].includes(reason)) return;
  const tabs = await chrome.tabs.query({ url: faceit });
  await Promise.allSettled(tabs.map(async tab => {
    const target = { tabId: tab.id };
    const [existing] = await chrome.scripting.executeScript({
      target, func: () => Boolean(globalThis.faceitAuraThemeStarted)
    });
    if (!existing?.result) {
      await chrome.scripting.insertCSS({ target, files: ["content/site.css"] });
      await chrome.scripting.executeScript({ target, files: ["content/theme.js", "content/start.js"] });
    }
  }));
});

const updateRecords = (id, entries, { period, latest, notify, signal }) => serialize(async () => {
  const key = "player:" + id;
  const account = await read("records", key) ?? {};
  signal.throwIfAborted();
  const { stored, improved } = recordChanges(account, entries, { period, latest, notify });
  await write("records", key, stored);
  return improved;
});

const predictions = predictionStore({ read, write, serialize });

function serviceFor(connection) {
  const now = Date.now();
  if (now - prunedAt > 60_000) {
    prunedAt = now;
    pruneExpired(now, "api", 800).catch(() => {});
    pruneExpired(now, "predictions").catch(() => {});
  }
  if (!proxyService || proxyService.revision !== connection.revision) {
    const api = new FaceitApi({
      connection, cache: {
        read: key => read("api", key),
        write: (key, entry) => write("api", key, entry)
      }
    });
    proxyService = { revision: connection.revision, api, service: createService(api, { update: updateRecords }, predictions) };
  }
  return proxyService;
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== "faceitaura" || (!content(port.sender) && !trusted(port.sender))) {
    port.disconnect();
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  port.onDisconnect.addListener(() => controller.abort());
  const publish = payload => {
    if (!signal.aborted) port.postMessage(payload);
  };
  port.onMessage.addListener(async message => {
    if (message?.type === "cancel") controller.abort();
    if (signal.aborted) return;
    try {
      const { settings, connection } = await session();
      if (!settings.enabled && message.type !== "verify") throw new Error("disabled");
      if (!connection.proxy) throw Object.assign(new Error(), { code: "no-api" });
      const { api, service } = serviceFor(connection);
      const nickname = message.nickname || settings.nickname;
      let result;
      switch (message.type) {
        case "room":
          if (!content(port.sender)) return;
          result = await service.room(message.id, nickname, settings, signal,
            data => publish({ progress: true, data }), message.map, message.refreshRoster === true,
            message.view === "scoreboard" ? "scoreboard" : "overview");
          break;
        case "records":
          if (!settings.records || !content(port.sender)) throw new Error("disabled");
          result = await service.records(nickname, message.period, settings.recordNotifications, signal,
            data => publish({ progress: true, data }));
          break;
        case "forecast":
          if (!settings.forecast || !content(port.sender)) throw new Error("disabled");
          result = await service.personal(nickname, signal);
          break;
        case "verify":
          if (!trusted(port.sender)) return;
          result = await api.verify(signal);
          break;
        default:
          return;
      }
      publish({ ok: true, data: result });
    } catch (error) {
      try { publish({ ok: false, error: safeError(error) }); } catch { controller.abort(); }
    }
  });
});
