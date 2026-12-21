# 企业智能运营工作台 G3 走查

[课程分组与依赖](batch12-design.md) · [启动工作台](../projects/stage12/README.md) · [知识服务](../projects/stage12/knowledge/README.md) · [联调与故障测试](../projects/stage12/workbench-tests.md)

## 课程与练习

每行从起始代码开始，按课文练习步骤列出判题器累计通过的要求数。12.14 的起始代码对任何回答都返回 `None`，恰好满足「拒答时不生成计划」这一条。

| 课程 | 起始代码 | 中间步骤 | 参考答案 | 核对重点 |
| --- | ---: | ---: | ---: | --- |
| 12.12 文档摄取流水线 | 0 | 2 → 5 | 8/8 | 把正文、片段和生效指针放在同一事务，导入失败保留旧版 |
| 12.13 检索、引用与拒答 | 0 | 4 → 6 | 8/8 | 按排名选证据，同一金额也要回到正确版本和原文区间 |
| 12.14 Agent 计划与工具调用 | 1 | 2 → 4 → 7 | 8/8 | 修改标题后重建计划，两次批准重叠也只保存一次 |
| 12.15 RAG 评测与回归门禁 | 0 | 3 → 6 | 8/8 | 分开统计命中、正确拒答与误拒答，区分指标退化和配置错误 |

桌面浅色、手机窄屏浅色、桌面深色分别核对四节课的前后导航、38 个代码块、4 张图和 24 道自测题。每张图都能放大并按 Esc 退出，每道题先检查错误反馈，再重做并核对正确解释。

## 当前制度和历史笔记能否对上

从[桌面会话](https://www.figma.com/proto/2vs8SCIKKdIcJwWpokle6u?node-id=82-2922&starting-point-node-id=82%3A2922)或[手机会话](https://www.figma.com/proto/2vs8SCIKKdIcJwWpokle6u?node-id=82-3905&starting-point-node-id=82%3A3905)打开「知识库」。在本地工作台按相同步骤核对原文、版本和审批结果。

| 路径 | 可观察的结果 |
| --- | --- |
| 导入差旅示例 | 「问资料」里选择「上海住宿上限」并检索。[桌面](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=114-3694)左右对照回答与依据，[手机](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=114-3823)单独打开第 4.2 条。高亮覆盖「上海住宿每晚上限 650 元。」，不包含下一句。 |
| 改问深圳租车限额 | 这份制度没有直接依据。[拒答页](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=115-5011)可重新提问或导入资料，没有生成笔记的入口。网络错误时可以保留问句并重试。 |
| 变更金额并保存 | 同名导入 700 元的新版本，检索上海住宿。将标题改为「版本二住宿核对记录」，预览计划并提交。[手机审批](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=117-5065)可先核对 v2 引用再批准。批准后能打开笔记，回放里不能再次批准。 |
| 回滚再检索 | 在[资料与版本](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=115-6026)回滚到 v1。问句保留，旧回答与生成计划入口消失。再次检索得到 650 元。回到已完成的会话，笔记仍引用 v2 的 700 元。 |
| 检查只读与失败 | Figma 单独提供[只读知识库](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=115-6617)、[导入失败](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=115-5926)和[检索失败](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=115-6298)演示起点。只读用户可以查证，不能更改资料或保存笔记。 |

## 评测与发布范围

在知识服务目录运行 `python3 evaluate.py`。固定评测集的 4 个有依据问题都在前两条候选里命中正确原文，6 个证据不足的问题都拒答，误拒答 0 次。只写「提高 50 元」不能推出当前上限，「拟调整为 700 元」不能当作现行规定。总成本 427 微元来自本地计价规则。传入 `--budget-micros 0` 会让评测以 1 退出，找不到基线文件时以 2 退出。

GitHub Pages 发布课程。工作台在本机运行，Rust Edge 转发请求，Node BFF 核对身份与工作区，Python 知识服务检索 SQLite 中的生效版本。Agent Core 通过模拟模型发起工具请求，批准后实际写入演示数据库，关闭工作台后清理临时数据。提取规则只能处理有明确原文依据的问题，复杂条款的适用条件仍需人工核对。
