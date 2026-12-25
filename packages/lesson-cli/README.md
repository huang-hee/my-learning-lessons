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
| 3 | 环境问题：缺工具链或版本不够、依赖没装、练习目录的 `node_modules` 没有链接到课程依赖、课程要用的 PostgreSQL / Redis 没有可用来源、Go 模块或 Maven 依赖下载失败、端口被占用、目录没有权限、模拟模型没起来、判题没写出报告（测试工具没跑起来，或代码让测试进程提前结束了，说明里会列出这两种可能和测试工具的输出）；其他意料之外的错误也归这里，给出中文说明，堆栈加 `--verbose` 才显示（所有命令都接受 `--verbose`） |
| 4 | 判题超过总时长（第一次下载 Go 模块、Maven 依赖的时间不算，上限 10 分钟）、也没写出完整报告（如死循环），已结束整棵进程树。报告已经完整写出、只是进程没退出时，按报告的结果判，并提示可能有没关掉的定时器或连接 |
| 130 | 被 Ctrl+C 或终止信号打断，子进程已全部结束 |

判题时有要求没跑到（测试进程没起来、中途没了），这些要求单独列在「没有跑到」里，附上工具的退出码和报错，以退出码 3 结束，不算没满足；没跑到、输出里又写着打开文件数到上限、磁盘满、内存不够或端口被占的，直接说明是环境问题。

判题代码发现问题出在这台电脑上（端口被占、连到了别的程序）时，把一句中文说明写进环境变量 `MLL_JUDGE_ENVIRONMENT` 指的文件。整次判题就没有结论，以退出码 3 结束；用掉的时间不到总时长的一半时先自动再判一次。各语言的辅助库都有现成的函数：Node `environmentProblem`（`@mll/lesson-kit/ports`）、Java `Grade.environment`、Go `lessonkit.Environment`、Python `environment_problem`；Rust 直接写这个文件。

`test`、`demo` 给子进程的 `NO_PROXY`、`no_proxy` 补上 `127.0.0.1,localhost,::1`：连本机的服务不走代理，macOS、Windows 的系统代理也一样，课程自己的启动脚本不用再处理。`HTTP_PROXY` 等变量原样留着，Cargo、Go、uv 下载依赖时要用。

工具链检查：Node 检查正在运行命令的这个 Node；Python 课有 uv 时用 `uv python find --project <课程目录>` 按 `requires-python` 查找，显式设置了 `UV_PYTHON` 时也会传给 uv，系统 `python3` 版本低只提醒、不拦截。

## lesson.json

字段定义见 `src/lesson-json.ts`（zod Schema，`pnpm check:content` 也用它校验）。

