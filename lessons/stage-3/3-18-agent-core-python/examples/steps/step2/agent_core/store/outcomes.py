from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class RunError:
    code: str
    message: str
    details: dict[str, object] | None = None


# 三种结局各是一个类，用 match 按类型分支，对应 TypeScript 里按 status 区分的联合类型
@dataclass(frozen=True, slots=True)
class Completed:
    output: str
    truncated: bool = False
    """模型因为长度上限停下，output 不完整。"""


@dataclass(frozen=True, slots=True)
class Failed:
    error: RunError


@dataclass(frozen=True, slots=True)
class Cancelled:
    pass


type RunOutcome = Completed | Failed | Cancelled


def run_error_json(error: RunError) -> dict[str, object]:
    """任务对象的 error 字段和 run.failed 事件的载荷用同一种形状；没有附加信息时不带 details。"""
    body: dict[str, object] = {"code": error.code, "message": error.message}
    if error.details is not None:
        body["details"] = error.details
    return body
