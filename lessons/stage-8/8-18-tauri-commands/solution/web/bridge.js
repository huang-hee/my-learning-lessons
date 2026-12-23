const { invoke, Channel } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;

// region read
export function readPolicy(library, document, version) {
  return invoke('read_policy', { library, document, version });
}
// endregion read

// region history
export function readingHistory() {
  return invoke('reading_history');
}

/** 返回取消监听的函数，页面离开时调用。 */
export async function onPolicyRead(handler) {
  return listen('policy-read', (event) => handler(event.payload));
}
// endregion history

// region explain
export function explainPolicy({ runId, library, document, version }, onEvent) {
  const channel = new Channel();
  channel.onmessage = onEvent;
  // Rust 的 run_id、on_event 在这里写成驼峰
  return invoke('explain_policy', { runId, library, document, version, onEvent: channel });
}

export function stopExplaining(runId) {
  return invoke('stop_explaining', { runId });
}
// endregion explain
