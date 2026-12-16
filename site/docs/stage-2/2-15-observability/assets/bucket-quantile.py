"""配图：从分桶估算 P95——累计计数找到排名落在哪个桶，再在桶里按均匀分布插值。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "bucket-quantile")

d = LessonDiagram(
    "从分桶估算 P95",
    "100 个样本：60 个约 0.05 秒、30 个约 0.3 秒、10 个约 0.7 秒；桶的上界是 0.1、0.5、1 秒",
    scheme="macaron",
)

# 左边：各桶的累计计数（Prometheus 输出的就是累计值）
X0, Y_BASE, H_PER = 140, 520, 3.6  # 计数 1 对应 3.6 像素
BAR_W, GAP = 120, 36
buckets = [("le=\"0.1\"", "[0, 0.1]", 60, 60), ("le=\"0.5\"", "(0.1, 0.5]", 30, 90), ("le=\"1\"", "(0.5, 1]", 10, 100), ("le=\"+Inf\"", "(1, +Inf)", 0, 100)]
d.line(X0 - 20, Y_BASE, X0 + 4 * (BAR_W + GAP), Y_BASE, color=d.t.stroke("ext"), width=1)
for i, (le, span, own, total) in enumerate(buckets):
    x = X0 + i * (BAR_W + GAP)
    d.box(x, Y_BASE - total * H_PER, BAR_W, total * H_PER, "", role="mint")
    if own > 0:
        d.box(x, Y_BASE - total * H_PER, BAR_W, own * H_PER, f"+{own}" if own >= 20 else "", role="lav" if i != 2 else "apricot", size=SMALL)
    d.text(x - 10, Y_BASE + 8, BAR_W + 20, 24, le, size=SMALL, align="center")
    d.text(x - 10, Y_BASE + 32, BAR_W + 20, 24, span, size=SMALL, color=d.t.muted, align="center")
    d.text(x - 10, Y_BASE + 58, BAR_W + 20, 24, f"累计 {total}", size=SMALL, bold=True, align="center")

# 排名 95 的横线
rank_y = Y_BASE - 95 * H_PER
d.line(X0 - 20, rank_y, X0 + 2 * (BAR_W + GAP) + BAR_W / 2, rank_y, color=d.t.line, width=2, dashed=True)
d.text(X0 - 130, rank_y - 14, 106, 28, "排名 95", size=SMALL, bold=True, color=d.t.line, align="right")
third = X0 + 2 * (BAR_W + GAP)
d.box(third + BAR_W / 2 - 7, rank_y - 7, 14, 14, "", role="key", shape="circle")

# 右边：算法
PX = X0 + 4 * (BAR_W + GAP) + 40
d.panel(
    PX,
    150,
    420,
    "P95 怎么算",
    [
        "① 排名：100 × 0.95 = 95，要找排在第 95 位的样本。",
        "② 找桶：累计计数第一次 ≥ 95 的是 le=\"1\"，样本在 (0.5, 1] 里。",
        "③ 插值：这个桶有 10 个样本，前面已经有 90 个；假设它们在 0.5～1 之间均匀分布，第 95 个在第 5/10 处。",
        "P95 ≈ 0.5 + (1 − 0.5) × 5 / 10 = 0.75 秒",
    ],
)
d.panel(
    PX,
    400,
    420,
    "精度和例外",
    [
        "真实的 P95 可能是 0.5～1 之间的任何值，桶越细越准。",
        "落进 +Inf 桶时只知道「比 1 大」，只能返回 1。",
    ],
    kind="soft",
)
d.legend(X0 - 20, Y_BASE + 96, [("lav", "这个桶新增的样本"), ("mint", "前面的桶累计下来的"), ("apricot", "P95 落在的桶")])
d.footer(
    40,
    Y_BASE + 136,
    "读图：/metrics 只输出每个桶的累计计数；监控系统把各实例的计数相加、按时间窗口相减后，再用同一个算法估算 P95。",
    w=PX + 420 - 40,
)
export(d, NAME)
