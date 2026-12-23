"""配图：一圈循环里，每个停止条件在哪里检查。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=15, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "每个停止条件在哪里检查",
    "左边是一圈循环，右边是从这一步停下时的 status",
    scheme="macaron",
)

ROWS = (
    ("请求之前", "数步数，算预留", (("step_limit", "步数用完"), ("budget", "钱不够预留"))),
    ("请求模型", "失败就按规则重试", (("failed", "不该重试或重试用完"),)),
    (
        "判断回复",
        "judge_reply",
        (("completed", "说完了"), ("refused", "拒绝"), ("incomplete", "没写完")),
    ),
    (
        "执行工具",
        "结果先放在 pending",
        (("waiting_approval", "等用户确认"), ("uncertain_write", "写入没有回应")),
    ),
    (
        "写进历史",
        "整批一起写",
        (("repeated", "连续几轮都一样"), ("tool_failures", "连续几轮都失败")),
    ),
)

d.group(48, 104, 860, 502, "timeout 和 cancelled：在任何一步都可能发生", dashed=True, label_size=16)
steps = []
for index, (title, sub, stops) in enumerate(ROWS):
    y = 150 + 90 * index
    step = d.box(96, y, 210, 66, title, sub, role="lav", size=19)
    steps.append(step)
    for position, (status, reason) in enumerate(stops):
        role = "mint" if status == "completed" else "peach"
        d.box(352 + 182 * position, y, 172, 66, status, reason, role=role, size=17)
for first, second in zip(steps, steps[1:], strict=False):
    d.edge(first, second, src="B", dst="T")
d.edge(steps[-1], steps[0], src="L", dst="L", key=True, points=[(70, 543), (70, 183)])

d.footer(48, 628, "停在哪一步，历史都是合法的：没收齐结果的回复还在 pending 里，没有写进去。", w=860)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
