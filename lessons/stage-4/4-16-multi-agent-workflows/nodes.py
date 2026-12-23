"""调研写作流程的节点登记表：每一种节点有哪些端口、怎么执行。"""

from collections.abc import Mapping
from dataclasses import asdict

from graph import NodeError, NodeType, Port, Values, is_text
from workflow import Evidence, Rejected, Request, Researcher, Writer, check_draft

BOARD: dict[str, list[str]] = {}  # 代替公告板：幂等键 → 公告的内容


# region ports
def fixed(*ids: str):  # type: ignore[no-untyped-def]
    """输出端口和参数无关的节点。"""
    return lambda params: ids


def case_ports(params: Values) -> tuple[str, ...]:
    """条件分支：每个分支一个出口，编号的写法和 5.9 相同。"""
    return tuple(f"case:{case['id']}" for case in params["cases"])


# endregion ports


# region choose
async def choose(params: Values, inputs: Values, key: str) -> Values:
    value = inputs["value"]
    chosen = value.get(params["field"]) if isinstance(value, dict) else None
    port = f"case:{chosen}"
    if not isinstance(chosen, str) or port not in case_ports(params):
        raise NodeError("no_such_case", f"没有这条路线：{chosen}")
    return {port: value}  # 只有选中的出口有数据，另一边的线就断了


def check_branch(params: Values) -> str | None:
    if not is_text(params["field"]):
        return "field 要写字段的名字"
    cases = params["cases"]
    if not isinstance(cases, list):
        return "cases 要是列表"
    for number, case in enumerate(cases, 1):
        if not isinstance(case, dict) or not is_text(case.get("id")):
            return f"第 {number} 个分支的 id 要是一段文字，不能空着"
        if not isinstance(case.get("label"), str):
            return f"第 {number} 个分支没有 label"
    return None


# 画布和执行器都有的种类，两边的端口和参数要一样
BRANCH = NodeType(
    (Port("value"),),
    case_ports,
    choose,
    params=("field", "cases"),
    check=check_branch,
    exclusive=True,
)
# endregion choose


# region handlers
async def pass_on(params: Values, inputs: Values, key: str) -> Values:
    return inputs


async def publish_notice(params: Values, inputs: Values, key: str) -> Values:
    BOARD.setdefault(key, [item["text"] for item in inputs["draft"]])  # 键见过，就不再发
    return {"receipt": f"{params['board']}第 {list(BOARD).index(key) + 1} 条"}


# endregion handlers


# region registry
def node_types(research: Researcher, write: Writer) -> Mapping[str, NodeType]:
    async def look_up(params: Values, inputs: Values, key: str) -> Values:
        found = await research(inputs["request"]["topic"], params["source"])
        if not found:
            raise NodeError("no_evidence", f"{params['source']} 没有查到资料")
        return {"evidence": [asdict(item) for item in found]}

    async def draft(params: Values, inputs: Values, key: str) -> Values:
        # evidence 端口能接多条线：收到的是「几路证据」的列表，次序和定义里的线相同
        evidence = tuple(Evidence(**item) for group in inputs["evidence"] for item in group)
        try:
            items = check_draft(await write(Request(**inputs["request"]), evidence), evidence)
        except Rejected as error:
            raise NodeError("draft_rejected", str(error)) from error
        return {"draft": [asdict(item) for item in items]}

    request, evidence = Port("request"), Port("evidence", many=True)
    return {
        "request": NodeType((), fixed("request"), pass_on),
        "branch": BRANCH,
        "research": NodeType(
            (request,), fixed("evidence"), look_up, params=("source",), seconds=10
        ),
        # 写作只读不写，重试没有害处。它最贵，所以登记成只做一次
        "write": NodeType((request, evidence), fixed("draft"), draft, attempts=1),
        "approval": NodeType((Port("item"),), fixed("approved", "rejected"), None),
        "publish": NodeType(
            (Port("draft"),), fixed("receipt"), publish_notice, params=("board",), effect="write"
        ),
    }


# endregion registry
