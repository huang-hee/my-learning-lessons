"""图的数据模型：定义、节点登记表、运行、事件。编辑器和执行器都按这里的字段读写。"""

import copy
import hashlib
import json
import sys
import uuid
from collections.abc import Awaitable, Callable, Collection, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal, TypedDict

type Values = dict[str, Any]  # 端口编号 → 这个端口上的数据，内容要能写成 JSON


# region definition
class Node(TypedDict):
    id: str
    kind: str  # 登记表里的种类
    params: Values
    position: Values  # 画布上的位置 {x, y}。执行器不读，但要原样存着


class Edge(TypedDict):
    id: str
    source: str
    sourceHandle: str  # 从哪个输出端口
    target: str
    targetHandle: str  # 到哪个输入端口


class Graph(TypedDict):
    version: Literal[2]  # 文件格式的版本，和 5.9 导出的文件相同
    nodes: list[Node]
    edges: list[Edge]


@dataclass(frozen=True)
class Workflow:
    """发布出来的一版定义，由 release 创建。改了图就发布新的一版，旧的不动。"""

    id: str
    version: int  # 第几次发布
    graph: Graph  # 发布时复制了一份，和画布上正在改的那份无关
    digest: str = field(init=False)  # 图的摘要，运行之前核对有没有被改过

    def __post_init__(self) -> None:
        object.__setattr__(self, "graph", copy.deepcopy(self.graph))
        object.__setattr__(self, "digest", digest_of(self.graph))


# endregion definition


