# @mll/lesson-cli

课程命令：对所有语言的课程提供同一套用法，内部按 `lesson.json` 调用各语言的原生工具。在仓库根目录运行 `pnpm lesson <命令>`。入口 `bin/lesson.mjs` 先检查 Node 版本，低于根 `package.json` 的 `engines.node` 时给出需要的版本和下载链接并以退出码 3 结束，然后才加载 `src/` 里的命令。

## 命令

| 命令 | 作用 |
| --- | --- |
| `pnpm lesson doctor [编号]` | 检查工具链，缺什么给出官方安装链接；写了编号时再检查这节课 `services` 里的 PostgreSQL、Redis，缺了算失败；不写编号时检查所有已上线课程用到的工具，并显示 PostgreSQL、Redis 会用哪种来源和版本，没有时只提醒哪一节要用，不算失败 |
| `pnpm lesson start <编号>` | 先复制到临时目录、成功后改名成 `workspace/<编号>`，中途失败不留半成品；已存在时不碰学习者的文件，只补齐编辑器环境 |
| `pnpm lesson demo <编号>` | 运行参考答案；`--mine` 运行自己的代码；`--port <端口>` 换端口 |
| `pnpm lesson test <编号>` | 判题自己的代码；`--solution` / `--starter` 判参考答案 / 起始代码；`--verbose` 显示堆栈和测试工具的原始输出 |
| `pnpm lesson reset <编号>` | 把 `workspace/<编号>` 移到 `workspace/.backup/<编号>-<时间>`，再恢复起始代码。备份里指向课程依赖的链接和配置会失效，只用来对照或复制回去 |

