# region imports
from collections.abc import Iterable, Sequence
from decimal import Decimal

from llm_types import Chunk, Message, Usage

# endregion imports


# region budget
def estimate_input(messages: Sequence[Message]) -> int:
    """用课程约定的码点数估算输入。"""
    return sum(len(message["content"]) for message in messages)


def fits_context(estimated_input: int, reserved_output: int, context_window: int) -> bool:
    """判断输入估算与输出预留能否同时放进窗口。"""
    return estimated_input + reserved_output <= context_window


# endregion budget


# region stream
def collect_usage(chunks: Iterable[Chunk]) -> Usage | None:
    """从一次调用的流里取得最后一份完整的用量。"""
    latest = None
    for chunk in chunks:
        usage = chunk.get("usage")
        if usage is not None:
            latest = usage
    return latest


# endregion stream


# region cost
def teaching_cost(usage: Usage | None) -> Decimal | None:
    """用课程给定的单价计算费用，单位为元。"""
    if usage is None:
        return None
    weighted = 2 * usage["prompt_tokens"] + 8 * usage["completion_tokens"]
    return Decimal(weighted) / 1_000_000


# endregion cost
