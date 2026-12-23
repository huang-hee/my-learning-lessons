"""同一个操作在主线程上占用的时间条，改前改后按同一比例画。数据来自生产构建、CPU 降速 4 倍时的一次录制。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14, band_size=15, edge_label_size=14)
output = Path(__file__).with_suffix("")
d = Diagram("主线程在 150 毫秒里做了什么", "生产构建，CPU 降速 4 倍。每一条左端是按键或片段到达的时刻", scheme="macaron")

LEFT, SCALE, HEIGHT = 40, 4.9, 34
strips = [
    ("改前　筛选框里打第 1 个字母，约 67 毫秒后才看到字", [(0, 62), (62, 5), (67, 1), (75, 1), (89, 1)], 67),
    ("改后　打第 1 个字母，先显示字，再搜索", [(0, 6.5), (16.7, 2.4), (19.1, 54.7), (73.9, 2)], 19),
    ("改后　打第 4 个字母，文字已经缓存", [(0, 4.5), (4.5, 4), (14, 1)], 9),
    ("改前　回答生成中，筛选框里留着关键词", [(0, 3.5), (3.7, 47.6), (51.8, 2), (53.7, 46.6), (100.8, 2), (102.9, 47)], None),
    ("改后　回答生成中，筛选框里留着关键词", [(x, 6) for x in (0, 16, 33.3, 49.8, 66.5, 83.2, 100.3, 116.9, 133.2)], None),
]
y = 112
for title, tasks, shown in strips:
    d.text(LEFT, y, 720, 24, title, size=16, bold=True)
    y += 28
    d.box(LEFT, y, 150 * SCALE, HEIGHT, "", role="soft")
    for start, length in tasks:
        long = length > 40
        label = f"搜索 {length:.0f} ms" if long else ""
        d.box(LEFT + start * SCALE, y, max(4, length * SCALE), HEIGHT, label, role="bad" if long else "mint", size=15)
    if shown:
        d.line(LEFT + shown * SCALE, y - 4, LEFT + shown * SCALE, y + HEIGHT + 6, width=3)
    y += HEIGHT + 18
for tick in (0, 50, 100, 150):
    d.text(LEFT + tick * SCALE - 30, y - 6, 60, 20, f"{tick} ms", size=14, align="center")
d.legend(LEFT, y + 24, [("bad", "把步骤转成文字并搜索"), ("mint", "其余工作"), ("soft", "空闲")])
d.footer(LEFT, y + 60, "读图：竖线是字显示出来的时刻。空闲越多，点击和打字越能马上得到处理。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
