"""配图：执行循环，以及遇到需要确认的工具时怎样挂起、被确认接口或取消接口唤醒。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "executor-loop")

d = LessonDiagram("执行循环与人工确认", "执行器在哪里循环，在哪里挂起，被谁唤醒", scheme="macaron")

X, W = 110, 220  # 主路径列
RX, RW = 380, 200  # 结果列
AX, AW = 660, 220  # 接口列
mx = X + W / 2

d.group(40, 120, 580, 1220, "执行器：后台的 async 函数（runner/）", label_size=16)
d.group(630, 730, 270, 350, "接口：另一个 HTTP 请求", label_size=16)

begin = d.box(X + 30, 170, W - 60, 50, "开始执行", role="peach", shape="pill")
started = d.box(X, 250, W, 76, "markStarted", "queued → running", role="lav")
full = d.box(X, 356, W, 90, "已满 8 步？", role="apricot", shape="diamond")
ask = d.box(X, 476, W, 80, "请求模型", "steps + 1，写 message.delta", role="lav")
has_tools = d.box(X, 586, W, 90, "有工具调用？", role="apricot", shape="diamond")
next_call = d.box(X, 706, W, 80, "取下一个工具调用", "按 index，写 tool.requested", role="lav")
needs = d.box(X, 816, W, 90, "需要确认？", role="apricot", shape="diamond")
run_tool = d.box(X, 1036, W, 80, "执行工具", "tool.completed 或 tool.failed", role="lav")
more = d.box(X, 1146, W, 90, "还有工具调用？", role="apricot", shape="diamond")

too_many = d.box(RX, 366, RW, 70, "failed", "max_steps_exceeded", role="bad")
done = d.box(RX, 596, RW, 70, "completed", "写 run.completed", role="ok")
wait = d.box(RX, 816, RW, 90, "挂起：await 等确认", "写 tool.approval_required\n状态 waiting_approval", role="key")

approve = d.box(AX, 816 + 90 * 0.25 - 50, AW, 100, "确认接口", "记录决定，写\ntool.approval_resolved\n状态回到 running", role="lav")
cancel = d.box(AX, 960, AW, 86, "取消接口", "先写 run.cancelled，\n再 abort()", role="lav")

d.edge(begin, started, src="B", dst="T")
d.edge(started, full, src="B", dst="T")
d.edge(full, ask, "否", src="B", dst="T")
d.edge(full, too_many, "是", src="R", dst="L")
d.edge(ask, has_tools, src="B", dst="T")
d.edge(has_tools, next_call, "是", src="B", dst="T")
d.edge(has_tools, done, "否", src="R", dst="L")
d.edge(next_call, needs, src="B", dst="T")
d.edge(needs, wait, "是", src="R", dst="L")
d.edge(needs, run_tool, "否", src="B", dst="T")
d.edge(wait, run_tool, "approve", src="BL", dst="R", points=[(RX + RW / 4, 1076)])
d.edge(wait, more, "reject", src="BR", dst="R", points=[(RX + RW * 3 / 4, 1191)])
d.edge(run_tool, more, src="B", dst="T")

# 两条回到上方的线走左侧通道：外圈回到「已满 8 步」，内圈回到「取下一个工具调用」
d.edge(more, next_call, "是", src="L", dst="L", points=[(85, 1191), (85, 746)])
d.edge(more, full, "否", src="B", dst="L", points=[(mx, 1290), (60, 1290), (60, 401)], label_offset=-0.8)

d.edge(approve, wait, "唤醒", src="L", dst="RT")
d.edge(cancel, wait, "中断等待", src="L", dst="RB", dashed=True, points=[(615, 1003), (615, 883)])

y = d.panel(
    40,
    1370,
    860,
    "挂起与恢复",
    [
        "await 期间执行器不占线程，事件循环照常处理别的请求；确认请求到来时，用 ActiveRuns 里存的 resolve 把它唤醒。",
        "reject 时不执行工具，写 tool.failed（tool_rejected），错误作为工具结果交给模型，任务继续。",
        "参数不合法、工具不存在、工具出错也这样处理；只有工具超时会让任务 failed。",
        "等待靠的是进程内存：服务重启后没人能唤醒它，启动时改为 failed（server_restarted）。",
    ],
)
d.legend(
    40,
    y + 24,
    [("peach", "起点"), ("apricot", "判断"), ("lav", "处理"), ("key", "挂起点"), ("ok", "成功"), ("bad", "失败"),
     ("edge-dashed", "取消")],
)
d.footer(40, y + 60, "读图：左栏自上而下是执行器的一步；左侧两条线回到上方，分别是处理下一个工具和进入下一步。")

export(d, NAME)
