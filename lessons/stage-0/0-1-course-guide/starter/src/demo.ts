// pnpm lesson demo 0.1 运行这个脚本：用几种名字调用 greet，看看输出
import { greet } from './greet.ts';

// region demo
const names = ['小明', '  小明  ', '   ', ''];

for (const name of names) {
  // JSON.stringify 让引号和空格看得见
  console.log(`greet(${JSON.stringify(name)}) → ${greet(name)}`);
}
// endregion demo
