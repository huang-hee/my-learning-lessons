// 和 StackDepth.java 对照：递归到栈放不下
let depth = 0;
function few() {
  depth++;
  few();
}

try {
  few();
} catch (error) {
  console.log(`递归了 ${depth} 层，${error}`);
}
