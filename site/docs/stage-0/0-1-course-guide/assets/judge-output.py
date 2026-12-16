"""配图：判题输出逐段怎么读。输出取自起始代码的真实判题结果（pnpm lesson test 0.1）。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import html
import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "judge-output")
MONO = "Menlo, Consolas, Source Code Pro, PingFang SC, Microsoft YaHei, monospace"

TOKENS.update(edge_label_size=13)

d = Diagram("判题输出怎么读", "起始代码的真实判题结果，从上往下逐段读", scheme="macaron")
t = d.t

# 每一行：文字、颜色角色（None 为正文色）、标注编号
LINES = [
    ("判题 0.1 这套课程怎么用 · 你的代码（workspace/0.1）", None, 1),
    ("正在判题，通常不到 1 分钟……", "muted", None),
    ("", None, None),
    ("没满足的要求（2 条）：", None, 2),
    ("  ✗ 名字首尾的空白会去掉，中间的空格保留", "bad", None),
    ("  ✗ 名字为空或只有空白时，用「同学」代替", "bad", None),
    ("", None, None),
    ("已满足的要求（1 条）：", None, None),
    ("  ✓ 返回「你好，名字！」形式的问候语", "ok", None),
    ("", None, None),
    ("没满足的原因：", None, 3),
    ("  ✗ 名字首尾的空白会去掉，中间的空格保留", "bad", None),
    ('    说明：greet("  小明  ") 应该先去掉名字首尾的空白……', None, None),
    ('    期望："你好，小明！"', None, 4),
    ('    实际："你好，  小明  ！"', None, None),
    ("", None, None),
    ("  ✗ 名字为空或只有空白时，用「同学」代替", "bad", None),
    ("    （说明、期望、实际，与上一条同样的三行，略）", "muted", None),
    ("", None, None),
    ("3 条要求中 1 条满足，2 条没满足。改完再运行 pnpm lesson test 0.1", None, 5),
    ("加 --verbose 可以看到全部要求、堆栈和测试工具的原始输出。", "muted", None),
    ("[ELIFECYCLE] Command failed with exit code 1.", "muted", 6),
]
NOTES = {
    1: "判的是哪节课、哪份代码：你的代码在 workspace/0.1",
    2: "先列没满足的要求，再列已满足的；每条要求就是判题的一个用例",
    3: "没满足的每一条都给出原因：说明这条要求是什么",
    4: "期望是正确结果，实际是你的代码给出的。引号让空格看得见",
    5: "结论：几条满足、几条没有；全部满足时退出码为 0",
    6: "pnpm 附带的提示：命令以退出码 1 结束，不是程序崩溃",
}

X, Y0, ROW, BOX_W = 40, 130, 34, 640
d.vertex("", f"rounded=1;arcSize=10;absoluteArcSize=1;fillColor={t.soft};strokeColor={t.border};", X, Y0 - 16, BOX_W, len(LINES) * ROW + 32)

NOTE_X, NOTE_W = X + BOX_W + 64, 380
for i, (text, role, mark) in enumerate(LINES):
    y = Y0 + i * ROW
    color = {"bad": t.stroke("bad"), "ok": t.stroke("ok"), "muted": t.muted}.get(role or "", t.text)
    if text:
        d.vertex(
            html.escape(text).replace(" ", "&nbsp;"),
            f"text;html=1;align=left;verticalAlign=middle;whiteSpace=nowrap;fontFamily={MONO};fontSize=17;fontColor={color};",
            X + 20, y, BOX_W - 40, ROW,
        )
    if mark is not None:
        badge = d.badge(X + BOX_W + 14, y + 2, mark, size=30)
        note = d.box(NOTE_X, y - 14, NOTE_W, 62, NOTES[mark], role="note", size=16, bold=False, align="left")
        d.edge(badge, note, src="R", dst="L", arrow="none")

bottom = Y0 + len(LINES) * ROW + 40
d.legend(
    40,
    bottom,
    [
        (("color", t.stroke("bad")), "没满足"),
        (("color", t.stroke("ok")), "已满足"),
        ("note", "这一段怎么读"),
    ],
)
d.footer(40, bottom + 32, "读图：左边是终端里的真实输出，右边按编号解释每一段；改代码时先看第 3、4 段。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
