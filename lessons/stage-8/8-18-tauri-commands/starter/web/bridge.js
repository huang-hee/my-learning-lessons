// 浏览器里没有 window.__TAURI__，只有 Tauri 打开的页面才有

export async function readPolicy(library, document, version) {
  void library;
  void document;
  void version;
  throw new Error('readPolicy 还没接上');
}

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