- 命令是参数数组，不经过 shell，路径里有空格、中文不用加引号。
- 占位符：`{lesson}` 课程目录、`{target}` 被测代码目录、`{tests}` 判题测试目录、`{report}` 判题报告文件（只能用在 `test.command`）、`{port}` 示例端口（只能用在 `demo`）。`smoke` 只能用前三个。占位符可以嵌在参数中间，如 `--outputFile={report}`。
- `paths: { starter, solution, tests }` 相对仓库根，可只写其中几项，没写的指向课程目录下的同名目录。
- `demo.hint`：示例启动后告诉学习者怎么访问，可以用 `{port}`，如 `用 curl http://localhost:{port}/healthz 查看`。没有页面的服务要写它；不写时有端口就提示打开 `http://localhost:{port}/`。
- `smoke`：`pnpm check:lessons` 在参考答案上跑的示例和自检，核对退出码（`exitCode`，默认 0）和输出里必须出现的文字（`output`）。写法见 `docs/05-课程编写规范.md` 的「冒烟检查」。`pnpm lesson` 的命令不读它。
- 命令写成 `["pnpm", "exec", "vitest", …]` 时，实际运行的是课程目录 `node_modules/.bin` 里的可执行文件，不经过 pnpm：pnpm 发现依赖对不上时会先自动安装，判题中途就会联网。课程目录里没有这个命令时，以退出码 3 结束，提示先运行 `pnpm install`。
- Python 课的 `uv run` 能不能联网，两种入口不一样：`pnpm lesson test`、`demo` 是读者用的，照 uv 的默认行为，第一次运行可以下载依赖；`pnpm check:lessons`（包括它跑的错误实现、其他正确写法、冒烟检查）是作者和 CI 用的，默认设 `UV_OFFLINE=1`，只用本机已有的依赖。依赖没装过时 uv 会报「the network was disabled」，先运行 `uv sync --project <课程目录>`，或者用 `UV_OFFLINE=0 pnpm check:lessons` 允许下载（CI 就是这样，运行器每次都是全新的）。
- `services`：判题或示例要用的服务，可选 `postgres`、`redis`，如 `["postgres", "redis"]`。`start` 发现还没有可用来源时只提醒，代码照样复制；`test`、`demo` 在运行判题和示例之前就检查，缺了以退出码 3 结束，说明找过哪些地方和三种办法（本机安装、Docker、环境变量），不会等判题跑到一半才报连不上。来源的规则见 `packages/lesson-kit/README.md` 的 services 一节。
- `steps`：课文「动手写」各步的快照，按顺序列出 `{ "dir": "examples/steps/step1", "passed": 2 }`，`dir` 相对课程目录，`passed` 是这一步应满足的要求条数，后一步不能比前一步少。最后一步就是参考答案，不放快照、不列出。`pnpm check:lessons` 对每一步判题，核对条数，并要求从起始代码、各步到参考答案，前一步满足的要求后一步都仍然满足。
- 每次运行 Python 示例或判题时都从新的路径读取字节码，并禁止常规导入写入字节码。这样即使一秒内改了等长的源码，也能读到新的内容。
- 运行示例和判题时注入环境变量 `LESSON_TARGET`（被测代码目录的绝对路径）；示例有端口时注入 `PORT`；`demo.needsMockLlm` 为 true 时启动模拟模型（和 `pnpm mock-llm` 是同一个程序）并注入 `LLM_BASE_URL`、`LLM_MODEL`，示例结束时关闭。已设置 `LLM_BASE_URL` 时视为使用真实模型，不启动模拟模型。

## 判题结果

`test.reporter` 选择适配器，把测试工具的报告转成统一结构（用例名、是否通过、说明、期望值、实际值、堆栈），再由同一段代码输出。支持 `junit`（Vitest、pytest）、`cargo`（Rust）、`go` 和 `java`。旧的 Java 课写 `junit` 也能判，`java.ts` 的报告两种都能读；新课写 `java`，会要求每条用例都有 `@DisplayName`。

