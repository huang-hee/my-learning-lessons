// 和 Capture.java 对照：JavaScript 的闭包抓住的是变量本身
// region js
let count = 0;
const add = () => {
  count++;
};
add();
count = 10;
add();
console.log('count =', count);
// endregion js
