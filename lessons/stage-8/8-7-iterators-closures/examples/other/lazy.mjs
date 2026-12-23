const lines = ['INFO 600', 'WARN 680', 'WARN unknown', 'WARN 720', 'WARN 810'];
let read = 0;
const amountOf = (line) => {
  read += 1;
  return line.startsWith('WARN ') ? Number(line.slice(5)) : NaN;
};

const eager = lines.map(amountOf).filter(Number.isInteger).slice(0, 2);
console.log('数组方法', eager, `读了 ${read} 行`);

read = 0;
const pipeline = lines.values().map(amountOf).filter(Number.isInteger).take(2);
console.log('管道建好', `读了 ${read} 行`);
console.log('迭代器方法', pipeline.toArray(), `读了 ${read} 行`);
