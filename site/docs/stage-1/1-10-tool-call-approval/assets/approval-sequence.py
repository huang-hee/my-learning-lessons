"""配图：一次人工确认的往返。确认接口只负责送达决定，卡片的状态始终来自事件。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "approval-sequence")

d = LessonDiagram("一次人工确认", "接口送达决定；卡片显示什么，始终看事件流", scheme="macaron")
sq = d.seq(
    [
        ("user", "用户", "看卡片、点按钮", "peach"),
        ("page", "页面", "ToolCard、useRunTools", "lav"),
        ("api", "确认接口", "POST …/approvals/{call_id}", "lav"),
        ("stream", "事件流", "GET …/events", "mint"),
    ],
    x0=40,
    y0=130,
    gap=250,
    head_w=210,
    head_h=64,
    groups=[("Agent 服务", ["api", "stream"])],
)
sq.msg("stream", "page", "tool.requested、tool.approval_required", kind="ret")
sq.msg("page", "user", "等待确认：参数和三个按钮", kind="ret")
sq.msg("user", "page", "点「批准」")
sq.self_msg("page", "按钮标为不可用（aria-disabled）")
sq.msg("page", "api", "{ decision: 'approve' }")
sq.msg("api", "page", "200：决定已记录，任务回到 running", kind="ret")
sq.note("user", "page", "卡片仍显示「执行中」：200 不代表工具执行成功", kind="soft", width=470)
sq.msg("stream", "page", "tool.approval_resolved", kind="ret")
sq.msg("stream", "page", "tool.completed（或 tool.failed）", kind="ret")
sq.msg("page", "user", "成功：显示结果；焦点留在卡片上", kind="ret")
bottom = sq.finish()

y = d.panel(
    40,
    bottom + 30,
    990,
    "确认接口的另外两种响应",
    [
        "422 invalid_tool_arguments：参数不合法，details.fields 指出字段。调用仍在等待确认，保留输入，改好再交。",
        "409：这个调用已经有了不同的决定（approval_conflict），或任务已不在等它（run_not_waiting_approval）。以事件流里的结果为准。",
    ],
)
d.legend(40, y + 24, [("edge", "请求、操作"), ("edge-dashed", "响应、推送"), ("soft", "说明")])
d.footer(40, y + 60, "读图：自上而下是时间顺序；圆圈里的数字是步骤编号。")

export(d, NAME)
