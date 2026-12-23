const start = performance.now();
const at = () => `[${((performance.now() - start) / 1000).toFixed(2)}s]`;

// region code
const timer = setInterval(() => console.log(at(), '心跳'), 50);

while (performance.now() - start < 220) {
  // 一直占着 CPU 算，不等待任何东西
}
console.log(at(), '算完了');
setTimeout(() => clearInterval(timer), 60);
// endregion code