- 用例名就是要求描述。pytest 的函数名写不下带标点的中文，判题测试把要求写在 docstring 第一行，由 conftest 记成 `requirement` 属性，适配器优先取它。
- 失败说明按「说明、`期望：…`、`实际：…`」三段写，适配器会拆开显示；Vitest 的差异块和 pytest 的 `assert 实际 == 期望` 也能识别。
- 输出顺序：判题测试没能运行的说明 → 代码一运行就出错的说明 → 要求 → 没满足的原因 → 结论；全部要求、堆栈和原始输出只在 `--verbose` 时显示，放在最后。
- 整个测试文件没能运行（加载失败、被测服务没就绪）时，同一段说明只显示一次，不计入要求数；因此跳过或同样原因没满足的要求只给条数（「N 条要求都还没法验证」）。被测服务一次都没启动起来时，只说启动失败这一个原因，不给条数。
- 判题超时时，最前面说明卡在第几条（还在编译时说明停在哪一步），再照常列出已经满足、没满足（带说明）和没有跑到的要求。判题命令把结果边跑边写进环境变量 `MLL_JUDGE_PROGRESS` 指定的文件（格式见 `src/progress/write.ts`），进程被强制结束后从那里读：`vitest run` 由判题命令追加报告器，pytest 由 lesson-kit 的插件写，`go.ts`、`java.ts`、`cargo.ts` 和契约测试的 `cli.ts` 自己写。课程自己的运行脚本只要把环境变量传下去，不用处理。
- 在某个系统上没法检查的要求（如 Windows 没有 SIGTERM）单独列为「这个系统上不检查」，不算没满足，满分按实际检查的条数算。用例跳过时写明原因才会这样显示，写法见 `docs/05-课程编写规范.md`；没写原因的跳过仍算没满足。练习代码自己抛出 `pytest.skip`、`TestAbortedException` 时算没满足，写成同样的原因也不行；判题也不带上终端里的 `PYTEST_ADDOPTS`、`PYTEST_PLUGINS`。一条都没有检查时没有结论，不算通过。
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
- 测试不满足时使用 `panic!("统计行数有误\n期望：0\n实际：{count}")`。学习者代码编译失败时显示编译器排好版的完整诊断：错误码、源码、主次标注、`help` 和 `note` 都在，文件写成练习目录里的路径；有几处错误时完整显示第一处，其余只列位置，太长的附注收起来。测试入口或用例清单有问题时按判题环境错误处理。
- 判题在练习的临时副本里用 `cargo test --locked --test grade` 编译，再由适配器逐条启动用例，一次只跑一条。练习代码 panic 时，说明里写出原文和练习里的那一行，别的线程、异步任务和 `extern "C"` 边界上的也归到正在跑的那条要求，`grade.rs` 不用自己写 `set_hook`；已经写了的照常工作，用例自己写的说明排在前面。
- 用例里栈溢出、调用 `std::process::exit`、内存出错时，只有这一条不满足，后面的照常判。一条用例最多跑总时长的 40%，用命令末尾的 `--case-timeout <秒>` 改；测试进程和它启动的进程合起来最多用 2 GB 内存（Windows 上不查）。超过时结束进程，说明写在这一条上。
- 测试进程的工作目录和 `LESSON_TARGET` 都指向副本；副本跳过 `target`、`node_modules`、`.git`，其余练习和测试文件使用普通文件和目录。
- 依赖构建产物缓存在课程目录的 `target/lesson-judge`，由 Cargo 管理。同一节课已有判题使用缓存时，其他判题用各自的临时构建目录。Rust 1.89 以下使用临时构建目录。每次判题重新编译本地 crate，编译和测试共用 `test.timeoutMs`。

### Go 课怎么写判题

`pnpm new:lesson <编号> --template go` 生成的骨架可以直接判题。起始代码、参考答案和每个分步快照都是带 `go.mod` 的独立模块（`go 1.23`，模块路径 `lesson/<目录名>`）。

```json
{
  "language": "go",
  "toolchain": ["go"],
  "test": {
    "command": ["node", "{lesson}/../../../packages/lesson-cli/src/go.ts", "{target}", "{tests}", "{report}", "--race"],
    "reporter": "go",
    "timeoutMs": 60000
  }
}
```

命令末尾的选项按需要写：`--race` 打开竞态检测，讲并发的课才用；`--case-timeout <秒>` 改单条用例的限时，默认 5 秒。

`tests/` 里放：

- `cases.json`：测试函数名到中文要求的映射，和课文「练习」的顺序、文字完全一致，如 `{"TestSum": "Sum 返回全部数字的和"}`。它和测试函数必须一一对应，多写、漏写都按判题环境错误处理；每条要求都要实际运行才算通过。
- `grade_test.go`：包名和练习相同，能用到没导出的名字。它和学习者的代码编译在一起，除了测试函数，顶层的函数、类型、变量、常量一律以 `grade` 或 `newGrade` 开头（如 `gradePut`、`newGradeStore`），学习者自己加的函数就不会和它重名；`pnpm check:content` 会检查。要判子目录里的包，就把测试放在同样的相对路径，如 `tests/internal/store/grade_test.go`。
- 测试数据等其他文件，按相对路径一起放进判题副本。

```go
package jobs

import (
	"testing"
	"time"

	"mll.local/lessonkit"
)

func TestSum(t *testing.T) {
	lessonkit.Equal(t, "Sum([1 2 3]) 的结果不对", 6, Sum([]int{1, 2, 3}))
}

func TestRun(t *testing.T) {
	lessonkit.NoLeaks(t)
	lessonkit.Within(t, time.Second, "Run 没有返回", func() { Run() })
}
```

`mll.local/lessonkit`（`packages/lesson-kit-go`）由适配器提供，练习的 `go.mod` 不写它：

