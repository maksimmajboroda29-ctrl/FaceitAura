import { request } from "../shared/rpc.js";
import { translator } from "../shared/i18n.js";
import { mainRegion } from "./adapter.js";
import { button, element, owned, recordsView, warning } from "./view.js";

export function createRecordsPage(getSettings, getNickname, openSettings, onChange) {
  let active;
  function close(restoreFocus = true) {
    if (!active) return;
    const { host, node, trigger, controller } = active;
    active = null;
    controller?.abort();
    host.removeAttribute("data-fa-records-host");
    node.remove();
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
    onChange();
  }

  function open(trigger) {
    if (active?.node.isConnected) return true;
    close(false);
    const host = mainRegion();
    if (!host) return false;
    const settings = getSettings();
    const t = translator(settings.language);
    const node = owned(element("section", "fa-records-page"));
    node.id = "fa-records-page";
    node.setAttribute("aria-labelledby", "fa-records-heading");
    const heading = element("h2", "", t("recordsTitle"));
    heading.id = "fa-records-heading";
    const dismiss = button(t("close"), () => close());
    const header = element("header", "fa-record-head");
    header.append(heading, dismiss);
    const filters = element("div", "fa-periods");
    const progress = element("span", "fa-label");
    progress.setAttribute("role", "status");
    const toolbar = element("div", "fa-record-head");
    const stop = button(t("recordsCancel"), () => {
      active?.controller?.abort();
      progress.textContent = t("recordsCancelled");
      stop.hidden = true;
      retry.hidden = false;
    });
    const retry = button(t("recordsRetry"), () => load(period));
    toolbar.append(progress, stop, retry);
    const content = element("div", "fa-record-content");
    let period = 30;
    const view = { host, node, trigger, path: location.pathname, controller: null };
    active = view;

    function paint(data) {
      const { stage, recordCoverage } = data;
      progress.textContent = stage === "history" ? t("recordsReading") + " · " + recordCoverage.matches :
        stage === "mvp" ? t("recordsCheckingMvp") + " · " + recordCoverage.attempted + "/" + recordCoverage.mvpMatches : "";
      content.replaceChildren(recordsView(data, settings, openSettings));
    }

    async function load(next, attempt = 0) {
      if (active !== view) return;
      view.controller?.abort();
      const controller = new AbortController();
      view.controller = controller;
      const { signal } = controller;
      function waitToRetry(error) {
        const warm = error?.code === "warming" && attempt < 3;
        const delay = Math.min(2147483647, Math.max(warm ? 750 : 0, (error?.retryAt ?? Date.now()) - Date.now()));
        retry.disabled = delay > 0;
        if (!delay) return;
        const timer = setTimeout(() => {
          retry.disabled = false;
          if (warm && !document.hidden) load(next, attempt + 1);
        }, delay);
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      }
      period = next;
      for (const control of filters.children) control.setAttribute("aria-pressed", String(control.dataset.period === String(next)));
      progress.textContent = t("recordsReading");
      content.replaceChildren();
      stop.hidden = false;
      retry.hidden = true;
      retry.disabled = false;
      try {
        const result = await request({ type: "records", period, nickname: getNickname() }, { signal,
          progress: data => { if (!signal.aborted) paint(data); } });
        if (!signal.aborted) {
          paint(result);
          retry.hidden = !result.error;
          if (result.error) waitToRetry(result.error);
        }
      } catch (error) {
        if (!signal.aborted) {
          progress.textContent = "";
          content.replaceChildren(warning(error, settings, openSettings));
          retry.hidden = false;
          waitToRetry(error);
        }
      } finally {
        if (view.controller === controller) stop.hidden = true;
      }
    }

    for (const [value, label] of [[30, "recordsLast30"], [100, "recordsLast100"], ["all", "recordsAll"]]) {
      const control = button(t(label), () => load(value));
      control.dataset.period = value;
      filters.append(control);
    }
    node.append(header, filters, toolbar, content);
    host.prepend(node);
    host.setAttribute("data-fa-records-host", "");
    node.scrollIntoView({ block: "start" });
    dismiss.focus({ preventScroll: true });
    onChange();
    load(period);
    return true;
  }

  return {
    open, close,
    sync() {
      if (active && (!active.node.isConnected || active.path !== location.pathname)) close(false);
    },
    get opened() { return Boolean(active); }
  };
}
