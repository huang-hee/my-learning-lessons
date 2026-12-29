"""配图：入口延迟从哪里计到哪里。流式计到首个业务事件，异步计到回执，超时没有应答。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14, band_size=16, panel_size=15, subtitle_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "timing-points")

d = Diagram("入口延迟计到哪里为止", "横轴是客户端的时间，从发出请求开始；深色那段计入延迟", scheme="macaron")

X0, SCALE = 60, 0.56  # 1 毫秒画 0.56 像素


def at(ms):
    return X0 + ms * SCALE


def lane(y, title, marks, counted, total, rest, role="key"):
    """marks：[(毫秒, 上方的说明, 是不是停表的点)]；counted 以前计入延迟，之后到 total 不计"""
    d.group(28, y, 744, 150)
    d.text(44, y + 8, 700, 26, title, size=16, bold=True)
    bar = y + 78
    d.box(at(0), bar, counted * SCALE, 26, "", role=role)
    if total > counted:
        d.box(at(counted), bar, (total - counted) * SCALE, 26, rest, role="ext", size=14, bold=False)
    for ms, label, stop, width, align in marks:
        x = at(ms)
        d.line(x, bar - 14, x, bar + 26, width=2.5 if stop else 1.5, dashed=not stop)
        left = {"left": x - 4, "center": x - width / 2, "right": x - width}[align]
        d.text(left, bar - 40, width, 24, label, size=14, bold=stop, align=align)
    return bar


bar = lane(112, "流式：/answers", [(0, "发出请求", False, 80, "left"), (308, "首个业务事件 308 ms", True, 170, "center"), (911, "全部收完 911 ms", False, 130, "center")], 308, 911, "继续生成，不计入入口延迟")
d.text(at(0), bar + 32, 640, 24, "响应头 10 ms 就到了，保活注释也到了，用户还什么都没看到，都不停表", size=14)

bar = lane(278, "异步：/tasks", [(0, "发出", False, 40, "left"), (83, "回执 202，83 ms", True, 140, "left"), (560, "后台做完", False, 90, "center")], 83, 560, "任务在后台执行，单独统计")
d.text(at(0), bar + 32, 640, 24, "收到 runId 就停表，做完要多久是另一项指标", size=14)

bar = lane(444, "没有应答：/stuck", [(0, "发出请求", False, 80, "left"), (1200, "客户端超时 1200 ms", True, 150, "right")], 1200, 1200, "", role="bad")
d.text(at(0), bar + 32, 640, 24, "没有正确应答：不进 P95 的样本，留在可用性的分母里", size=14)

d.legend(44, 612, [("key", "计入入口延迟"), ("ext", "不计入"), ("bad", "没有应答")])

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
