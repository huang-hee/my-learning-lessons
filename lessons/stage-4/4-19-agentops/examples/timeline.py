"""把一份追踪换成 5.5 时间线组件收的 RunTimeline。"""

import asyncio
import json
from collections.abc import Sequence

import use_solution  # noqa: F401
from pretend import mock_url
from resume import approve_later
from store import Task, group_tasks
from tracing import Span

# region map
RUN_STATUS = {
    "running": "running",
    "completed": "completed",
    "cancelled": "cancelled",
    "waiting_approval": "waiting_approval",
    "uncertain_write": "waiting_approval",  # 都在等人，见 4.5 的对照表
}
TOOL_STATUS = {"ok": "completed", "error": "failed", "cancelled": "interrupted"}


def times(step: Span, *, open_ended: bool = False) -> dict[str, float | None]:
    ended = None if open_ended else round(step.started_at_ms + step.duration_ms)
    return {"startedAtMs": round(step.started_at_ms), "endedAtMs": ended}


def failure(step: Span) -> dict[str, str] | None:
    return {"code": step.error, "message": "详情见服务端日志"} if step.error else None


def to_tool(call_id: str, steps: Sequence[Span]) -> dict[str, object]:
    """一个调用：先是几次确认，再是执行。拒绝了或者还在等，就没有执行那一步。"""
    asked = [step for step in steps if step.kind == "approval"]
    done = next((step for step in steps if step.kind == "tool"), None)
    decision = str(asked[-1].attributes.get("decision", "waiting_approval")) if asked else ""
    last = done or asked[-1]
    waiting = done is None and decision != "rejected"
    return {
        "callId": call_id,
        "name": last.name,
        "status": TOOL_STATUS[done.status] if done else decision,
        "startedAtMs": round(steps[0].started_at_ms),
        "endedAtMs": times(last, open_ended=waiting)["endedAtMs"],
        **{"arguments": None, "rawArguments": None, "result": None},
        "error": failure(last),
        "approvals": [
            {
                "seq": step.seq,
                "status": step.attributes.get("decision", "waiting_approval"),
                **times(step, open_ended=step.status == "waiting"),
            }
            for step in asked
        ],
    }


def to_timeline(task: Task) -> dict[str, object]:
    first, last = task.segments[0], task.segments[-1]
    status = RUN_STATUS.get(task.status, "failed")
    calls: dict[str, list[Span]] = {}
    for step in sorted(task.spans, key=lambda step: step.seq):
        if step.kind in ("approval", "tool"):
            call_id = str(step.attributes["call_id"])
            unknown = call_id.startswith("unlisted")  # 格式没登记过，几个调用会同名，改用步骤编号
            calls.setdefault(step.span_id if unknown else call_id, []).append(step)
    return {
        "runId": task.run_id,
        "status": status,
        "startedAtMs": times(first)["startedAtMs"],  # 从第一段开始，到最后一段结束
        "endedAtMs": times(last, open_ended=status in ("running", "waiting_approval"))["endedAtMs"],
        "output": None,  # 正文不在追踪里
        "error": failure(last),
        "tools": [to_tool(call_id, steps) for call_id, steps in calls.items()],
        # seq 数的是步骤，不是事件，不能拿去断线续传，所以 lastSeq 填 0
        **{"lastSeq": 0, "gap": None, "illegalEvents": []},
    }


# endregion map


async def main(url: str) -> None:
    task = group_tasks(await approve_later(url))[0]
    print(json.dumps(to_timeline(task), ensure_ascii=False, indent=1))


if __name__ == "__main__":
    with mock_url() as mock:
        asyncio.run(main(mock))
