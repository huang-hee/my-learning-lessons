"""用 drawio_kit 生成「乱序、重复、缺口、终态之后」四种情况的投影结果对照图。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=17, band_size=17, edge_label_size=17)
output = Path(__file__).with_suffix("")
d = Diagram("同一份记录，四种到达方式", "完整记录共 5 条：1 开始　2 请求计算器　3 计算器完成　4 请求笔记　5 笔记完成", scheme="macaron")

LEFT, STEP, SIZE = 150, 58, 48
rows = [
    ("乱序", [("4", "lav"), ("1", "lav"), ("3", "lav"), ("2", "lav"), ("5", "lav")], "按 1～5 依次应用", "计算器 已完成\n笔记 已完成", "ok"),
    ("重复", [("1", "lav"), ("2", "lav"), ("2", "soft"), ("3", "lav"), ("3", "soft")], "已应用到 3，序号 ≤ 3 的跳过", "计算器 已完成\n只有一行", "ok"),
    ("缺口", [("1", "lav"), ("2", "lav"), ("4", "peach"), ("5", "peach")], "停在 2，4 和 5 先存着", "计算器 状态未知\n提示缺第 3 条", "peach"),
    ("终态之后", [("1", "lav"), ("2", "lav"), ("取消", "key"), ("4", "soft"), ("5", "soft")], "停在取消，后面的记进 illegalEvents", "计算器 已中断\n任务仍是已取消", "lav"),
]
y = 124
for name, events, rule, result, role in rows:
    d.band(32, y, 916, 106, name, label_w=104)
    for index, (text, kind) in enumerate(events):
        d.box(LEFT + index * STEP, y + 29, SIZE if len(text) < 2 else SIZE + 4, SIZE, text, role=kind, size=18)
    middle = d.box(456, y + 20, 252, 66, rule, role="note", size=18, bold=False)
    end = d.box(760, y + 16, 172, 74, result, role=role, size=18)
    d.edge(middle, end, src="R", dst="L")
    y += 118

d.legend(32, y + 8, [("lav", "已应用"), ("peach", "先存着"), ("soft", "不应用")])
d.footer(32, y + 44, "读图：左边是到达的先后，中间是投影怎么处理，右边是页面显示。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
