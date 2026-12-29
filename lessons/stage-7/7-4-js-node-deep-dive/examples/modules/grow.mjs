// 第 20 题的子进程：往堆里放，或者往堆外放
const [where] = process.argv.slice(2);
const kept = [];
if (where === '堆外') {
  for (let index = 0; index < 100; index += 1) kept.push(Buffer.alloc(1024 * 1024, 1));
  console.log(`堆外放了 ${kept.length} MB，没有报错`);
} else if (where === '等着被杀') {
  console.log('就绪');
  setInterval(() => {}, 1000);
} else {
  for (;;) kept.push({ text: 'x'.repeat(8), at: kept.length });
}
