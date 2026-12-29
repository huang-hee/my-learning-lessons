# 内核样例

一份样例是一份计划加一串事件，每个事件后面写着它应当引出的命令。写法由 `fixture.schema.json` 规定，一条命令写成它要外壳写下的那个事件的 `type` 和 `data`，外壳补上 `seq`、`run_id`、`at`。

`Lk` 目录对应 `engine.kernel` 的第 k 级，第 k 级的实现要通过 `L1`～`Lk` 的全部样例。所以低级别的样例只用这一级和更低各级认识的节点类型、处理的事件，并且放到更高的级别上结果不变：`L1`、`L2` 里不送 `node.started`、`timer.fired`、`run.cancel_requested`，`node.failed` 一律不重试，节点的 `retry.max` 都是 0、`onError` 都是 `fail`。

## 命令的先后

比对时先后也要对：

- 每一步把计划的 `nodes` 从头到尾走一遍，遇到入边都有了结论、自己还没有结论的节点就处理：至少一条走到就派发，全都没走到就跳过。
- 引擎自己算的节点（`core/compose`、`core/branch`）派发之后当场完成，`node.scheduled` 和 `node.completed` 挨着，再看下一个节点。它引出的后继层级更高，在 `nodes` 里排在它后面，所以走一遍就够。
- 走的途中有节点失败，这一步剩下的节点不再处理，照失败即停收尾：在途的节点按派发的先后取消，最后是 `run.failed`。

## 失败之后怎么办

重试、从 `error` 出口走、失败即停，三种去向在同一处判断，由内核导出的 `RetryDecision` 给出三样：`will_retry`、`retry_at`、`port`。

- 外壳自己写的 `node.failed`（执行器报的失败、交回的产出超限、子运行起不来或者以失败收场）先调它，把三样原样写进事件，再送进 `Decide`。外壳不看节点的 `policy`：否则换上还不认 `error` 出口的内核，日志里会写着从 `error` 出口走，运行却失败即停。内核自己判的失败用同一个函数。
- `error` 出口从第 3 级起。第 1、2 级的 `RetryDecision` 恒返回不重试、没有出口，`Decide` 把 `onError` 一律当 `fail`；第 3 级起，不重试并且 `onError` 是 `route` 时出口是 `error`。这是换一级就变的行为，所以 `L1`、`L2` 的样例里没有 `onError: "route"`。

## 比对时要留意的

- `node.scheduled` 的 `input` 是节点的 `inputs` 求出的对象，没有输入的节点是 `{}`。取不到值时没有 `input`；分支的条件算不出来时，`inputs` 已经求出来了，`input` 照写。
- `error.message` 是给人看的文字，不比内容，只要求不是空的。`error.code`、`node`、`will_retry`、`port` 要对。
- 节点失败引起的 `run.failed`，`error.code` 是 `node_failed`，`error.node` 是那个节点。流程的 `outputs` 取不到值时是 `binding_failed`，没有 `node`。
- 计划没有写 `outputs` 时，`run.completed` 的 `outputs` 是 `{}`。
