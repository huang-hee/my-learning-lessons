"""资产正文：工作流定义、执行计划、插件清单、规则、智能体定义。

读用 Workflow.model_validate_json(…)；Rule 是两种规则的联合，读用 RULE.validate_json(…)。
"""

import re
from typing import Annotated, Literal, Self

from pydantic import (
    AfterValidator,
    ConfigDict,
    Field,
    StringConstraints,
    TypeAdapter,
    model_validator,
)

from studio_contracts.base import (
    PATTERNS,
    Asset,
    AssetName,
    Binding,
    Bindings,
    Count,
    Description,
    GuardCondition,
    Hash,
    Integer,
    NodeId,
    NodePath,
    NodeType,
    NonEmpty,
    ObjectDescriptor,
    Omissible,
    One,
    Params,
    PluginName,
    PortName,
    Scope,
    SemVer,
    TaskKind,
    Title,
    ToolSelector,
    TypeDescriptor,
    Version,
    unique,
)

# region 工作流定义

MAX_TOTAL_NODES = 2000

NodeTitle = Annotated[str, StringConstraints(max_length=80)]
TimeoutMs = Annotated[int, Field(ge=100, le=86_400_000)]
RetryMax = Annotated[int, Field(ge=0, le=10)]
BackoffMs = Annotated[int, Field(ge=0, le=600_000)]
BackoffFactor = Annotated[int, Field(ge=1, le=4)]
OnError = Literal["fail", "route"]


class RetryChoice(Asset):
    """定义里写的重试策略，四个字段都可以不写；计划里填好默认值的是 Retry。"""

    max: Omissible[RetryMax] = None
    backoffMs: Omissible[BackoffMs] = None
    factor: Omissible[BackoffFactor] = None
    maxBackoffMs: Omissible[Count] = None

    @model_validator(mode="after")
    def _check_order(self) -> Self:
        first = 500 if self.backoffMs is None else self.backoffMs
        limit = 60_000 if self.maxBackoffMs is None else self.maxBackoffMs
        if limit < first:
            raise ValueError(f"maxBackoffMs（{limit}）不能小于 backoffMs（{first}）")
        return self


class NodePolicy(Asset):
    timeoutMs: Omissible[TimeoutMs] = None
    retry: Omissible[RetryChoice] = None
    onError: Omissible[OnError] = None


class WorkflowEdge(Asset):
    # `from` 是 Python 的关键字
    from_: NodeId = Field(alias="from")
    # 不写时是 ok
    port: Omissible[PortName] = None
    to: NodeId

    model_config = ConfigDict(serialize_by_alias=True)


class WorkflowNode(Asset):
    id: NodeId
    type: NodeType
    typeVersion: Version
    title: Omissible[NodeTitle] = None
    params: Omissible[Params] = None
    inputs: Omissible[dict[str, Binding]] = None
    policy: Omissible[NodePolicy] = None
    body: Omissible["WorkflowBody"] = None

    def count(self) -> int:
        return 1 + (sum(node.count() for node in self.body.nodes) if self.body else 0)


WorkflowNodes = Annotated[list[WorkflowNode], Field(min_length=1, max_length=500)]


class WorkflowBody(Asset):
    nodes: WorkflowNodes
    edges: list[WorkflowEdge]
    output: Bindings


class Position(Asset):
    x: Integer
    y: Integer


class Viewport(Position):
    # 百分数
    zoom: Integer


class Layout(Asset):
    nodes: dict[NodePath, Position]
    viewport: Omissible[Viewport] = None


class Workflow(Asset):
    schemaVersion: One
    name: AssetName
    title: Title
    description: Omissible[Description] = None
    inputs: ObjectDescriptor
    outputs: Omissible[Bindings] = None
    nodes: WorkflowNodes
    edges: list[WorkflowEdge]
    layout: Omissible[Layout] = None

    @model_validator(mode="after")
    def _check_total(self) -> Self:
        _check_total(sum(node.count() for node in self.nodes))
        return self


def _check_total(total: int) -> None:
    if total > MAX_TOTAL_NODES:
        raise ValueError(f"连同容器内部一共 {total} 个节点，最多 {MAX_TOTAL_NODES} 个")


# endregion

# region 执行计划


