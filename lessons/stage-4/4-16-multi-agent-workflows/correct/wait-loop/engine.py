"""最小的图执行器：上游齐了就开始，分支没走到就跳过，等人确认时停下。"""

# region imports
import asyncio
import json
import logging
from collections.abc import Mapping
from typing import Literal

from graph import (
    Emit,
    Event,
    Graph,
    Node,
    NodeError,
    NodeType,
    Problem,
    Run,
    Values,
    Workflow,
    begin,
    check_graph,
    digest_of,
    edges_into,
    publish,
    stop,
    write_nodes,
)

logger = logging.getLogger(__name__)
# endregion imports


# region execute-node
async def execute_node(run: Run, node: Node, node_type: NodeType, emit: Emit) -> None:
    """执行一个已经发过 node.started 的节点，直到有结果。失败记在节点上，不往外抛。"""
    node_id, state = node["id"], run.nodes[node["id"]]
    key = f"{run.root_id}:{node_id}"  # 重试出来的运行也用同一个键，对方认得出是同一件事
    assert node_type.run, f"{node_id} 要等人决定，不能执行"
    while True:
        again = False
        try:
            async with asyncio.timeout(node_type.seconds):
                outputs = await node_type.run(node["params"], state.inputs, key)
            check_outputs(outputs, node, node_type)
        except NodeError as error:
            problem = Problem(code=error.code, message=str(error))
        except Exception as error:
            if node_type.effect == "write":
                problem = Problem(code="uncertain_write", message="发出去了，没有收到正常的回应")
            elif isinstance(error, OSError):  # 超时、断线
                problem = Problem(code="unavailable", message=str(error) or "没有按时回应")
                again = state.attempts < node_type.attempts
            else:
                logger.exception("节点 %s 的代码出错", node_id)
                problem = Problem(code="internal_error", message="节点的代码出错，详情见日志")
        else:
            publish(run, emit, "node.completed", node_id=node_id, outputs=outputs)
            return
        if not again:
            publish(run, emit, "node.failed", node_id=node_id, error=problem)
            return
        publish(run, emit, "node.retrying", node_id=node_id, error=problem)
        attempt = state.attempts + 1
        publish(run, emit, "node.started", node_id=node_id, inputs=state.inputs, attempt=attempt)


# endregion execute-node


# region check-outputs
def check_outputs(outputs: Values, node: Node, node_type: NodeType) -> None:
    """节点送出的端口要和登记的一致，内容要能写成 JSON。不一致时下游会悄悄跳过，所以要报错。"""
    ports = node_type.outputs(node["params"])
    sent = tuple(outputs) if isinstance(outputs, dict) else None
    if node_type.exclusive:
        right = sent is not None and len(sent) == 1 and sent[0] in ports
    else:
        right = sent is not None and set(sent) == set(ports)
    if not right:
        raise ValueError(f"{node['id']} 登记的输出端口是 {ports}，送出的是 {sent}")
    json.dumps(outputs, allow_nan=False)


# endregion check-outputs


# region read-inputs
def read_inputs(
    run: Run, graph: Graph, node: Node, node_type: NodeType
) -> Values | Literal["wait", "skip"]:
    """上游还没结束就 wait；有个端口一份数据也等不到就 skip；否则返回各端口的数据。"""
    if not node_type.inputs:
        return run.input
    inputs: Values = {}
    for port in node_type.inputs:
        edges = edges_into(graph, node["id"], port.id)
        sources = [run.nodes[edge["source"]] for edge in edges]
        if any(source.status not in ("completed", "skipped") for source in sources):
            return "wait"
        values = [
            source.outputs[edge["sourceHandle"]]
            for source, edge in zip(sources, edges, strict=True)
            if edge["sourceHandle"] in source.outputs
        ]
        if edges and not values:
            return "skip"
        if values:
            inputs[port.id] = values if port.many else values[0]
    return inputs


# endregion read-inputs


