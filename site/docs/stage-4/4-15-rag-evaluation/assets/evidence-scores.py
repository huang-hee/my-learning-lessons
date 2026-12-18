"""同一道住宿金额题，检索、引用和人工忠实度分别看哪里。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16)
name = Path(__file__).with_suffix("")
d = Diagram("同一道题的三项判断", "问题　现行制度下每晚住宿能报多少？", scheme="macaron")

for y, label, detail, score, reason in [
    (125, "检索", "前两项含现行版住宿标准", "召回 1/1", "命中标准证据"),
    (235, "引用", "引文逐字对应现行版的 650 元", "引用通过", "位置与文本相符"),
    (345, "回答", "回答写成了每晚 6500 元", "支持 0/1", "证据缺乏支持"),
]:
    d.band(40, y, 670, 90, label, label_w=105)
    left = d.box(160, y + 15, 305, 60, detail, role="lav", size=19)
    right = d.box(525, y + 15, 165, 60, score, reason, "mint")
    d.edge(left, right, src="R", dst="L")

d.footer(40, 465, "读图：先看到召回和引用通过，再看人工核对金额为什么失败。", w=670)
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4096))
