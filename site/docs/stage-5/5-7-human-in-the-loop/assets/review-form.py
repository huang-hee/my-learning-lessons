"""给审批页面的真实截图加标注：审核人在点「同意」之前看到什么。

review-capture.jpg 是参考答案页面里改过正文、交还审批之后的截图，按原像素的一半摆放。
"""

import base64
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
d = Diagram("屏幕上是什么，就执行什么", "正文改过、已经交还审批", scheme="macaron")

data = base64.b64encode((output.parent / "review-capture.jpg").read_bytes()).decode()
X, Y = 32, 116
d.vertex("", f"shape=image;imageAspect=0;image=data:image/jpeg,{data};", X, Y, 668, 445)

notes = [
    (20, 56, "标题写明操作和对象，\n焦点从上一项过来时落在这里"),
    (150, 78, "完整的参数，不折叠。\n点同意时，\n这里的内容整份提交"),
    (264, 56, "改了哪一项、\n原来是什么"),
    (334, 34, "按服务端的钟倒计时"),
    (378, 56, "按钮写会发生的事。\n拒绝在同意之前"),
]
for top, height, text in notes:
    d.box(756, Y + top, 262, height, text, role="note", size=16, bold=False)
    d.line(750, Y + top + height / 2, 706, Y + top + height / 2, arrow="block")

d.footer(32, Y + 464, "读图：删除这类不能恢复的操作，点「同意删除」之后还要在对话框里再确认一次。")
source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
