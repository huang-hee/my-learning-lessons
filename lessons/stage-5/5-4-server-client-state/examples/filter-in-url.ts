import { readView, withView } from '../solution/src/view-in-url.ts';

const saved = 'active';
const show = (search: string) => {
  const { session, filter } = readView(search);
  return `会话 ${session ?? '没有选'}，筛选 ${filter ?? `${saved}（来自本地偏好）`}`;
};

// #region demonstration
console.log('同事发来的链接：', show('?session=02&filter=archived'));
console.log('自己直接打开：', show(''));
console.log('链接被改坏：', show('?filter=oops'));
console.log('切到已归档：', withView('?session=02', { filter: 'archived' }));
console.log('切回全部：', withView('?session=02&filter=archived', { filter: 'all' }));
console.log(
  '换账号：',
  withView('?session=02&filter=all&lang=zh', { session: null, filter: null }),
);
// #endregion demonstration
