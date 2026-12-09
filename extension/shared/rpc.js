export async function send(type, values = {}) {
  const reply = await chrome.runtime.sendMessage({ type, ...values });
  if (!reply?.ok) throw reply?.error ?? { code: "unavailable" };
  return reply.data;
}

export function request(message, { signal, progress } = {}) {
  if (signal?.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connect({ name: "faceitaura" });
    let completed = false;
    function finish(callback, value) {
      if (completed) return;
      completed = true;
      signal?.removeEventListener("abort", abort);
      port.disconnect();
      callback(value);
    }
    function abort() {
      finish(reject, signal.reason);
    }
    signal?.addEventListener("abort", abort, { once: true });
    port.onMessage.addListener(reply => {
      if (reply.progress) {
        progress?.(reply.data);
        return;
      }
      if (reply.ok) finish(resolve, reply.data);
      else finish(reject, reply.error);
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish(reject, { code: "unavailable" });
    });
    port.postMessage(message);
  });
}