class Retry(Asset):
    # 首次执行之外最多再试几次
    max: RetryMax
    backoffMs: BackoffMs
    factor: BackoffFactor
    maxBackoffMs: Count

    @model_validator(mode="after")
    def _check_order(self) -> Self:
        if self.maxBackoffMs < self.backoffMs:
            raise ValueError(
                f"maxBackoffMs（{self.maxBackoffMs}）不能小于 backoffMs（{self.backoffMs}）"
            )
        return self


class PlanPolicy(Asset):
    # 对这种节点不适用的字段没有
    timeoutMs: Omissible[TimeoutMs] = None
    retry: Omissible[Retry] = None
    onError: OnError


class InEdge(Asset):
    from_: NodeId = Field(alias="from")
    port: PortName

    model_config = ConfigDict(serialize_by_alias=True)


UniqueNodeIds = Annotated[list[NodeId], AfterValidator(unique)]
Entry = Annotated[UniqueNodeIds, Field(min_length=1)]


class PlanNode(Asset):
    id: NodeId
    type: NodeType
    typeVersion: Version
    title: Omissible[NodeTitle] = None
    params: Params
    inputs: dict[str, Binding]
    policy: PlanPolicy
    # 任务的路由字段，要交给执行器的节点才有
    kind: Omissible[TaskKind] = None
    in_: Annotated[list[InEdge], AfterValidator(unique)] = Field(alias="in")
    # 出口 → 后继节点 id，没有连线的出口是空数组
    out: Annotated[dict[PortName, UniqueNodeIds], Field(min_length=1)]
    refs: UniqueNodeIds
    body: Omissible["PlanBody"] = None

    model_config = ConfigDict(serialize_by_alias=True)

    def count(self) -> int:
        return 1 + (sum(node.count() for node in self.body.nodes) if self.body else 0)


PlanNodes = Annotated[list[PlanNode], Field(min_length=1, max_length=500)]


class PlanBody(Asset):
    nodes: PlanNodes
    entry: Entry
    output: Bindings


class PlanDefinition(Asset):
    name: AssetName
    hash: Hash


class Plan(Asset):
    planVersion: One
    definition: PlanDefinition
    inputs: ObjectDescriptor
    nodes: PlanNodes
    entry: Entry
    outputs: Omissible[Bindings] = None
    # 由工作台 API 填，别处当作不透明的键，不重算
    hash: Omissible[Hash] = None

    @model_validator(mode="after")
    def _check_total(self) -> Self:
        _check_total(sum(node.count() for node in self.nodes))
        return self


# endregion

# region 插件清单


def _check_package_path(path: str) -> str:
    # 用单个 / 隔开的几段，每段不是空的、. 和 ..，里面没有反斜杠、冒号、控制字符和行分隔符
    if {"", ".", ".."} & set(path.split("/")) or re.search(
        "[\\\\:\x00-\x1f\x7f\u2028\u2029]", path
    ):
        raise ValueError(f"{path!r} 不是包内的相对路径")
    return path


PackagePath = Annotated[str, AfterValidator(_check_package_path)]
VersionRange = Annotated[
    str, StringConstraints(pattern=PATTERNS["SemVer"].replace("^", r"^\^?", 1))
]


class PluginEngine(Asset):
    abi: One


class PluginLimits(Asset):
    """只能把限制往小里收，没写的用上限。"""

    fuel: Omissible[Annotated[int, Field(ge=20_000_000, le=1_000_000_000)]] = None
    timeoutMs: Omissible[Annotated[int, Field(ge=100, le=5000)]] = None
    memoryMb: Omissible[Annotated[int, Field(ge=8, le=64)]] = None


class PluginTool(Asset):
    name: NodeId
    title: str
    description: str
    wasm: PackagePath
    input: TypeDescriptor
    output: Omissible[TypeDescriptor] = None
    effects: Literal["read", "write"]
    limits: Omissible[PluginLimits] = None


class PluginNodeType(Asset):
    name: NodeId
    title: Title
    # contributes.tools 里某个工具的名字
    tool: NodeId


class PluginMcpServer(Asset):
    name: PluginName
    transport: Literal["stdio", "http"]
    command: Omissible[Annotated[list[str], Field(min_length=1)]] = None
    url: Omissible[NonEmpty] = None

    @model_validator(mode="after")
    def _check_transport(self) -> Self:
        written = self.model_fields_set & {"command", "url"}
        if written != ({"command"} if self.transport == "stdio" else {"url"}):
            raise ValueError("stdio 要写 command、不写 url，http 要写 url、不写 command")
        return self


