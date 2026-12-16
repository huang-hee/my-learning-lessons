{
  // 在 Node 里运行的代码：开发服务器配置和判题测试。由 dev/ 和 tests/ 下的 tsconfig.json 引用
  "extends": "../../../tsconfig.base.json",
  "compilerOptions": {
    "module": "esnext",
    "moduleResolution": "bundler",
    // 判题测试在 jsdom 里跑，也要用到 DOM 类型
    "lib": ["es2024", "dom", "dom.iterable"],
    "jsx": "react-jsx",
    "types": ["node"]
  }
}