| 函数 | 用途 |
| --- | --- |
| `Fail(t, note, expected, actual)` | 写出三段说明并结束这条用例 |
| `Equal(t, note, expected, actual)` | 用 `reflect.DeepEqual` 比较 |
| `NoError(t, note, err)`、`WantError(t, note, err)` | 不应当出错、应当出错。检查错误的这几个函数会认出「装着空指针的 error」，说明它为什么不等于 `nil` |
| `ErrorIs(t, note, err, target)`、`ErrorAs[E](t, note, err)` | 检查错误链；`ErrorAs` 返回找到的错误 |
| `NoError` 收到判题自己设的限时（`http.Client.Timeout`、`context.WithTimeout`） | 说成「等到超时也没有等到」，不说成代码返回了错误。`note` 里写明等的是什么 |
| `Within(t, limit, note, func() {…})` | 限时调用，超时说明停在练习代码的哪一行、在等什么 |
| `Eventually(t, limit, note, expected, func() (bool, any) {…})` | 等到条件满足，超时显示最后一次的值 |
| `NoLeaks(t)` | 写在用例开头，结束时检查有没有留下 goroutine |
| `Listen(t)` | 在 `127.0.0.1` 上监听一个系统分配的端口，用例结束时关掉 |
| `Environment(t, problem)` | 问题出在这台电脑上：整次判题没有结论，自动再判一次 |
| `Output(t, func() {…})` | 返回这期间打印到标准输出的内容 |
| `RunCommand(cmd)` | 运行 `go test` 这类外部命令，返回标准输出和标准错误的全部内容。`cmd` 用 `exec.CommandContext` 创建，到时连同它启动的进程一起结束 |
| `LearnerTestsPass(t, limit, files)`、`LearnerTestsCatch(t, limit, bug, files)` | 让学习者写测试的课：测试在正确实现上通过、能发现指定的错误实现。`files` 是「练习里的路径 → `tests/` 里的路径」。学习者的测试失败时，说明里逐条列出测试的名字、断言的位置和关键输出，前 5 条之后只列名字 |

不用辅助包时，`t.Fatalf("出队顺序有误\n期望：先处理 A\n实际：先处理 B")` 也会拆成三段。

判题怎样运行：

- 练习和 `tests/` 复制到临时目录，编译一次，再让每条用例在自己的进程里运行。panic、死循环、`os.Exit`、数据竞争只影响当前这一条，判题代码不用处理；用例之间不能靠包级变量传递状态，写了 `TestMain` 的话每条用例都会执行一次。
- 编译错误附中文说明，指到学习者该改的那个文件：错误报在 `cmd/demo` 等和起始代码一样的文件里时，改指它用到的函数或类型在哪里声明。
- `go test` 编译之后会先做一部分 `go vet` 检查（`go help test` 列出了是哪几类），查出问题就不运行测试。这时说明写的是「能编译，但 go vet 查出……」，附中文原因，让人运行 `go vet ./...`。
- 数据竞争按涉及的是什么给说明：`WaitGroup` 没等到（多半是 `wg.Add` 写在了 goroutine 里）、channel 关闭早了、同时读写 map、没等 goroutine 结束就用了它的结果、把内部的切片或 map 直接交了出去，其余才说加锁。同时有 panic 时，向已关闭的 channel 发送、重复关闭、`WaitGroup` 计数为负这类本身就说明原因的 panic 先说。
- 用例传进练习的函数可以故意 panic，检查练习有没有接住：没接住时，说明里写出是练习的哪个函数，以及 `recover` 起作用的三个条件。
- 有锁却仍然出现数据竞争或 map 并发写时，用 `go vet -copylocks` 看锁是不是被复制了，说明里写出哪个方法要改成指针接收者。
- 学习者自己的 `*_test.go` 不参与判题，编译不过也不影响。学习者在练习目录用 `go test ./...` 跑自己的测试、用 `go run .` 运行程序；起始代码里带一份只用标准库的 `*_test.go` 作样子。
- 练习里没有被判题用到的包（如 `cmd/demo`）也要能编译。
- `go.mod` 有第三方依赖时，第一次会联网下载，之后断网也能判。依赖要在起始代码的 `go.mod` 和 `go.sum` 里写好。
- `--race` 在 Linux、Windows 上需要 C 编译器，没有时退回普通方式判题。要求的文字里写了「数据竞争」或「竞态」的用例，这时列为「没有检验的要求」，不算满足也不算不满足，结论写「除竞态检测外都通过」，附上原因和启用办法，退出码仍是 0。所以要求不能只靠竞态检测判断，还要检查结果。`pnpm check:lessons` 在这种电脑上只提醒，设了 `CI=true` 时按失败处理。第一次使用要编译标准库，多几秒。
- 判题侧直接启动的子进程、监听的端口要在用例里关掉；监听用 `127.0.0.1:0`。Windows 上正在运行的程序和打开的文件删不掉，先关再返回。