# region advance
async def advance(
    run: Run, workflow: Workflow, types: Mapping[str, NodeType], emit: Emit
) -> dict[str, Values]:
    graph, asking = workflow.graph, dict[str, Values]()
    tasks: set[asyncio.Task[None]] = set()

    def look() -> bool:
        """看一遍所有节点，有节点被跳过就返回 True，要再看一遍。"""
        changed = False
        for node in graph["nodes"]:
            id_, node_type = node["id"], types[node["kind"]]
            if run.nodes[id_].status != "pending" or id_ in asking:
                continue
            inputs = read_inputs(run, graph, node, node_type)
            if inputs == "skip":
                publish(run, emit, "node.skipped", node_id=id_)
                changed = True
            elif inputs != "wait" and node_type.run is None:
                asking[id_] = inputs
            elif inputs != "wait":
                publish(run, emit, "node.started", node_id=id_, inputs=inputs, attempt=1)
                tasks.add(asyncio.create_task(execute_node(run, node, node_type, emit)))
        return changed

    try:
        while True:
            if not any(state.status == "failed" for state in run.nodes.values()):
                while look():
                    pass
            if not tasks:
                return asking
            done, tasks = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


# endregion advance


# region finish
def finish(run: Run, workflow: Workflow, asking: dict[str, Values], emit: Emit) -> None:
    """没有节点在执行了，看看停在哪里。"""
    failed = next((node.error for node in run.nodes.values() if node.status == "failed"), None)
    if failed:
        publish(run, emit, "run.failed", error=failed)
        return
    for node_id, inputs in asking.items():
        publish(run, emit, "node.approval_required", node_id=node_id, inputs=inputs)
    if run.status == "waiting_approval":
        return

    left = [id_ for id_, node in run.nodes.items() if node.status == "pending"]
    if left:
        problem = Problem(code="internal_error", message=f"一直没有轮到：{'、'.join(left)}")
        publish(run, emit, "run.failed", error=problem)
        return
    sources = {edge["source"] for edge in workflow.graph["edges"]}
    output = {
        node_id: node.outputs
        for node_id, node in run.nodes.items()
        if node_id not in sources and node.status == "completed"
    }
    publish(run, emit, "run.completed", output=output)


# endregion finish


# region outbox
class NotSaved(Exception):
    """终态没有存下来，库里还停在 running。"""


class Outbox:
    """交出事件。有一个存不下来，后面的都不再交，等 run_graph 收尾。"""

    def __init__(self, emit: Emit) -> None:
        self.emit = emit
        self.broken = False
        self.results: list[Event] = []

    def __call__(self, event: Event) -> None:
        try:
            if self.broken:
                raise NotSaved("前面的事件没有存下来")
            self.emit(event)
        except Exception:
            self.broken = True
            if event["type"] in ("node.completed", "node.failed"):
                self.results.append(event)  # 事情已经做了，收尾时补上，不然就白做了
            raise

    def close(self, run: Run, error: Problem | None, writes: set[str]) -> None:
        """中断之后收尾：补上节点的结果，再改成终态。"""
        try:
            for event in self.results:
                publish(run, self.emit, event["type"], **event["data"])
            stop(run, self.emit, error, writes)
        except Exception as problem:
            raise NotSaved("终态没有存下来，恢复之后请调用 recover") from problem


# endregion outbox


# region run-graph
async def run_graph(run: Run, workflow: Workflow, types: Mapping[str, NodeType], emit: Emit) -> Run:
    """跑到不能再往前为止。有了决定之后再调用一次，就是接着跑。

    终态存不下来时抛 NotSaved，等数据库恢复之后，对这次运行调用 recover。
    """
    if (run.workflow_id, run.workflow_version) != (workflow.id, workflow.version):
        raise ValueError(f"这次运行绑定的是第 {run.workflow_version} 版定义")
    if digest_of(workflow.graph) != workflow.digest:
        raise ValueError("定义在发布之后被改过，请发布新的一版")
    if problems := check_graph(workflow.graph, types):
        raise ValueError("；".join(problems))
    if run.status not in ("queued", "running"):
        return run

    if any(node.status == "running" for node in run.nodes.values()):
        raise ValueError("它正在执行，或者上一次没有收尾。没有收尾的先调用 recover")

    outbox, writes = Outbox(emit), write_nodes(workflow, types)
    try:
        begin(run, outbox)
        asking = await advance(run, workflow, types, outbox)
        finish(run, workflow, asking, outbox)
    except asyncio.CancelledError:
        try:
            outbox.close(run, None, writes)
        except NotSaved:
            logger.exception("运行 %s 的取消没有存下来", run.id)
        raise
    except Exception:
        logger.exception("运行 %s 中断", run.id)
        message = "执行中断，详情见日志"
        outbox.close(run, {"code": "internal_error", "message": message}, writes)
    return run


# endregion run-graph
