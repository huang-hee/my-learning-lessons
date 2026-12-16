"""配图：源出错时，.pipe() 只有出错的源被关闭，pipeline 关闭所有的流并把错误交给调用方。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pipe-vs-pipeline")

d = Diagram(
    "源出错时：.pipe() 和 pipeline",
    "同样是源读到一半出错，其他的流有没有被关闭、错误有没有交给调用方",
    scheme="macaron",
)

X0, W, GAP = 40, 200, 56


def row(y, label, states, result, result_role):
    d.text(X0, y - 34, 600, 26, label, size=16, bold=True)
    boxes = []
    for i, (title, sub, role) in enumerate(states):
        boxes.append(d.box(X0 + i * (W + GAP), y, W, 70, title, sub, role=role))
    for a, b in zip(boxes, boxes[1:]):
        d.edge(a, b, src="R", dst="L")
    d.box(X0 + 3 * (W + GAP), y, W, 70, "调用方", result, role=result_role)
    d.edge(boxes[-1], d.cells[-1].get("id"), src="R", dst="L", dashed=True)


row(
    140,
    "source.pipe(gzip).pipe(target)",
    [("源", "出错，自己销毁", "bad"), ("gzip", "开着，等不到结束", "pending"), ("目标", "开着，句柄不释放", "pending")],
    "等 finish 的 Promise\n永远等不到",
    "bad",
)
row(
    300,
    "await pipeline(source, gzip, target)",
    [("源", "出错，自己销毁", "bad"), ("gzip", "被 pipeline 销毁", "ok"), ("目标", "被 pipeline 销毁", "ok")],
    "Promise 以\n源的错误拒绝",
    "ok",
)
d.sticky(
    X0,
    396,
    4 * W + 3 * GAP,
    58,
    "目标出错时也一样：.pipe() 只是断开连接，源停在那里不关；pipeline 把所有的流都销毁。\npipeline 的最后一个参数传 { signal }，取消时也是同样的收尾。",
    role="note",
    size=14,
)
d.legend(X0, 476, [("bad", "出错"), ("pending", "还开着"), ("ok", "已关闭 / 错误交给调用方")])
d.footer(X0, 508, "读图：每一行从左往右是数据的方向，最右边是调用 exportMessages 的代码拿到的结果。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
