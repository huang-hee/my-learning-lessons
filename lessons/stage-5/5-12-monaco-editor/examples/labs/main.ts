// 地址里的 ?lab= 选实验，结果写进标题，由 run-lab.mjs 取走
const labs = {
  writes: () => import('./writes.ts'),
  large: () => import('./large.ts'),
  late: () => import('./late.ts'),
  echo: () => import('./echo.ts'),
};

const lab = new URLSearchParams(location.search).get('lab') as keyof typeof labs;
const { run } = await labs[lab]();
const lines = await run(document.querySelector<HTMLElement>('#box')!);
document.title = JSON.stringify(lines);

export {};