class PluginContributes(Asset):
    tools: Omissible[list[PluginTool]] = None
    nodeTypes: Omissible[list[PluginNodeType]] = None
    # 每一项是一个目录
    skills: Omissible[list[PackagePath]] = None
    # 每一项是一个文件
    rules: Omissible[list[PackagePath]] = None
    mcpServers: Omissible[list[PluginMcpServer]] = None


class PluginPermissions(Asset):
    # 主机名
    network: list[NonEmpty]
    secrets: list[NonEmpty]
    storage: Literal["none", "kv"]


RESERVED_PLUGIN_NAMES = frozenset({"core", "builtin", "local", "wasm", "mcp"})


def _check_plugin_name(name: str) -> str:
    if name in RESERVED_PLUGIN_NAMES:
        raise ValueError(f"插件不能叫 {name}")
    return name


class PluginManifest(Asset):
    """包里的 plugin.json。"""

    manifestVersion: One
    name: Annotated[PluginName, AfterValidator(_check_plugin_name)]
    version: SemVer
    title: Title
    description: Omissible[Description] = None
    engine: PluginEngine
    contributes: Omissible[PluginContributes] = None
    permissions: PluginPermissions
    # 插件名 → 版本范围：确切的 1.2.0，或 ^1.2.0
    dependencies: Omissible[dict[PluginName, VersionRange]] = None


# endregion

# region 规则、智能体定义

ToolSelectors = Annotated[list[ToolSelector], Field(min_length=1)]


class RuleActivation(Asset):
    mode: Literal["always", "tool", "manual"]
    # mode 是 tool 时才有
    tools: Omissible[ToolSelectors] = None

    @model_validator(mode="after")
    def _check_tools(self) -> Self:
        if (self.mode == "tool") != (self.tools is not None):
            raise ValueError("mode 是 tool 时要写 tools，别的时候不能写")
        return self


class RuleMatch(Asset):
    tools: ToolSelectors
    when: Omissible[GuardCondition] = None


class _RuleBase(Asset):
    ruleVersion: One
    name: AssetName
    title: Title
    scope: Scope
    locked: Omissible[bool] = None

    @model_validator(mode="after")
    def _check_locked(self) -> Self:
        if self.locked and self.scope != "global":
            raise ValueError("只有 global 的规则可以上锁")
        return self


class InstructionRule(_RuleBase):
    """说明规则：进上下文给模型看。"""

    kind: Literal["instruction"]
    activation: RuleActivation
    text: Annotated[str, StringConstraints(min_length=1, max_length=8000)]
    # 不写是 50
    priority: Omissible[Annotated[int, Field(ge=0, le=100)]] = None


class GuardRule(_RuleBase):
    """守卫规则：在工具执行前判定。"""

    kind: Literal["guard"]
    match: RuleMatch
    effect: Literal["allow", "confirm", "deny"]
    reason: Omissible[str] = None


Rule = Annotated[InstructionRule | GuardRule, Field(discriminator="kind")]
RULE: TypeAdapter[InstructionRule | GuardRule] = TypeAdapter(Rule)

AgentTool = Annotated[
    str,
    StringConstraints(
        pattern=PATTERNS["ToolName"].removesuffix(")$")
        + r"|(workflow|agent)/[a-z][a-z0-9-]{0,62})$"
    ),
]


class RuleReference(Asset):
    name: AssetName
    # 不写时，运行开始时定为当时最新的发布版
    version: Omissible[Version] = None


class SkillReference(Asset):
    name: NonEmpty
    version: Omissible[Version] = None


class AgentLimits(Asset):
    # 不写是 8
    maxSteps: Omissible[Annotated[int, Field(ge=1, le=8)]] = None
    # 不写是 24000
    contextChars: Omissible[Annotated[int, Field(ge=2000, le=200_000)]] = None


class Agent(Asset):
    agentVersion: One
    name: AssetName
    title: Title
    instructions: Annotated[str, StringConstraints(min_length=1, max_length=20_000)]
    # 模型档位的名字，不写用默认的
    model: Omissible[NonEmpty] = None
    tools: list[AgentTool]
    rules: Omissible[list[RuleReference]] = None
    skills: Omissible[list[SkillReference]] = None
    limits: Omissible[AgentLimits] = None


# endregion
