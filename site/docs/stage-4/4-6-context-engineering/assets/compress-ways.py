"""配图：同一段历史，用四种办法压缩之后各剩什么。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=14, edge_label_size=15)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "四种压缩办法各剩下什么",
    "每一列是同一段历史：一次提问，四组调用和结果",
    scheme="macaron",
)

CALL, FULL, SHORT = ("lav", "调用"), ("apricot", "结果原文"), ("mint", "编号")
CUT = ("mint", "开头和编号")
COLUMNS = (
    ("原来", [[CALL, FULL]] * 4, "全都在", "放不下时发不出去"),
    ("大结果外存", [[CALL, CUT], [CALL, FULL], [CALL, CUT], [CALL, FULL]], "都能取回", "多几次读取"),
    ("清旧结果", [[CALL, SHORT]] * 2 + [[CALL, FULL]] * 2, "都能取回", "缓存失效一次"),
    ("删最旧的", [None, None, [CALL, FULL], [CALL, FULL]], "删掉的没了", "缓存失效一次"),
    ("写摘要", ["摘要", None, [CALL, FULL], [CALL, FULL]], "只剩摘要写到的", "缓存失效，多一次请求"),
)
WIDTH = 176
for column, (title, groups, left, cost) in enumerate(COLUMNS):
    x = 150 + (WIDTH + 22) * column
    d.box(x, 104, WIDTH, 44, title, role="peach", size=18)
    summarized = groups[0] == "摘要"
    if summarized:
        d.box(x, 162, WIDTH, 40, "摘要，由旧内容写成", role="mint", size=15)
    d.box(x, 214 if summarized else 162, WIDTH, 40, "提问", role="lav", size=15)
    for row, group in enumerate(groups):
        y = 214 + 96 * row
        if group is None:
            d.box(x, y, WIDTH, 84, "已删除", role="pending", size=15, dashed=True)
        elif isinstance(group, str):
            d.box(x, y + 44, WIDTH, 40, "已删除", role="pending", size=15, dashed=True)
        else:
            for part, (role, text) in enumerate(group):
                d.box(x, y + 44 * part, WIDTH, 40, text, role=role, size=15)
    d.text(x, 606, WIDTH, 34, left, size=16, align="center")
    d.text(x, 646, WIDTH, 34, cost, size=16, align="center")

for y, label in ((106, "办法"), (606, "信息"), (646, "代价")):
    d.text(48, y, 92, 34, label, size=16)
for row in range(4):
    d.text(48, 239 + 96 * row, 92, 34, f"第 {row + 1} 组", size=16)

d.footer(48, 700, "调用和它的全部结果是一组，要留一起留，要删一起删。", w=1060)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
