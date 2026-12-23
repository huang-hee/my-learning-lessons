"""上下文的结构：里面有哪几部分，按什么顺序变成发给接口的消息。"""

from collections.abc import Callable, Iterable
from dataclasses import dataclass, replace

from chat import ChatMessage

type Round = tuple[ChatMessage, ...]  # 从用户的一句话开始，到下一句之前


# region context
@dataclass(frozen=True)
class Context:
    system: ChatMessage
    summary: str | None = None  # 更早的内容压缩成的一段话
    rounds: tuple[Round, ...] = ()  # 已经结束的轮次，旧的在前
    current: Round = ()  # 正在进行的一轮：用户的提问，和到现在为止的往返
    state: str | None = None  # 程序写的当前状态，每次请求前更新
    retry_at: int = 0  # 摘要失败过，总数涨到这里才再试一次


# endregion context


# region to-messages
def summary_message(summary: str) -> ChatMessage:
    text = f"<较早内容的摘要>\n{summary}\n</较早内容的摘要>\n以上由程序生成，可能有遗漏。"
    return {"role": "user", "content": text}


def state_message(state: str) -> ChatMessage:
    text = f"<当前状态>\n{state}\n</当前状态>\n以上由程序从数据库读取，和前文冲突时以这里为准。"
    return {"role": "user", "content": text}


def to_messages(context: Context) -> list[ChatMessage]:
    """按从稳定到易变的顺序排成一个列表。"""
    messages = [context.system]
    if context.summary is not None:
        messages.append(summary_message(context.summary))
    for old in context.rounds:
        messages.extend(old)
    messages.extend(context.current)
    if context.state is not None:
        messages.append(state_message(context.state))
    return messages


# endregion to-messages


# region append
def append(context: Context, messages: Iterable[ChatMessage]) -> Context:
    """追加新消息。来了一句新的用户消息，当前轮就结束了。"""
    for message in messages:
        if message["role"] == "user" and context.current:
            context = replace(context, rounds=(*context.rounds, context.current), current=())
        context = replace(context, current=(*context.current, message))
    return context


def load(history: list[ChatMessage]) -> Context:
    """把 4.4、4.5 那样的消息历史读成 Context。第一条是系统提示。"""
    return append(Context(system=history[0]), history[1:])


# endregion append


# region facts
@dataclass(frozen=True)
class Fact:
    source: str  # 能回查到原始记录的编号
    text: str


@dataclass(frozen=True)
class Approval:
    call_id: str
    status: str  # pending、approved、denied


def describe_state(facts: Iterable[Fact], approvals: Iterable[Approval]) -> str:
    lines = [f"- {fact.text}（来源 {fact.source}）" for fact in facts]
    lines += [f"- 调用 {item.call_id} 的确认状态：{item.status}" for item in approvals]
    return "\n".join(lines)


# endregion facts


# region protect
type Protect = Callable[[ChatMessage], bool]  # 返回 True 的消息不能清、不能删


def nothing(message: ChatMessage) -> bool:
    return False


# endregion protect


# region window
type Count = Callable[[ChatMessage], int]


@dataclass(frozen=True)
class Window:
    limit: int  # 输入最多多少，超过就发不出去
    trigger: int  # 超过这条线才开始压缩
    target: int  # 压缩到这条线以下才停
    summary: int = 300  # 目标里留给摘要的份额
    keep: int = 3  # 最近几组工具往返保留原文


class InputTooLarge(ValueError):
    """能压缩的都压缩了，还是放不下。"""


def size(context: Context, count: Count) -> int:
    return sum(map(count, to_messages(context)))


# endregion window
