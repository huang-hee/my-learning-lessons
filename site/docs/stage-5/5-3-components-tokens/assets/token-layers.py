"""主按钮的底色经过三层令牌取到颜色。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=17, sub_size=15, edge_label_size=15)
d = Diagram("主按钮的底色是怎么取到的", "上一层引用下一层；切换主题时，只有中间一层改指向", scheme="macaron")
for y, name, who in [
    (110, "第三层　组件", "写组件的人改"),
    (262, "第二层　语义", "加主题时改"),
    (414, "第一层　原料", "换品牌色时改"),
]:
    d.group(40, y, 780, 124)
    d.text(58, y + 34, 130, 26, name, size=17, bold=True)
    d.text(58, y + 62, 130, 24, who, size=15)
bg = d.box(206, 134, 270, 76, "--button-bg", "variant=\"primary\" 时取它", role="key")
text = d.box(526, 134, 270, 76, "--button-text", "同一个变体的文字", role="key")
sbg = d.box(206, 286, 270, 76, "--action-bg", "主要操作的底色", role="lav")
stext = d.box(526, 286, 270, 76, "--action-text", "主要操作上的文字", role="lav")
raw = [
    d.box(196, 438, 136, 76, "--teal-700", "#006653", role="peach"),
    d.box(350, 438, 136, 76, "--teal-300", "#87e6ca", role="mint"),
    d.box(516, 438, 136, 76, "--slate-0", "#ffffff", role="peach"),
    d.box(670, 438, 136, 76, "--slate-950", "#10202b", role="mint"),
]
d.edge(bg, sbg, src="B", dst="T")
d.edge(text, stext, src="B", dst="T")
d.edge(sbg, raw[0], src="BL", dst="T", points=[(273, 400), (264, 400)])
d.edge(sbg, raw[1], src="BR", dst="T", dashed=True, points=[(409, 400), (418, 400)])
d.edge(stext, raw[2], src="BL", dst="T", points=[(593, 400), (584, 400)])
d.edge(stext, raw[3], src="BR", dst="T", dashed=True, points=[(729, 400), (738, 400)])
d.legend(206, 556, [("edge", "浅色主题下的引用"), ("edge-dashed", "深色主题下的引用")])
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4200))
