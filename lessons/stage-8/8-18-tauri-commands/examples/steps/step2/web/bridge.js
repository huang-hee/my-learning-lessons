const { invoke } = window.__TAURI__.core;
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

export async function explainPolicy(request, onEvent) {
  void request;
  void onEvent;
  throw new Error('explainPolicy 还没接上');
}

export async function stopExplaining(runId) {
  void runId;
  throw new Error('stopExplaining 还没接上');
}