### Java 课怎么写判题

`pnpm new:lesson <编号> --template java` 生成的骨架可以直接判题。起始代码、参考答案和每个分步快照都是完整的 Maven 项目，`pom.xml` 写死 JUnit 和插件的版本。

每个 `pom.xml` 的 `groupId:artifactId` 全仓唯一，由 `pnpm check:content` 检查。编辑器打开整个仓库时，Java 语言服务对标识相同的项目只导入一个，其余的只能查语法，查不出类型错误。`groupId` 统一写 `com.mll.lessons`（参考实现写 `com.mll.projects`），`artifactId` 是 `lesson-<课程目录名>` 加后缀：

| 目录 | 后缀 |
| --- | --- |
| `starter/` | `-starter`。`start`、`reset` 复制到 `workspace/` 时去掉它，练习就不和起始代码重名 |
| `solution/` | `-solution` |
| `examples/steps/step1/` | `-step1` |
| `examples/<名字>/` | `-example-<名字>` |
| `tests/` | `-tests` |

9.6 讲的就是坐标，示例和练习用课文里写的 `com.mll.demo`、`com.mll.notes`；参考答案的 `notes-parent`、`notes-core`、`notes-cli` 是练习规定的名字，不加后缀。会打包运行的项目用 `<finalName>` 写定 jar 的名字，不受 `artifactId` 影响。

```json
{
  "language": "java",
  "toolchain": ["java", "maven"],
  "test": {
    "command": ["node", "{lesson}/../../../packages/lesson-cli/src/java.ts", "{target}", "{tests}", "{report}"],
    "reporter": "java",
    "timeoutMs": 120000
  }
}
```

命令末尾的选项按需要写：`--case-timeout <秒>` 改单条用例的限时，默认 5 秒；`--heap <MB>` 改跑测试的进程的堆上限，默认 256，取 64～1024 的整数；`--package` 用 `mvn package` 代替 `mvn test`，多模块课的测试要检查打好的 JAR 时才用。

`tests/` 里放 `src/test/java/<包>/GradeTest.java` 和它需要的 `src/test/resources`，不放 `pom.xml`，判题用练习自己的 `pom.xml`。只有练习本身就是写构建配置的课例外：工程放在子目录里，起始代码的根目录没有 `pom.xml`，`tests/` 自带一份只用来编译判题代码，用例里再启动 Maven 构建那个子目录。判题代码的顶层只放 `GradeTest` 这样的测试类，辅助类写成它里面的嵌套类；`import` 逐个写，不用 `*`。学习者起了和它们相同的类名时，适配器请他换一个名字：同包同名编译不报错，运行时用的却是判题的那个。`@DisplayName` 就是要求，和课文「练习」的顺序、文字完全一致；每条都必须写，写在方法上，用字符串字面量，不能重复。

```java
package com.mll.lesson;

import java.time.Duration;
import mll.lessonkit.Grade;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class GradeTest {
    @Test
    @DisplayName("sum 返回全部数字的和")
    void sum() {
        Grade.equal("sum([1, 2, 3]) 的结果不对", 6, App.sum(new int[] {1, 2, 3}));
    }

    @Test
    @DisplayName("run 用完后关闭线程池")
    void run() throws Exception {
        Grade.noThreadsLeft("run 返回后线程池还开着", () ->
                Grade.within(Duration.ofSeconds(1), "run 没有返回", () -> App.run()));
    }
}
```