编号可以写成 `1.7`、`1-7` 或目录名 `1-7-minimal-chat`；写错时提示相近的编号。编号写错、不写编号时不逐个列出已上线的课程，只给出已上线的节数，完整列表见线上[学习路线](https://huang-hee.github.io/my-learning-lessons/roadmap/)或 `curriculum/curriculum.json`。

编辑器环境：

- TypeScript 课：`workspace/<编号>/node_modules` 链接到课程目录的 `node_modules`（Windows 用 junction），并生成继承课程 tsconfig 的 `tsconfig.json`。tsconfig 只在不存在、或内容与要生成的完全一样时才写，改过的一律保留；真实的 `node_modules` 目录和指向别处的有效链接也保留不动，只说明删什么再运行 `start`。
- 练习目录的依赖：在 `workspace/<编号>` 里运行 `npm install` 会先删掉指向课程依赖的链接，失败时什么都不剩，成功时另装一份，之后构建报找不到类型。`doctor <编号>` 检查这个链接；`test`、`demo --mine` 运行自己的代码之前也检查，不对时以退出码 3 结束并说明怎么恢复。链接不见了或失效时，再运行一次 `start` 就会重新建好；课程目录的依赖被练习目录里的 pnpm 换掉（课程目录出现 `.modules.yaml`）是另一种情况，要在仓库根目录运行 `pnpm install --force`。
- Python 课：先 `uv sync` 建好课程的虚拟环境（显示 uv 的进度）。没装好时（如断网）代码照样复制好，以退出码 3 结束并说明联网后再运行一次 start 即可补齐；装好后为 VS Code 和 Pyright 配置解释器。默认用课程目录的 `.venv`。起始代码或参考答案带有 `pyproject.toml` 的练习会使用 `workspace/<编号>/.venv`，解释器在练习目录运行 `uv sync` 后才可用。已有的解释器设置和 `pyrightconfig.json` 会保留。VS Code 配置带注释、格式不符或已设置其他解释器时，会提示如何手动选择。

## 退出码

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功；判题时表示全部要求都满足 |
| 1 | 学习者代码的问题：有要求没满足，或代码一运行就报错（如服务起不来、语法错误），判题输出里写明原因并附上代码自己的输出；示例异常退出也是 1 |
| 2 | 命令、编号或选项写错，或还没有 `start` |
| 3 | 环境问题：缺工具链或版本不够、依赖没装、练习目录的 `node_modules` 没有链接到课程依赖、课程要用的 PostgreSQL / Redis 没有可用来源、端口被占用、目录没有权限、模拟模型没起来、判题没写出报告（测试工具没跑起来，或代码让测试进程提前结束了，说明里会列出这两种可能和测试工具的输出）；其他意料之外的错误也归这里，给出中文说明，堆栈加 `--verbose` 才显示（所有命令都接受 `--verbose`） |
| 4 | 判题超过总时长、也没写出完整报告（如死循环），已结束整棵进程树。报告已经完整写出、只是进程没退出时，按报告的结果判，并提示可能有没关掉的定时器或连接 |
| 130 | 被 Ctrl+C 或终止信号打断，子进程已全部结束 |

工具链检查：Node 检查正在运行命令的这个 Node；Python 课有 uv 时用 `uv python find --project <课程目录>` 按 `requires-python` 查找，显式设置了 `UV_PYTHON` 时也会传给 uv，系统 `python3` 版本低只提醒、不拦截。

## lesson.json

字段定义见 `src/lesson-json.ts`（zod Schema，`pnpm check:content` 也用它校验）。

- 命令是参数数组，不经过 shell，路径里有空格、中文不用加引号。
- 占位符：`{lesson}` 课程目录、`{target}` 被测代码目录、`{tests}` 判题测试目录、`{report}` 判题报告文件（只能用在 `test.command`）、`{port}` 示例端口（只能用在 `demo`）。占位符可以嵌在参数中间，如 `--outputFile={report}`。
- `paths: { starter, solution, tests }` 相对仓库根，可只写其中几项，没写的指向课程目录下的同名目录。
- `demo.hint`：示例启动后告诉学习者怎么访问，可以用 `{port}`，如 `用 curl http://localhost:{port}/healthz 查看`。没有页面的服务要写它；不写时有端口就提示打开 `http://localhost:{port}/`。
- `services`：判题或示例要用的服务，可选 `postgres`、`redis`，如 `["postgres", "redis"]`。`start` 发现还没有可用来源时只提醒，代码照样复制；`test`、`demo` 在运行判题和示例之前就检查，缺了以退出码 3 结束，说明找过哪些地方和三种办法（本机安装、Docker、环境变量），不会等判题跑到一半才报连不上。来源的规则见 `packages/lesson-kit/README.md` 的 services 一节。
- `steps`：课文「动手写」各步的快照，按顺序列出 `{ "dir": "examples/steps/step1", "passed": 2 }`，`dir` 相对课程目录，`passed` 是这一步应满足的要求条数，后一步不能比前一步少。最后一步就是参考答案，不放快照、不列出。`pnpm check:lessons` 对每一步判题，核对条数，并要求从起始代码、各步到参考答案，前一步满足的要求后一步都仍然满足。
- 每次运行 Python 示例或判题时都从新的路径读取字节码，并禁止常规导入写入字节码。这样即使一秒内改了等长的源码，也能读到新的内容。
- 运行示例和判题时注入环境变量 `LESSON_TARGET`（被测代码目录的绝对路径）；示例有端口时注入 `PORT`；`demo.needsMockLlm` 为 true 时通过 `pnpm mock-llm` 启动模拟模型并注入 `LLM_BASE_URL`、`LLM_MODEL`，示例结束时关闭。已设置 `LLM_BASE_URL` 时视为使用真实模型，不启动模拟模型。

## 判题结果

`test.reporter` 选择适配器，把测试工具的报告转成统一结构（用例名、是否通过、说明、期望值、实际值、堆栈），再由同一段代码输出。支持 `junit`（Vitest、pytest、Maven）、`cargo`（Rust）和 `go`。

- 用例名就是要求描述。pytest 的函数名写不下带标点的中文，判题测试把要求写在 docstring 第一行，由 conftest 记成 `requirement` 属性，适配器优先取它。
- 失败说明按「说明、`期望：…`、`实际：…`」三段写，适配器会拆开显示；Vitest 的差异块和 pytest 的 `assert 实际 == 期望` 也能识别。
- 输出顺序：判题测试没能运行的说明 → 代码一运行就出错的说明 → 要求 → 没满足的原因 → 结论；全部要求、堆栈和原始输出只在 `--verbose` 时显示，放在最后。
- 整个测试文件没能运行（加载失败、被测服务没就绪）时，同一段说明只显示一次，不计入要求数；因此跳过或同样原因没满足的要求只给条数（「N 条要求都还没法验证」）。
- 同一段失败说明在 3 条以上要求里完全相同时只显示一次；其中是代码抛出的错误时，开头单独给出错误类型、文件和行号。
- 用例名以「第 N 步」开头的课程按步显示：先列每一步的满足条数，再展开第一个没完成的步骤；`--verbose` 显示全部。末行「X 条要求中 Y 条满足，Z 条没满足」的格式固定，CI 依赖它。
- 多行的期望值和实际值（如格式化的 JSON）另起一行整体右移，各行之间的相对缩进不变。
- 测试文件整个没能加载（语法错误、导入失败）时，用例名显示为「判题测试没能运行（文件名）」，退出码 1。

### Rust 课程

起始代码、参考答案和每个分步快照都是带 `Cargo.toml` 和 `Cargo.lock` 的独立 crate。测试目录放 `grade.rs`、`cases.json` 和测试所需的辅助文件。Cargo 使用原生集成测试入口 `tests/grade.rs`。

```json
{
  "test": {
    "command": ["node", "{lesson}/../../../packages/lesson-cli/src/cargo.ts", "{target}", "{tests}", "{report}"],
    "reporter": "cargo"
  }
}
```

- `cases.json` 将 `grade.rs` 中的顶层 `#[test]` 函数名映射为中文要求，例如 `{"counts_lines": "第 1 步 统计行数：空文件返回 0"}`。按映射的顺序展示判题结果。每个函数名和中文要求都唯一，每条都必须实际执行。
- 测试不满足时使用 `panic!("统计行数有误\n期望：0\n实际：{count}")`。学习者代码编译失败时显示源文件、行列号和编译器的错误信息。测试入口或用例清单有问题时按判题环境错误处理。
- 判题在练习的临时副本里运行 `cargo test --locked --test grade --color never --message-format json -- --test-threads=1`。测试进程的工作目录和 `LESSON_TARGET` 都指向副本；副本跳过 `target`、`node_modules`、`.git`，其余练习和测试文件使用普通文件和目录。
- 依赖构建产物缓存在课程目录的 `target/lesson-judge`，由 Cargo 管理。同一节课已有判题使用缓存时，其他判题用各自的临时构建目录。Rust 1.89 以下使用临时构建目录。每次判题重新编译本地 crate，编译和测试共用 `test.timeoutMs`。

### Go 课程

起始代码、参考答案和每个分步快照都是带 `go.mod` 的独立模块。测试目录的 `grade_test.go` 使用与练习根目录相同的包名。`cases.json` 将其中的顶层测试函数名映射为中文要求，判题按映射顺序展示。

```json
{
  "test": {
    "command": ["node", "{lesson}/../../../packages/lesson-cli/src/go.ts", "{target}", "{tests}", "{report}"],
    "reporter": "go"
  }
}
```

- 练习和 `grade_test.go` 复制到临时模块中，通过 `go test -count=1 -json ./...` 判题。Go 在默认编译缓存或调用者指定的 `GOCACHE` 中复用编译产物，每次重新执行测试。
- 测试不满足时可用 `t.Fatalf("出队顺序有误\n期望：先处理 A\n实际：先处理 B")` 输出说明。普通模式拆开三段，`--verbose` 可见该测试的原始输出。
