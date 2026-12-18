/* global document, requestAnimationFrame */

const variants = ['baseline', 'optimized'];

function frame() {
  return new Promise((done) => requestAnimationFrame(done));
}

async function waitFor(read) {
  const deadline = performance.now() + 15_000;
  while (performance.now() < deadline) {
    const value = read();
    if (value) return value;
    // 定期检查而不是固定睡一段时间后直接读取结果。
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error('测量超时，请让页面保持在前台并检查控制台');
}

async function sample(variant, cycleCount) {
  const iframe = document.createElement('iframe');
  iframe.title = `${variant} 性能测量`;
  iframe.style.cssText =
    'position:fixed;inset:0;width:min(960px, 100vw);height:min(810px, 100vh);background:white;z-index:9999';
  iframe.src = `/${variant}/`;
  document.body.append(iframe);
  try {
    const get = (selector) => iframe.contentDocument?.querySelector(selector);
    const startup = await waitFor(
      () => iframe.contentWindow?.performance.getEntriesByName('session-list-ready')[0],
    );
    const count = () => iframe.contentDocument.querySelectorAll('[data-session]').length;
    const mountedRows = count();
    const total = Number(get('[data-session-total]').dataset.sessionTotal);
    const scroller = get('[data-scroller]');
    scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
    await waitFor(() => get(`[data-session="TR-${String(total).padStart(5, '0')}"]`));
    await frame();
    const lastId = [...iframe.contentDocument.querySelectorAll('[data-session]')].at(-1)?.dataset
      .session;
    const tailRows = count();

    let firstAuditMs;
    let auditRows;
    for (let cycle = 0; cycle < cycleCount; cycle += 1) {
      const start = performance.now();
      get('[data-open]').click();
      const ready = await waitFor(() => get('[data-audit-ready]'));
      auditRows = Number(ready.dataset.auditReady);
      if (cycle === 0) firstAuditMs = performance.now() - start;
      get('[data-close]').click();
      await waitFor(() => !get('[data-audit]'));
    }
    get('[data-publish]').click();
    await frame();
    const deliveriesAfterClose = Number(get('[data-deliveries]').textContent);
    return {
      listReadyMs: startup.startTime,
      firstAuditMs,
      total,
      mountedRows,
      lastId,
      tailRows,
      auditRows,
      deliveriesAfterClose,
    };
  } finally {
    iframe.remove();
  }
}

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const lower = ordered[Math.floor((ordered.length - 1) / 2)];
  const upper = ordered[Math.floor(ordered.length / 2)];
  return Number(((lower + upper) / 2).toFixed(1));
}

export async function measureBrowser(rounds = 5, cycles = 10) {
  if (!Number.isInteger(rounds) || rounds < 1 || !Number.isInteger(cycles) || cycles < 1) {
    throw new Error('轮次和开关次数必须是正整数');
  }
  const samples = { baseline: [], optimized: [] };
  for (let round = 0; round < rounds; round += 1) {
    const order = round % 2 === 0 ? variants : [...variants].reverse();
    for (const variant of order) samples[variant].push(await sample(variant, cycles));
  }
  const summary = Object.fromEntries(
    variants.map((variant) => [
      variant,
      {
        ...samples[variant][0],
        listReadyMs: median(samples[variant].map((run) => run.listReadyMs)),
        firstAuditMs: median(samples[variant].map((run) => run.firstAuditMs)),
      },
    ]),
  );
  console.table(summary);
  return { summary, samples };
}