def digest_of(graph: Graph) -> str:
    text = json.dumps(graph, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()


# region node-type
class NodeError(Exception):
    """节点明确地失败了：再试一次也一样。"""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Port:
    id: str
    many: bool = False  # 能接多条线，收到一个列表
    required: bool = True  # 不接线就不能运行


type Handler = Callable[[Values, Values, str], Awaitable[Values]]  # (参数, 输入, 幂等键) → 输出


@dataclass(frozen=True)
class NodeType:
    inputs: tuple[Port, ...]  # 没有输入端口的是起点，收到运行的输入
    outputs: Callable[[Values], tuple[str, ...]]  # 由参数算出有哪些输出端口
    run: Handler | None  # None 表示这个节点等人决定
    params: tuple[str, ...] = ()  # 必须有的参数，空着也算没有
    check: Callable[[Values], str | None] = lambda params: None  # 参数的内容哪里不对
    exclusive: bool = False  # 分支：每次恰好从一个输出端口送出数据
    effect: Literal["read", "write"] = "read"
    seconds: float = 30
    attempts: int = 2  # 包括第一次。write 只执行一次，不看这一项


# endregion node-type


# region node-run
type RunStatus = Literal[
    "queued", "running", "waiting_approval", "completed", "failed", "cancelled"
]
type NodeStatus = Literal[
    "pending",
    "running",
    "waiting_approval",
    "completed",
    "failed",
    "skipped",  # 它所在的分支没有走到
    "cancelled",
]


class Problem(TypedDict):
    code: str
    message: str


@dataclass
class NodeRun:
    status: NodeStatus = "pending"
    attempts: int = 0  # 这次运行里执行了几次
    inputs: Values = field(default_factory=dict)
    outputs: Values = field(default_factory=dict)
    error: Problem | None = None  # 最近一次失败的原因，做成之后清空
    started_at: str | None = None
    ended_at: str | None = None
    reused: bool = False  # 沿用上一次运行的结果，这次没有执行


# endregion node-run


# region run
@dataclass
class Run:
    id: str
    workflow_id: str
    workflow_version: int  # 绑定哪一版定义，中途不换
    input: Values
    nodes: dict[str, NodeRun]
    root_id: str  # 最早那次运行的编号，没有重试过就是自己
    created_at: str
    retry_of: str | None = None  # 重试的是哪一次运行
    status: RunStatus = "queued"
    output: Values | None = None  # 没有下游的节点各自输出了什么
    error: Problem | None = None
    ended_at: str | None = None
    last_seq: int = 0


# endregion run


# region event
class Event(TypedDict):
    seq: int  # 一次运行内从 1 开始，连续递增
    run_id: str
    type: str
    at: str  # UTC 时间，以 Z 结尾
    data: Values


type Emit = Callable[[Event], None]


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def publish(run: Run, emit: Emit, type_: str, **data: Any) -> None:
    """运行的状态只从这里改：先按事件改好，再把事件交出去。存不下来就改回去。"""
    seq = run.last_seq + 1
    event: Event = {"seq": seq, "run_id": run.id, "type": type_, "at": now(), "data": data}
    before = copy.deepcopy(vars(run))
    apply(run, event)
    try:
        emit(event)
    except Exception:
        vars(run).update(before)  # 内存里的运行，始终等于最后一个存好的事件
        raise


# endregion event


# region apply
def apply(run: Run, event: Event) -> None:
    """一个事件怎样改变运行。引擎和只收到事件的页面，用的是同一套规则。"""
    type_, data, at = event["type"], event["data"], event["at"]
    run.last_seq = event["seq"]
    if type_.startswith("node."):
        apply_to_node(run.nodes[data["node_id"]], type_, data, at)
        if type_.startswith("node.approval_"):  # 还有一处在等，运行就是在等
            waiting = any(node.status == "waiting_approval" for node in run.nodes.values())
            run.status = "waiting_approval" if waiting else "running"
        return

    match type_:
        case "run.started":
            run.id, run.status = event["run_id"], "running"
            for name in IDENTITY:
                setattr(run, name, data[name])
        case "run.completed":
            run.status, run.output, run.ended_at = "completed", data["output"], at
        case "run.failed":
            run.status, run.error, run.ended_at = "failed", data["error"], at
        case "run.cancelled":
            run.status, run.ended_at = "cancelled", at


# run.started 带上这些，只收到事件的一方才知道跑的是什么
IDENTITY = ("workflow_id", "workflow_version", "input", "root_id", "retry_of", "created_at")
# endregion apply


# region apply-to-node
def apply_to_node(node: NodeRun, type_: str, data: Values, at: str) -> None:
    reused = data.get("reused", False)
    match type_.removeprefix("node."):
        case "started":
            node.status, node.attempts = "running", data["attempt"]
            node.inputs, node.started_at = data["inputs"], node.started_at or at
        case "retrying":
            node.error = data["error"]
        case "completed":
            node.status, node.outputs, node.error = "completed", data["outputs"], None
            if reused:
                node.inputs, node.reused = data["inputs"], True
            else:
                node.ended_at = at
        case "failed":
            node.status, node.error, node.ended_at = "failed", data["error"], at
        case "skipped":
            node.status, node.reused = "skipped", reused
        case "cancelled":
            node.status, node.ended_at = "cancelled", at
        case "approval_required":
            node.status, node.inputs, node.started_at = "waiting_approval", data["inputs"], at
        case "approval_resolved":
            node.status, node.outputs, node.ended_at = "completed", data["outputs"], at


# endregion apply-to-node


# region replay
def replay(graph: Graph, events: Iterable[Event]) -> Run:
    """只凭定义和从头开始的事件，重建一次运行。"""
    run = Run("", "", 0, {}, blank_nodes(graph), root_id="", created_at="")
    for event in events:
        if event["seq"] != run.last_seq + 1:
            raise ValueError(f"收到第 {event['seq']} 个事件，缺第 {run.last_seq + 1} 个")
        apply(run, event)
    return run


def blank_nodes(graph: Graph) -> dict[str, NodeRun]:
    return {node["id"]: NodeRun() for node in graph["nodes"]}


# endregion replay


def is_text(value: object) -> bool:
    return isinstance(value, str) and value.strip() != ""


# region check-graph
def check_graph(graph: Graph, types: Mapping[str, NodeType]) -> list[str]:
    """能不能运行。画布允许存下没画完的图，这里不行：有一处不对，就不能运行。"""
    if problems := check_shape(graph):
        return problems
    kinds = {node["id"]: node["kind"] for node in graph["nodes"]}
    problems = [f"{id_}：不认识的种类 {kind}" for id_, kind in kinds.items() if kind not in types]
    if len(kinds) != len(graph["nodes"]):
        problems.append("节点编号重复")
    if problems:
        return problems

    outputs: dict[str, tuple[str, ...]] = {}
    for node in graph["nodes"]:
        node_type, params = types[node["kind"]], node["params"]
        missing = [
            name
            for name in node_type.params
            if (value := params.get(name)) is None or isinstance(value, str) and not is_text(value)
        ]
        if missing:
            problems += [f"{node['id']}：缺少参数 {name}" for name in missing]
            continue
        if problem := node_type.check(params):
            problems.append(f"{node['id']}：{problem}")
            continue
        try:
            outputs[node["id"]] = node_type.outputs(params)
        except (KeyError, TypeError):
            problems.append(f"{node['id']}：由参数算不出输出端口")
        else:
            if len(set(outputs[node["id"]])) != len(outputs[node["id"]]):
                problems.append(f"{node['id']}：输出端口重复")
            if node_type.exclusive and not outputs[node["id"]]:
                problems.append(f"{node['id']}：至少要有一个分支")
    problems = problems or check_edges(graph, types, kinds, outputs)
    return problems or (["有环，排不出先后"] if has_cycle(graph) else [])


# endregion check-graph


# region check-shape
EDGE_FIELDS = ("id", "source", "sourceHandle", "target", "targetHandle")


def check_shape(graph: Any) -> list[str]:
    """字段齐不齐，类型对不对。定义来自请求，类型标注管不到它。"""
    if not isinstance(graph, dict) or graph.get("version") != 2:
        return ["不是第 2 版格式的文件"]
    nodes, edges = graph.get("nodes"), graph.get("edges")
    if not isinstance(nodes, list) or not isinstance(edges, list):
        return ["nodes 和 edges 都要是列表"]

    def right(node: Any) -> bool:
        if not isinstance(node, dict) or not isinstance(node.get("params"), dict):
            return False
        place = node.get("position")
        named = is_text(node.get("id")) and is_text(node.get("kind"))
        return named and isinstance(place, dict) and all(is_finite(place.get(k)) for k in "xy")

    problems = [f"第 {n} 个节点的字段不对" for n, node in enumerate(nodes, 1) if not right(node)]
    for number, edge in enumerate(edges, 1):
        texts = [edge.get(name) for name in EDGE_FIELDS] if isinstance(edge, dict) else [None]
        if not all(is_text(text) for text in texts):
            problems.append(f"第 {number} 条连线的字段不对")
    return problems


def is_finite(value: object) -> bool:
    """Python 的 json 会收下 NaN 和 Infinity，画布画不出来。True 在 Python 里也算整数。"""
    if isinstance(value, bool) or not isinstance(value, int | float):
        return False
    return abs(value) <= sys.float_info.max


# endregion check-shape


# region check-edges
def check_edges(
    graph: Graph,
    types: Mapping[str, NodeType],
    kinds: Mapping[str, str],
    outputs: Mapping[str, tuple[str, ...]],
) -> list[str]:
    problems: list[str] = []
    seen: set[object] = set()
    for edge in graph["edges"]:
        target = kinds.get(edge["target"])
        inputs = [port.id for port in types[target].inputs] if target else []
        known = edge["sourceHandle"] in outputs.get(edge["source"], ())
        if not known or edge["targetHandle"] not in inputs:
            problems.append(f"{edge['id']}：端口不存在")
        ends = (edge["source"], edge["sourceHandle"], edge["target"], edge["targetHandle"])
        if edge["id"] in seen or ends in seen:
            problems.append(f"{edge['id']}：连线重复")
        seen |= {edge["id"], ends}
    for id_, kind in kinds.items():
        for port in types[kind].inputs:
            count = len(edges_into(graph, id_, port.id))
            if count == 0 and port.required:
                problems.append(f"{id_}：输入端口 {port.id} 没有接线")
            if count > 1 and not port.many:
                problems.append(f"{id_}：输入端口 {port.id} 只能接一条线")
    return problems


def has_cycle(graph: Graph) -> bool:
    """反复拿走没有上游的节点。拿不动了还有剩，剩下的就在环上，或者在环的下游。"""
    left = {node["id"] for node in graph["nodes"]}
    while left:
        blocked = {e["target"] for e in graph["edges"] if e["source"] in left}
        if not left - blocked:
            return True
        left &= blocked
    return False


# endregion check-edges


def edges_into(graph: Graph, node_id: str, port_id: str) -> list[Edge]:
    """接到这个输入端口上的线，按定义里的次序。"""
    return [e for e in graph["edges"] if (e["target"], e["targetHandle"]) == (node_id, port_id)]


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


# region release
def release(id_: str, version: int, graph: Graph, types: Mapping[str, NodeType]) -> Workflow:
    """发布一版定义。查不过的图不能发布。"""
    if problems := check_graph(graph, types):
        raise ValueError("；".join(problems))
    return Workflow(id_, version, graph)


# endregion release


# region start
def new_id() -> str:
    return f"run_{uuid.uuid4().hex[:8]}"


def start_run(workflow: Workflow, input_: Values) -> Run:
    """新建一次运行，节点都还没有开始。"""
    id_, nodes = new_id(), blank_nodes(workflow.graph)
    return Run(id_, workflow.id, workflow.version, input_, nodes, root_id=id_, created_at=now())


def begin(run: Run, emit: Emit) -> None:
    """开始。沿用上一次结果的节点各补一个事件，不然只看事件的一方不知道它们做完了。

    中途没存下来可以再调用一次，从没发过的那个接着发。都发过了就什么都不做。
    """
    if run.last_seq == 0:
        publish(run, emit, "run.started", **{name: getattr(run, name) for name in IDENTITY})
    reused = [id_ for id_, node in run.nodes.items() if node.reused]
    for id_ in reused[run.last_seq - 1 :]:
        node = run.nodes[id_]
        if node.status == "completed":
            data = {"inputs": node.inputs, "outputs": node.outputs}
            publish(run, emit, "node.completed", node_id=id_, reused=True, **data)
        else:
            publish(run, emit, "node.skipped", node_id=id_, reused=True)


# endregion start


# region decide
def decide(run: Run, node_id: str, approved: bool, emit: Emit) -> None:
    """用户点了同意或拒绝。收到的内容从对应的端口原样送出去。"""
    port, state = "approved" if approved else "rejected", run.nodes[node_id]
    if state.status == "completed" and list(state.outputs) == [port]:
        return  # 同一个决定提交了两次
    if state.status != "waiting_approval":
        raise ValueError(f"{node_id} 没有在等确认，或者已经有了别的决定")
    decision, outputs = "approve" if approved else "reject", {port: state.inputs["item"]}
    publish(
        run, emit, "node.approval_resolved", node_id=node_id, decision=decision, outputs=outputs
    )


# endregion decide


# region stop
ENDED = ("completed", "failed", "cancelled")
UNCERTAIN: Problem = {"code": "uncertain_write", "message": "发出去了，不知道做成了没有"}


def cancel(run: Run, emit: Emit) -> None:
    """取消在排队或者等确认的运行。节点正在执行时，要取消的是跑 run_graph 的那个任务。"""
    if any(node.status == "running" for node in run.nodes.values()):
        raise ValueError("有节点正在执行，请取消执行它的任务")
    stop(run, emit)


def stop(run: Run, emit: Emit, error: Problem | None = None, writes: Collection[str] = ()) -> None:
    """结束一次没有结束的运行：有 error 记为失败，没有记为取消。writes 是会写入的节点。"""
    if run.status in ENDED:
        return
    begin(run, emit)
    for id_ in run.nodes:
        status = run.nodes[id_].status
        if status == "running" and id_ in writes:
            publish(run, emit, "node.failed", node_id=id_, error=UNCERTAIN)
        elif status in ("running", "waiting_approval"):
            publish(run, emit, "node.cancelled", node_id=id_)
    if error:
        publish(run, emit, "run.failed", error=error)
    else:
        publish(run, emit, "run.cancelled")


def recover(run: Run, workflow: Workflow, types: Mapping[str, NodeType], emit: Emit) -> None:
    """进程重启之后，对每个存下来的运行调用一次。等确认的留着，其他没做完的记为失败。"""
    if not any(node.status == "waiting_approval" for node in run.nodes.values()):
        error: Problem = {"code": "server_restarted", "message": "服务重启，运行中断"}
        stop(run, emit, error, write_nodes(workflow, types))


def write_nodes(workflow: Workflow, types: Mapping[str, NodeType]) -> set[str]:
    return {n["id"] for n in workflow.graph["nodes"] if types[n["kind"]].effect == "write"}


# endregion stop


# region retry
def retry(
    run: Run,
    others: Sequence[Run],
    checked: Mapping[str, Values | None] | None = None,
    *,
    workflow: Workflow | None = None,
    types: Mapping[str, NodeType] | None = None,
) -> Run:
    """从失败或取消的地方再来：新的一次运行，沿用已经完成的节点。

    root_id 相同的运行是一条链，只有最后一次可以重试。others 是链上其他的运行，要全部传进来。
    checked 是人工核对过的写入：做成了给出它的输出，没做成给 None，会重做。
    给了输出，就要把 workflow 和 types 也传进来，核对输出的端口。
    """
    checked = checked or {}
    if run.status not in ("failed", "cancelled"):
        raise ValueError("只有失败或取消的运行才能重试")
    others = [other for other in others if other.id != run.id]
    if any(other.status not in ("failed", "cancelled") for other in others):
        raise ValueError("链上有一次运行还在进行，或者已经做完")
    links = {other.id: other.retry_of for other in others}
    earlier, before = set[str](), run.retry_of
    while before is not None and before in links:
        earlier.add(before)
        before = links[before]
    if links.keys() - earlier:
        raise ValueError("它已经重试过了，请从链上最后一次运行重试")
    for id_, node in run.nodes.items():
        if node.error and node.error["code"] == "uncertain_write" and id_ not in checked:
            raise ValueError(f"{id_} 不知道做成了没有，先人工核对")
    check_by_hand(run, checked, workflow, types)

    nodes: dict[str, NodeRun] = {}
    for id_, old in run.nodes.items():
        outputs = checked.get(id_)
        if outputs is not None:
            nodes[id_] = NodeRun("completed", inputs=old.inputs, outputs=outputs, reused=True)
        elif old.status in ("completed", "skipped"):
            nodes[id_] = NodeRun(old.status, inputs=old.inputs, outputs=old.outputs, reused=True)
        else:
            nodes[id_] = NodeRun()
    again = Run(
        new_id(), run.workflow_id, run.workflow_version, run.input, nodes, run.root_id, now()
    )
    again.retry_of = run.id
    return again


def check_by_hand(
    run: Run,
    checked: Mapping[str, Values | None],
    workflow: Workflow | None,
    types: Mapping[str, NodeType] | None,
) -> None:
    """人填的输出也可能写错端口。放过它，下游收不到数据，会一路跳过。"""
    filled = {id_: outputs for id_, outputs in checked.items() if outputs is not None}
    if not filled:
        return
    if workflow is None or types is None:
        raise ValueError("checked 里有输出，要传 workflow 和 types 才能核对")
    if (run.workflow_id, run.workflow_version) != (workflow.id, workflow.version):
        raise ValueError(f"这次运行绑定的是第 {run.workflow_version} 版定义")
    nodes = {node["id"]: node for node in workflow.graph["nodes"]}
    for id_, outputs in filled.items():
        if id_ not in nodes:
            raise ValueError(f"checked 里的 {id_} 不是这张图的节点")
        check_outputs(outputs, nodes[id_], types[nodes[id_]["kind"]])


# endregion retry


# region save-load
def dump_run(run: Run) -> str:
    return json.dumps(asdict(run), ensure_ascii=False)


def load_run(text: str) -> Run:
    fields = json.loads(text)
    nodes = {id_: NodeRun(**state) for id_, state in fields.pop("nodes").items()}
    return Run(nodes=nodes, **fields)


# endregion save-load
