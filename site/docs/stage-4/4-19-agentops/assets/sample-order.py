"""配图：任务有了结论，先算指标，再决定留不留追踪。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。把 diagram-kit 的 scripts
目录加入 PYTHONPATH 后运行，在本目录生成同名 .drawio 和 .png。
"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, sub_size=17, edge_label_size=17)

stem = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "先算指标，再决定留哪些追踪",
    "三种数据留多久、给谁看，分开定",
    scheme="macaron",
)

done = d.box(48, 268, 170, 84, "有了结论", "每一段都在", role="lav", size=19)
count = d.box(290, 130, 220, 80, "算进指标", "每一次任务都算", role="soft", size=19)
pick = d.box(290, 270, 220, 80, "出错或拒答？", "keep", role="peach", size=19)
agree = d.box(290, 410, 220, 80, "用户同意存正文？", "单独问", role="peach", size=19)
metrics = d.box(660, 130, 240, 80, "指标", "很小，可以留一年", role="mint", size=19)
traces = d.box(660, 270, 240, 80, "追踪", "没有正文，留 30 天", role="mint", size=19)
bundle = d.box(660, 410, 240, 80, "完整记录", "有正文，到期就删", role="mint", size=19)

d.edge(done, count, src="T", dst="L", points=[(133, 170)])
d.edge(done, pick, src="R", dst="L")
d.edge(done, agree, src="B", dst="L", points=[(133, 450)])
d.edge(count, metrics, src="R", dst="L")
d.edge(pick, traces, "全留", src="R", dst="L", key=True)
d.edge(agree, bundle, "同意才存", src="R", dst="L")
d.text(520, 316, 132, 44, "其他留 10%", size=17, align="center")

d.text(48, 516, 860, 30, "如果先采样再算，留下的大多是出错的任务，失败率会高出好几倍。", size=18)
d.save(str(stem.with_suffix(".drawio")))
d.export(
    str(stem.with_suffix(".drawio")), str(stem.with_suffix(".png")), scale=d.scale_for(4000)
)