`mll.lessonkit`（`packages/lesson-kit-java`）由适配器把源码放进判题副本，练习的 `pom.xml` 不写它：

| 方法 | 用途 |
| --- | --- |
| `throw Grade.failure(note, expected, actual)`、`Grade.check(ok, note, expected, actual)` | 写出三段说明 |
| `Grade.equal(note, expected, actual)` | 用 `equals` 比较，数组比内容 |
| `Grade.throwsException(X.class, note, () -> …)` | 应当抛出 `X` 或它的子类，返回这个异常 |
| `Grade.doesNotThrow(note, () -> …)` | 不应当抛出异常，返回调用的结果 |
| `Grade.within(Duration, note, () -> …)` | 在新线程里限时调用，超时说明停在练习代码的哪一行、在等什么。事务、登录身份这类 `ThreadLocal` 状态带不过去 |
| `Grade.eventually(Duration, note, expected, () -> 取值, 值 -> 条件)` | 等到条件满足，超时显示最后一次的值 |
| `Grade.waitingFor(what, () -> …)` | 写明这一步在等什么。里面的调用等到超时（`HttpTimeoutException`、`TimeoutException`）时，说明写成「判题等了 5 秒没有等到……」；限时仍由里面的调用自己设 |
| `Grade.output(() -> …)` | 返回这期间写到 `System.out` 的内容 |
| `Grade.noThreadsLeft(note, () -> …)` | 检查线程池有没有关闭，看不到虚拟线程 |
| `throw Grade.environment(problem)` | 问题出在这台电脑上（端口被占、临时数据库没起来）：整次判题没有结论，自动再判一次 |
| `Grade.confirmServer(port, path, mark)` | 请求 `127.0.0.1` 的这个端口，内容不是判题自己放的随机标记时按环境问题报告 |
| `throw Grade.buildFailed(note, dir, shown, output)` | 用例自己启动 Maven 构建一个工程，构建失败时用：`dir` 是构建的目录，`shown` 是它对应练习里的哪个目录，`output` 是 Maven 的全部输出。说明由适配器写，和练习自己构建失败时一样：编译错误、`pom.xml`、插件和依赖的错误有中文说明和行号，路径相对练习目录。启动 Maven 时加 `-Dstyle.color=never` |
| `LearnerTests.pass(Duration, files)`、`LearnerTests.catchBug(Duration, bug, files)` | 让学习者写测试的课：测试在正确实现上通过、能发现指定的错误实现。每次约 2 秒，命令里加 `--case-timeout 20`。学习者的测试失败时，说明里的内容和 Go 的一样 |

JUnit 自己的断言也能用，`assertEquals(期望, 实际, "说明")` 会拆成三段；一定要写说明。

判题怎样运行：

