const { invoke } = window.__TAURI__.core;

// region read
export function readPolicy(library, document, version) {
  return invoke('read_policy', { library, document, version });
}
// endregion read

export async function readingHistory() {
  throw new Error('readingHistory 还没接上');
}

export async function onPolicyRead(handler) {
  void handler;
  throw new Error('onPolicyRead 还没接上');
}

export async function explainPolicy(request, onEvent) {
  void request;
  void onEvent;
  throw new Error('explainPolicy 还没接上');
}

export async function stopExplaining(runId) {
  void runId;
  throw new Error('stopExplaining 还没接上');
}
