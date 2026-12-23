// 三种「看地址是不是自己页面」的写法，对同一组地址的答案
const PAGE_ORIGIN = 'app://workbench';

// #region checks
const checks = {
  比字符串开头: (url) => url.startsWith(PAGE_ORIGIN),
  '用 URL 算 origin': (url) => new URL(url).origin === PAGE_ORIGIN,
  比协议和主机名: (url) => {
    const { protocol, host } = new URL(url);
    return `${protocol}//${host}` === PAGE_ORIGIN;
  },
};
// #endregion checks

for (const url of ['app://workbench/index.html', 'app://workbench.attacker/index.html']) {
  console.log(url);
  for (const [name, check] of Object.entries(checks)) {
    console.log(`  ${name}：${check(url) ? '认作自己的页面' : '不认'}`);
  }
}
console.log('Node 算出的 origin：', new URL('app://workbench/index.html').origin);
