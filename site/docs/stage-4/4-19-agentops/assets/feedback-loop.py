"""配图：从一条反馈到新版上线。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "从一条反馈到新版上线",
    "实线是顺利的走法，虚线是退回去的走法",
    scheme="macaron",
)

STEPS = (
    (48, 130, "① 找到记录", "用 trace_id 查追踪", "lav"),
    (356, 130, "② 复现", "同一版提示词再跑", "lav"),
    (664, 130, "③ 写成评测题", "问题加标准答案", "lav"),
    (664, 300, "④ 改提示词", "所有的题都重跑", "soft"),
    (356, 300, "⑤ 过门槛", "gate，在 CI 里跑", "peach"),
    (48, 300, "⑥ 灰度", "先给 10% 的用户", "soft"),
    (48, 470, "⑦ 全部上线", "指标和告警盯着", "mint"),
)
nodes = [d.box(x, y, 236, 80, title, sub, role=role, size=19) for x, y, title, sub, role in STEPS]
SIDES = (("R", "L"), ("R", "L"), ("B", "T"), ("L", "R"), ("L", "R"), ("B", "T"))
for first, second, (src, dst) in zip(nodes, nodes[1:], SIDES, strict=False):
    label = "放行" if second is nodes[5] else None
    d.edge(first, second, label, src=src, dst=dst, key=True)
d.edge(nodes[4], nodes[3], src="B", dst="B", dashed=True, points=[(474, 420), (782, 420)])
d.text(500, 424, 260, 26, "阻止：接着改", size=15, align="center")
d.edge(nodes[5], nodes[0], "变差：回滚，再查", src="T", dst="B", dashed=True)

d.footer(356, 500, "第 ③ 步的题留在评测集里，以后每一版都要过。", w=560)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
