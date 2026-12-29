# 全栈 Agent 工程师教程

一套由浅入深的中文图文课程：13 个阶段加 1 组按需补课，共 204 节，从流式 Agent 界面、Node.js、Python、Agent 与 RAG，到部署交付、Rust、Java、Go 和企业智能运营工作台。

每节课都有课文和一份可以在本地运行的代码：你在自己的电脑上改起始代码，用一条命令判题，判题会逐条告诉你哪条要求还没满足。示例默认连接仓库自带的模拟模型，不需要任何密钥。

- 在线阅读：https://huang-hee.github.io/my-learning-lessons/
- 课程安排：[课程大纲](docs/02-课程大纲.md)；范围与验收：[需求文档](docs/01-需求文档.md)

已上线的课程在 [课程总表](curriculum/curriculum.json) 里标为 `published`，其余显示「编写中」。

## 环境要求

| 工具 | 版本 | 用在哪里 |
| --- | --- | --- |
| Node.js | 见 `package.json` 的 `engines.node`（目前为 `>=24.15`）；课程都在 `.nvmrc` 写的大版本上测过，用 nvm 的运行 `nvm use` | 所有课程、课程命令、本地站点 |
| pnpm | 见 `package.json` 的 `packageManager`（目前为 `pnpm@12.29.0`） | 安装依赖、运行命令 |
| Python | 见各 Python 课程 `pyproject.toml` 的 `requires-python`（目前为 `>=3.12`） | Python 课程及第 12 阶段工作台的知识服务 |
| uv | 当前稳定版 | 只有 Python 课程需要，用来管理课程的虚拟环境 |
| Rust 与 Cargo | 当前稳定版（课程使用 Rust Edition 2024），用 [rustup](https://www.rust-lang.org/tools/install) 安装 | 第 8 阶段 Rust 与 Tauri、Rust 版 Agent 服务、第 12 阶段网关、策略边车和桌面核对窗口 |
| Go | 1.23 或更高 | 第 10 阶段 Go 课程、第 12 阶段工作台和任务执行器练习 |
| JDK 与 Maven | JDK 21 或更高，使用 mvn 构建 | 第 9 阶段 Java 课程和第 12 阶段企业连接器 |
| PostgreSQL | 16 或更高 | 只有用到数据库的课程需要（第 2 阶段 2.9 起），三种来源任选其一，见下 |
| Redis | 7.2 或更高 | 只有用到 Redis 的课程需要（第 2 阶段 2.12 起），三种来源任选其一，见下 |

装好后运行 `pnpm lesson doctor` 检查：缺哪个工具、版本太低，都会给出官方安装链接。只缺某门语言的工具时，不影响其他语言的课程。Python 课实际用的是 uv 按课程要求选出的 Python，本机自带的 `python3` 版本低也没关系，没有合适的版本时 uv 会自动下载。

PostgreSQL 和 Redis 不用自己建库、不用启动服务，判题和示例会自己找一个来用，依次是：

1. 环境变量 `TEST_DATABASE_URL` / `TEST_REDIS_URL` 给的地址：PostgreSQL 每次新建一个随机名字的库、用完删掉（这个用户要有建库权限）；Redis 每次占用一个空的编号库、用完清空。
2. 本机装好的程序：在临时目录另起一个只给自己用的实例，只监听 `127.0.0.1` 的随机端口，不碰你已有的服务和数据。Homebrew 装的 `postgresql@18`、Debian/Ubuntu 的 `/usr/lib/postgresql/<版本>/bin`、Windows 的 `C:\Program Files\PostgreSQL\<版本>\bin` 不在 PATH 上也能找到。
3. 正在运行的 Docker：起一个临时容器（`postgres:18-alpine`、`redis:8-alpine`），用完删除；第一次会下载镜像。

`pnpm lesson doctor` 会显示用的是哪一种和版本；都没有时，说明找过哪些地方和这三种办法。本机装了 PostgreSQL 却因为系统的共享内存起不来时（macOS 上被强制结束的 PostgreSQL 攒下了残留，或命令在 AI 编程工具的沙盒里运行），它会说明原因和安全的清理命令。

## 开始学第一节课

从 0.1「这套课程怎么用」走一遍学习流程。在终端进入仓库并安装依赖。

```bash
git clone https://github.com/huang-hee/my-learning-lessons.git
cd my-learning-lessons
pnpm install
```

运行 `pnpm dev` 后，根据终端显示的地址打开站点，点击「开始学习」。保留原终端运行站点，另开一个终端，在仓库根目录完成练习。

```bash
pnpm lesson start 0.1
pnpm lesson demo 0.1
```

按课文修改 `workspace/0.1` 里的代码，再判题。

```bash
pnpm lesson test 0.1
```

想体验有页面的示例，可以运行 `pnpm lesson demo 1.7` 查看「最小流式对话页」。打开命令输出的地址，在原终端按 Ctrl+C 结束示例。

- 你的代码在 `workspace/<编号>`，这个目录不进版本库，更新课程不会和你的代码冲突。
- 判题没通过时，先列出没满足的要求，再给出期望值与实际值；代码一运行就报错时先给出错误和位置；分步完成的课程（如 2.19）先给各步进度，只展开第一个没完成的步骤。加 `--verbose` 能看到全部要求和堆栈。
- 判题没通过时，最后一行是 pnpm 的 `[ELIFECYCLE] Command failed with exit code 1.`：这是课程命令以退出码 1 结束时 pnpm 附带的提示，不是程序崩溃，看它上面的判题结论即可。
- 想从头再来：`pnpm lesson reset 1.7`，原来的代码会先备份到 `workspace/.backup`。
- TypeScript 课在 `workspace/<编号>` 里不用安装依赖，也不要运行 `npm install`、`pnpm install`，依赖已经从课程目录链接过来；运行脚本和工具用 `npm run …`、`npx …`，不用 `pnpm …`（它会先重装一遍，弄乱课程的依赖）。不小心装了，`pnpm lesson doctor <编号>` 会告诉你怎么恢复。
- 编辑器里直接打开 `workspace/<编号>` 即可。TypeScript 课已经链接好依赖和 tsconfig。Python 课通常选课程目录的 `.venv`，具体解释器路径见 `start` 的提示。3.2 和 3.18 的练习本身是独立项目，编辑器用 `workspace/<编号>/.venv` 里的解释器。按课文在练习目录同步依赖后，这个环境才会生成。`start` 会保留已有的自选配置，需要切换时可按提示手动选择。3.2 的判题和示例使用课程环境。3.18 的契约测试会启动被测项目，参考服务与练习服务各用自己的环境。
- Rust 练习保留自己的 `Cargo.toml` 和 `Cargo.lock`。在仓库根运行 `pnpm lesson test <编号>` 判题，或进入练习项目按课文用 `cargo run --locked` 运行程序。首次运行可能需要下载并编译依赖。8.18～8.20 和 12.22 的判题在命令行验证 Rust 核心逻辑，启动 Tauri 窗口和打包按课文安装[本机依赖](https://v2.tauri.app/start/prerequisites/)。

## 课程命令

在仓库根目录运行，编号可以写成 `1.7`、`1-7` 或目录名 `1-7-minimal-chat`。编号写错时提示相近的编号和已上线的节数，已上线课程的完整列表见线上[学习路线](https://huang-hee.github.io/my-learning-lessons/roadmap/)。

| 命令 | 作用 |
| --- | --- |
| `pnpm lesson doctor [编号]` | 检查工具链和课程要用的 PostgreSQL、Redis；不写编号时检查所有已上线课程用到的工具，PostgreSQL、Redis 没有时只提醒哪一节要用 |
| `pnpm lesson start <编号>` | 把起始代码复制到 `workspace/<编号>` 并准备编辑器环境；已经开始过的不覆盖你的代码，只补齐缺的编辑器环境 |
| `pnpm lesson demo <编号>` | 运行参考答案的示例；`--mine` 运行自己的代码；`--port <端口>` 在默认端口被占用时换一个 |
| `pnpm lesson test <编号>` | 判题自己的代码；`--verbose` 显示堆栈和测试工具的原始输出 |
| `pnpm lesson reset <编号>` | 把自己的代码备份到 `workspace/.backup`，再恢复成起始代码；备份用来对照或复制回去，不能直接在那里运行 |

退出码：

| 退出码 | 含义 |
| --- | --- |
| 0 | 全部通过 |
| 1 | 你的代码有问题：有要求没满足，或者代码一运行就报错（判题输出里会说明，并附上代码自己的输出） |
| 2 | 命令或编号写错，或者还没有 `start` |
| 3 | 环境问题：缺工具或版本不够、依赖没装、端口被占用、目录没有权限 |
| 4 | 判题超时，比如死循环（测试已经全部跑完、只是进程没退出时，按测试结果判） |

完整说明见 [packages/lesson-cli/README.md](packages/lesson-cli/README.md)。

## 运行第 12 阶段的企业智能运营工作台

在仓库根目录安装依赖后，运行下面的命令。首次启动需要用 Cargo 编译网关与策略边车，用 Go 构建任务执行器，用 Maven 打包 Java 企业连接器。

```bash
node projects/stage12/dev.mjs
```

打开终端显示的工作台链接，从「知识库」导入一份差旅制度，询问上海住宿上限，查看引用原文。给笔记改个标题，再提交审批、回放结果。也可以从「任务中心」提交工单计划，批准后查看每次执行，核对重试有没有重复创建工单。从「企业连接器」选择已完成的工单，模拟企业审批回调。把投递模式设为「持续失败」，对照企业和工作台两边的状态，再重放回执。模型、工单系统和企业审批系统均为本地模拟，本次启动的凭据和数据仅供练习。

在「切换空间」查看当前身份可使用的租户和个人工作区。在 Web 工作台发布 Agent 的指令和可用工具，再发起新运行。回退到已有版本后，回放仍显示原运行实际使用的版本。

进入「同步与演练」，拉取已送达的审批回执，模拟断网写一份核对备注，恢复联网后再同步。要在浏览器与桌面之间复现版本冲突，从一开始就用 `node projects/stage12/dev.mjs --desktop` 启动。详见[工作台运行说明](projects/stage12/README.md)。

## 模拟模型与真实模型

需要模型的示例（如 1.7）由 `pnpm lesson demo` 自动启动模拟模型，结束时自动关闭。也可以单独启动：

```bash
pnpm mock-llm                 # 默认端口 4010；换端口：pnpm mock-llm --port 4011 或 MOCK_LLM_PORT=4011
```

模拟模型兼容 OpenAI Chat Completions 接口，地址为 `http://127.0.0.1:4010/v1`。在问题里写 `[[scenario:名称]]` 可以模拟慢速回复、中途断流、服务端报错等情况，启动时会列出全部场景。

想换成真实模型，运行示例前设置环境变量 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`；去掉 `LLM_BASE_URL` 就切回模拟模型。密钥只放在环境变量里，不要写进仓库。全部环境变量、默认值和说明见 [.env.example](.env.example)。

## 维护命令

| 命令 | 作用 |
| --- | --- |
| `pnpm new:lesson <编号> --template <node-ts\|react\|python\|rust\|java\|go>` | 按总表生成 `lesson.json`、配置、起始代码、参考答案和判题测试。已有课程目录会保留。选用 TypeScript 或 React 模板后，在仓库根目录运行 `pnpm install`。 |
| `pnpm dev` | 生成图片后启动本地站点 |
| `pnpm build` | 生成图片并构建站点到 `site/doc_build`。生成图片只转换内容变了的 PNG（按内容哈希判断，同时转换 4 张），删掉的图对应的输出一并清掉 |
| `pnpm preview` | 按线上路径前缀 `/my-learning-lessons/` 在本地预览构建结果 |
| `pnpm lint [路径…] [--fix] [--jobs <数>]` | ESLint 检查（带类型信息）。分批运行：根目录文件一批，site、packages、scripts、projects 等顶层目录各一批，课程按 tsconfig 的份数凑批（React 课通常一节一批），`correct/` 下的其他正确写法叠到参考答案上另外成批并加查类型，每批一个独立进程、跑完释放内存，默认同时 2 批，峰值内存不随课程数上涨。新加的目录和课程自动纳入；有错误、某一批进程没能正常结束、有文件没被任何一批检查到，都判为失败。写了路径只检查这些目录或文件；不在 git 仓库里时改为遍历目录，跳过 `.gitignore` 里列的目录 |
| `pnpm lint:py` | 仓库里所有 Python 项目（带 pyproject.toml 的目录）的 ruff 检查和格式检查，`pyproject.toml` 里写了 `[tool.mypy]` 的再跑 mypy 类型检查；工具版本来自各项目的锁文件；加 `--fix` 自动修复格式和部分规范问题 |
| `pnpm format` | Prettier 格式化代码与配置文件（Markdown 不在格式化范围内） |
| `pnpm format:check` | 只检查格式、不改文件，CI 里运行 |
| `pnpm typecheck` | 各工作区包的 TypeScript 类型检查。站点只要求图片尺寸清单存在，不存在时写入空清单，不转换图片 |
| `pnpm test` | 各工作区包的单测 |
| `pnpm check:content` | 内容检查：课程总表结构与大纲一致；`lesson.json` 与总表一致；课文与课程目录一一对应；课文里没有未引用源文件的代码块；引用的源文件、区域和行号都存在；课文小节顺序；已上线课程的课文里没有 TODO、待补充之类的占位标记；自测题选项（单选题里正确项是唯一最长一项的超过一半、正确答案集中在同一位置超过六成、answer 超出选项范围、选项重复、缺解释，都判失败；少于 4 道单选题不判长度、少于 5 道不判位置）；课程先后（正文、自测题、提示框标题、图的 alt 和图注里写成「X.Y 讲过 / 学过 / 演示过」等的课，必须编号在本节前面或列进前置课程；R 组按需补课，主线课要列进前置课程才能这样写；「后面 X.Y 会讲」不算）。总表里有已上线的课程时，缺课文、缺课程目录都判为失败。内容下限：正文和「原理」的长度、小节数、配图、例子、步数、常见错误、自测题达到 [编写规范](docs/05-课程编写规范.md) 里的数字，分步条数与 `lesson.json` 一致，配图尺寸和源文件齐全、不重复使用；`scripts/check-content/depth-exemptions.json` 里登记的课只警告，达标后要从清单里删掉。`node scripts/check-content/src/depth-report.ts` 输出每节课差多少 |
| `pnpm check:size` | 发布体积：单课图片不超过 2 MB、构建产物不超过 800 MB。要在 `pnpm build` 之后运行，产物不存在时判为失败 |
| `pnpm check:links` | 站内链接：构建产物里每个站内链接、图片和脚本地址都能找到对应文件，锚点在目标页存在；按 GitHub Pages 的规则判断（`/x/` 找 `x/index.html`，`/x` 找 `x`、`x.html` 或 `x/index.html`）。要在 `pnpm build` 之后运行，产物不存在时判为失败 |
| `pnpm check:lessons` | 对所有已上线课程判题：起始代码必须有要求没满足、参考答案必须通过且进程按时退出，用例名一致且不重名；`lesson.json` 写了 `steps` 的课程，再核对课文每一步满足的要求条数，快照里课文没引用的文件必须与参考答案或起始代码逐字节相同；实战课（总表里 `kind` 为 `project`，课文不给完整代码）再放宽到文件名在课文正文的行内代码里提到过也可以，其余照样报错。再验证判题分得出对错：要改的函数全部换成空实现、或者起始代码原样不动，满足的要求不能超过一半；`wrong/cases.json` 里的每份错误实现，声明的要求必须判为不满足（写法见 [编写规范](docs/05-课程编写规范.md)）。`scripts/check-lessons/judge-exemptions.json` 里登记的课只警告，达标后要从清单里删掉。加 `--lesson <编号>`（如 `--lesson 3.8,3.9`）只检查这几节；加 `--jobs <数>` 调整并行的课程数，默认 2；加 `--shard <第几片>/<总片数>`（如 `--shard 2/3`）只检查其中一片，已上线的课程按总表顺序轮流分片，各片合起来恰好是全部课程，CI 分片并行；加 `--level base` 或 `--level strength` 只检查一档：base 是起始代码、参考答案、分步快照和空实现，strength 是错误实现、其他正确写法和 `smoke` 声明的演示自检，不加时两档都检查。输出末尾列出耗时最长的 5 节，用来判断要不要加片 |
| `pnpm secrets:scan` | 扫描会被提交的文件和全部提交记录里的密钥；确实是故意写的假值时，在同一行加注释 `secrets-scan: allow`；加不了注释的文件（如 JSON），以及提交记录里已作废或误报的，按输出给出的条目写进 `.secrets-scan-allowlist`，每条写明原因 |
| `pnpm mock-llm` | 启动模拟模型服务 |
| `pnpm contract --target <目录>` | 按被测目录里的 `agent-core.json` 启动 Agent 服务，跑契约测试，如 `pnpm contract --target projects/agent-core/node`；加 `--junit <文件>` 输出 JUnit 报告 |
| `pnpm --filter @mll/agent-core-contract-tests self-check` | 检查契约测试自己：在参考实现的副本里逐个植入错误，确认对应的用例会失败；加 `--target node` 只用 Node 版 |

推送到 `main` 和拉取请求会触发持续集成（`.github/workflows/ci.yml`）：代码检查、单测、内容检查、判题检查、契约测试、站点构建和体积检查；推送到 `main` 且通过后发布站点。判题检查的 strength 档单独成一个任务，没过时运行显示失败，但不挡发布。另外每周定时跑一遍，只检查不发布。

Rust 版 Agent 服务首次构建需要本机 C 编译器来编译随依赖提供的 SQLite。本地验证时先编译服务，再跑 Rust 单测和共用的 HTTP 契约测试。

```bash
cargo build --locked --manifest-path projects/agent-core/rust/Cargo.toml
cargo test --locked --manifest-path projects/agent-core/rust/Cargo.toml
pnpm contract --target projects/agent-core/rust
```

## 目录说明

```
curriculum/curriculum.json   课程总表：阶段、里程碑、全部课程的编号、目录名、标题、说明、状态
site/                        教程站点（Rspress）；课文在 site/docs/<阶段>/<课程>/
lessons/<阶段>/<课程>/        一节课的代码：lesson.json、starter/、solution/、tests/
workspace/<编号>/            你写代码的地方，不进版本库
packages/curriculum/         课程总表的类型、JSON Schema、加载与校验
packages/lesson-cli/         课程命令（pnpm lesson）
packages/mock-llm/           模拟模型服务
packages/lesson-kit/         课程判题和示例共用的工具：判类型、假的 Agent 服务、示例页后端、临时的 PostgreSQL 和 Redis
packages/lesson-kit-py/      Python 课程判题共用的工具：pytest 插件、三段式说明与断言、临时服务、子进程
projects/agent-core/         Agent 服务规格、契约测试、Node、Python 和 Rust 参考实现
projects/realtime-gateway/   实时网关规格、契约测试和 Node 参考实现
projects/edge-gateway/rust/  面向工作台的 Rust 网关
projects/edge-policy-rust/   策略边车与 Webhook 校验
projects/stage12/            企业智能运营工作台的 React 主应用、Node BFF、Python 知识服务、Go 执行器、Java 企业连接器、Tauri 桌面端与发布演练
packages/contracts/          第 12 阶段共享的 API、事件与错误契约
packages/studio-contracts/   第 13 阶段「智能体工作台」的契约：JSON Schema、五种语言的类型、共用样例、内部接口
scripts/                     仓库级检查：内容、体积、判题、密钥、Python 规范；分批运行 ESLint（scripts/lint）；新课骨架（scripts/new-lesson）
docs/                        需求文档、课程大纲、技术方案、测试方案、课程编写规范
```

## 课程总表

`curriculum/curriculum.json` 是课程信息的唯一来源，数组顺序就是学习顺序。

- 阶段目录名为 `stage-<编号>`，补课组为 `remedial`。
- 课程目录名（`slug`）为「编号（点换成连字符，小写）+ 英文短名」，如 `1-7-minimal-chat`、`r-1-narrowing-generics`。
- 课程状态：`published` 已上线，`writing` 编写中。

修改总表后运行 `pnpm check:content`。总表的结构定义在 `packages/curriculum/src/schema.ts`，改了定义要运行 `pnpm --filter @mll/curriculum generate:schema` 重新生成 `schema/curriculum.schema.json`。

工作区内的其他包这样使用：

```ts
import { validateCurriculum, type Curriculum } from '@mll/curriculum'; // 不依赖 Node API，浏览器可用
import { loadCurriculum } from '@mll/curriculum/node'; // 读取并校验仓库里的总表
```

## 开发约定

- TypeScript 开启严格模式，不用 `any`；确有必要时写明原因。
- Python 写完整的类型标注，用 ruff 检查和格式化，写了 `[tool.mypy]` 的项目用 mypy 的 strict 模式检查类型（`pnpm lint:py`）。
- 站点样式只用设计变量（`site/theme/styles/tokens.css`），不写死颜色。
- 工作区包直接以 `.ts` 源码对外，由 Node 的类型剥离运行：导入写 `.ts` 扩展名，只用可擦除的语法（不用 `enum`、参数属性、`namespace`）。
- 注释用中文，只解释为什么。
- 文档和注释不写查证日期、执行日期、工具版本流水账。
- 依赖锁定精确版本；多个包共用的依赖写在 `pnpm-workspace.yaml` 的 `catalog` 里，包内用 `catalog:` 引用。
- 提交信息用中文，前缀沿用 `feat` / `fix` / `docs` / `chore`。

## 许可证

| 内容 | 许可证 |
| --- | --- |
| 代码：仓库里的全部源代码、脚本和配置，包括课文里引用和展示的代码 | [MIT](LICENSE) |
| 课文和图片：`site/docs/` 下的课文与配图、`docs/` 下的文档、`curriculum/` 里的课程说明 | [CC BY 4.0](LICENSE-CC-BY-4.0) |

转载或改编课文和图片时，注明出处（全栈 Agent 工程师教程，huanghe）、附上原文链接和许可证链接，并说明是否改动过。

站点用到的第三方字体和图标不在上面的范围内，各自的许可证见 `site/docs/public/third-party-notices.txt`，随站点一起发布。
