# 企业智能运营工作台 G4 走查

[课程分组与依赖](batch12-design.md) · [启动工作台](../projects/stage12/README.md) · [Go 执行器](../projects/stage12/task-runner/README.md) · [联调与故障测试](../projects/stage12/workbench-tests.md)

## 课程与练习

从每节课的起始代码开始，按正文分步实现。表中记录判题器累计通过的要求数。

| 课程 | 起始代码 | 中间步骤 | 参考答案 | 核对重点 |
| --- | ---: | ---: | ---: | --- |
| 12.16 任务模型、队列与幂等 | 0 | 3 → 6 | 8/8 | 相同计划重放返回同一任务，队列只接收一次。同键改内容会被拒绝 |
| 12.17 Worker、取消、重试与死信 | 0 | 3 → 6 | 8/8 | 等待重试时释放并发名额，取消后不再领取，连续失败有上限 |
| 12.18 BFF 调用与可观测执行 | 0 | 3 → 6 | 8/8 | Node BFF 重复派发时，Go 先返回 201，再返回 200。按事件游标续读，核对执行归属与追踪编号 |

在桌面浅色、手机窄屏浅色、桌面深色下分别检查三页的前后导航、35 个代码块、3 张配图和 18 道自测题。每张图点开后按 Esc 退出，每题先选错看反馈，再重做并核对正确解释。从 12.15 进入 12.16，读到 12.18 后回首页，「继续学习」应能回到 12.18。

## 一张工单有几次执行

在[桌面原型](https://www.figma.com/proto/2vs8SCIKKdIcJwWpokle6u?node-id=127-4189&starting-point-node-id=127%3A4189)或[手机原型](https://www.figma.com/proto/2vs8SCIKKdIcJwWpokle6u?node-id=127-4492&starting-point-node-id=127%3A4492)查看交互。启动本地工作台，进入「任务中心」，用「上海住宿超标复核」分别新建计划。每晚 680 元，超过示例标准 30 元。先核对说明再决定是否派发。

| 操作 | 应看到的结果 |
| --- | --- |
| 正常派发 | [待审批](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-5636)时只有计划。批准并派发后，一次执行、一次尝试、一张工单。凭据中的说明与审批时一致 |
| 首次超时 | [桌面执行记录](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=125-4179)和[手机执行记录](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=125-4256)中，第一次超时，第二次成功。两次尝试都在执行 1 下，列表与详情均显示已完成 |
| 持续失败 | 第三次失败后[进入死信](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-8344)，自动重试停止。「重新执行」模拟下游恢复，执行 2 成功。展开[原执行](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-8735)仍有三次失败，任务编号保持不变 |
| 拒绝或取消 | 拒绝计划、审批前取消都没有执行记录。选择「慢任务」，等执行器领取后再确认取消，保留已取消的尝试。三种情况都没有工单 |
| 核对历史 | [历史回放](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-9334)按时间列出人工审批、自动尝试和最终结果。打开[追踪详情](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-10115)，用追踪 ID 关联各服务，再用任务 ID、执行 ID 和尝试次数定位失败 |

## 断线与权限

- [列表加载失败](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-5028)时重新加载。若服务已收到计划、浏览器却没有收到响应，使用[重试提交](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-7435)复用原请求的幂等键。只应有一份计划，批准后只生成一张工单。
- 用同一身份的[只读权限](https://www.figma.com/design/2vs8SCIKKdIcJwWpokle6u?node-id=127-5072)查看任务、回放和追踪。不能新建、批准、取消或重新执行。换租户或主体时，不能查到原任务。

GitHub Pages 发布课程。工作台在本机启动，模型和下游工单服务使用模拟数据。Rust Edge 校验身份，Node BFF 核对工作区并等待 Agent 工具授权，Go 执行器用两个 worker 消费队列，把执行历史和本地工单写进同一个快照。快照仅供单进程写入。保留数据重启服务可恢复未完成任务，停止整套演示会清理临时数据。
