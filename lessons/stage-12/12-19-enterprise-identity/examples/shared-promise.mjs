// 几个调用同时要同一张令牌，只换一次。运行：node examples/shared-promise.mjs
let exchanged = 0;

async function exchange(tenant) {
  exchanged += 1;
  const token = { number: exchanged };
  await new Promise((resolve) => setTimeout(resolve, tenant === '甲' ? 100 : 5));
  return token;
}

// #region shared
const pending = new Map();

function tokenFor(tenant) {
  let token = pending.get(tenant);
  if (!token) {
    token = exchange(tenant);
    pending.set(tenant, token);
  }
  return token;
}
// #endregion shared

const tokens = await Promise.all(Array.from({ length: 8 }, () => tokenFor('甲')));
console.log(`8 个调用换了 ${exchanged} 次，拿到的都是第 ${tokens[7].number} 张`);
