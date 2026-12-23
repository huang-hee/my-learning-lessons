import { onPolicyRead, readingHistory } from './bridge.js';

const status = document.querySelector('#status');
const entries = document.querySelector('#entries');

async function refresh() {
  try {
    const history = await readingHistory();
    entries.replaceChildren(
      ...history.map(({ library, document: name, version }) => {
        const item = document.createElement('li');
        item.textContent = `${library} / ${name} · v${version}`;
        return item;
      }),
    );
    status.textContent = history.length === 0 ? '还没有查过制度。' : `共 ${history.length} 次。`;
  } catch (error) {
    console.error(error);
    status.textContent = '读不到记录，详情见控制台。';
  }
}

// 先监听再取一次全量：反过来做，两步之间发生的读取会漏掉
onPolicyRead(() => void refresh())
  .then((unlisten) => window.addEventListener('pagehide', unlisten))
  .catch(console.error)
  .finally(() => void refresh());
