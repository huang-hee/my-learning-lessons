"""给回放页面的真实截图加标注：两小时的等待怎样压缩。

idle-capture.jpg 是参考答案页面「等了两小时才确认」拖到 2500 ms 时的截图，按原像素的一半摆放。
"""

import base64
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
d = Diagram("播放位置和真实时间分开算", "播放条停在 2500 ms，录制时已经过去 1 小时", scheme="macaron")

data = base64.b64encode((output.parent / "idle-capture.jpg").read_bytes()).decode()
X, Y = 32, 116
d.vertex("", f"shape=image;imageAspect=0;image=data:image/jpeg,{data};", X, Y, 600, 662)

notes = [
    (136, 56, "显示的是真实时间，\n由 realOffset 换算"),
    (206, 78, "滑块的位置是 playMs：\n总长 5050 ms，\n不是两小时"),
    (304, 56, "哪一段压缩过、\n原来多久，写出来"),
    (472, 78, "耗时用回放到的时刻算，\n不用看回放的人\n此刻的时间"),
]
for top, height, text in notes:
    d.box(690, Y + top, 236, height, text, role="note", size=16, bold=False)
    d.line(684, Y + top + height / 2, 638, Y + top + height / 2, arrow="block")

d.footer(32, Y + 680, "读图：第 3 条在 1000 ms，第 4 条在 4000 ms。2500 ms 是这一段的正中，对应等待的第 1 小时。")
source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
