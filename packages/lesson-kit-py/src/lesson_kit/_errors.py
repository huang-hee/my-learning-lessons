"""本包抛出的两类错误，判题插件会把它们的文字原样当作失败说明。"""

import os
from pathlib import Path
from typing import NoReturn


def explain(note: str, *, expected: object, actual: object) -> str:
    """失败说明统一写成三行：说明、期望、实际，判题输出会分别展示。

    note 可以有多行（如第二行写出错位置）；期望、实际各占一行。
    """
    return f"{note}\n期望：{expected}\n实际：{actual}"


class JudgeFailure(AssertionError):
    """要求没满足，文字已经是三段式说明。和普通断言失败一样算「没满足」，不算代码出错。"""


def environment_problem(problem: str) -> NoReturn:
    """问题出在这台电脑上（端口被占、连到了别的程序）：整次判题没有结论，不算练习没有满足要求。

    判题命令会自动再判一次，还是这样才显示说明。
    """
    path = os.environ.get("MLL_JUDGE_ENVIRONMENT")
    if path:
        Path(path).write_text(problem, encoding="utf-8")
    raise LessonKitError(explain(problem, expected="判题的环境正常", actual="这不是练习代码的问题"))


class LessonKitError(Exception):
    """判题的环境或用法有问题（服务起不来、找不到仓库、写法不对），文字是三段式说明。"""


class ServiceUnavailableError(LessonKitError):
    """PostgreSQL 或 Redis 没有可用的来源。

    完整的原因和解决办法在 reason 里，也附在异常的 notes 上。
    """

    def __init__(self, kind: str, reason: str, attempts: list[dict[str, str]]) -> None:
        label = "PostgreSQL" if kind == "postgres" else "Redis"
        tried = "；".join(
            f"{item.get('where', '')}：{item.get('outcome', '')}" for item in attempts
        )
        super().__init__(
            explain(
                f"判题要用临时的 {label}，但没能启动，这不是你的代码的问题。"
                "运行 pnpm lesson doctor 查看原因和解决办法",
                expected=f"能启动 {label}",
                actual=(tried or reason.splitlines()[0])[:300],
            )
        )
        self.add_note(reason)
        self.kind = kind
        self.reason = reason
        self.attempts = attempts