- 练习和 `tests/` 复制到临时目录，由 Maven 编译并在一个 Java 进程里运行全部用例。用例调用 `System.exit`、死循环停不下来时，记下这一条，再起进程跑剩下的；因此用例之间不能依赖执行顺序。
- 创建测试类的对象（构造方法、字段初始化）和单条用例的限时一样：默认 5 秒，用命令里的 `--case-timeout` 改，适配器经环境变量 `MLL_CASE_TIMEOUT_MS` 传给测试进程；创建过程中用到的其他类，静态初始化也算在这段时间里。`@BeforeAll` 最多 60 秒；测试类自己（包括父类）的静态初始化（静态字段里启动数据库、应用）到单条限时还没做完时，也放宽到 60 秒，提前做完的，用掉的时间照样算在创建对象里。卡在这些地方时，记在这个类还没有结果的用例上，别的测试类再起进程照常判。`static` 的 `@RegisterExtension` 字段在判题介入之前就创建，`@AfterAll` 不限时，卡在这两处只能等到总时长。
- 测试类的构造方法和字段初始化里不运行练习代码，也不放大量数据，挪到 `@BeforeEach` 或用例里。JUnit 默认给每条用例各建一个测试对象，建第二个或更后面的对象时把内存用完、数据又还留着，这个类和别的测试类里还没有结果的要求都不通过，说明都是同一处代码把内存用完。在 `@BeforeEach` 或用例里用完，只有当条不通过，其余照常判。
- 判题代码里不用 `@TestFactory`。动态用例的结果记不下来，代码写对了，这条要求也通不过，说明里看不出真正的原因。一条要求要试几组输入时，用 `@ParameterizedTest`，或在一条 `@Test` 里循环。`@ParameterizedTest` 有一组不对，这条要求就不通过。
- 判题代码里不用 `@Timeout(threadMode = Timeout.ThreadMode.SEPARATE_THREAD)`，要限时就用 `Grade.within`。独立线程里的代码超时后不响应中断时，会留在后台继续运行。它结束时，正在跑的那条用例的限时变成从这时起 60 秒：超过单条限时才返回也算通过，死循环要等满 60 秒才结束，说明还会写成「启动应用或准备数据用了 60 秒还没完成」。`Grade.within` 和不写 `threadMode` 的 `@Timeout` 不影响后面用例的限时。
- 编译错误附中文说明，包声明和所在目录对不上时指到包声明那一行；switch 没写全时从源码里列出缺的枚举值或子类型，只有字符串、数字这类列不完的才建议 `default`。泛型推断失败时取出最里面的原因，写明是哪个方法、需要什么类型、给的是什么。
- 学习者自己的测试不参与判题，编译不过也不影响。学习者在练习目录用 `mvn test` 跑自己的测试。
- 依赖放在 Maven 的本地仓库（默认 `~/.m2`），第一次判题联网下载，不计入 `test.timeoutMs`，之后断网也能判。设置 `MLL_MAVEN_REPO` 可以换成别的目录，用来隔离或在 CI 里缓存。判题代码不要自己传 `-Dmaven.repo.local`，也不要 `install`。
- 跑测试的进程堆上限 256 MB，Maven（包括编译）512 MB，元空间都是 256 MB。练习的 `pom.xml` 在 `argLine` 里、使用者在 `MAVEN_OPTS` 里写了 `-Xmx` 时以他们的为准。内存用完时说明写出上限和代码的位置，不算超时；数据还留在内存里时换一个进程跑剩下的用例（建测试对象时用完的，见上面「不运行练习代码」那条）。用例自己启动的 `java` 要自己写 `-Xmx`。
- 编译错误固定用英文原文加中文说明，和系统语言无关，位置指到学习者该改的那个文件。空指针异常的说明写出哪个变量或方法的返回值是 `null`，判题代码不用处理。
- 多模块项目把测试放在 `tests/<模块>/src/test/java/…`，练习的根 `pom.xml` 会保留。
- `lesson.json` 的命令把 `{tests}` 写成 `--project-tests` 时运行练习自带的测试。学习者能改到它，新课不用；让学习者写测试的课用 `LearnerTests`。

Spring Boot 课：

- 一个判题类写一个 `@SpringBootTest`。Spring 会缓存应用，配置相同的测试类和用例共用同一个，整次判题只启动一次。`@DirtiesContext`、各类不同的 `properties`、`@ActiveProfiles`、`@MockitoBean` 都会让应用重新启动，能不用就不用。
- 用例之间会互相影响的数据，在 `@BeforeEach` 里清理，或给用例加 `@Transactional` 自动回滚。
- 不需要整个应用的要求直接 `new` 出来测，或用 `@WebMvcTest`、`@DataJpaTest` 这类只加载一部分的注解。
- 启动应用不计入单条用例的限时，上限 60 秒。应用启动失败时，全部要求给出同一条说明，写明缺哪个 Bean、循环依赖等真正的原因。
- 需要真实端口时用 `webEnvironment = RANDOM_PORT`，不写死 8080，连的时候写 `127.0.0.1`。只写 `RANDOM_PORT` 时监听的是所有地址，别的程序占着 `127.0.0.1` 的同一个端口时，macOS 上照样启动成功，请求却发给了那个程序。适配器给测试进程设了 `SERVER_ADDRESS=127.0.0.1`，判题不用再写；学习者会直接用 `mvn test` 运行的测试要写 `properties = "server.address=127.0.0.1"`。
- 判题自己启动别的进程、先选好端口时，用 `Grade.confirmServer` 确认连上的是它。
