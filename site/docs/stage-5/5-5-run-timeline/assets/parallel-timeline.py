"""给时间线页面的真实截图加标注：并行的工具调用和子任务。

parallel-capture.jpg 是参考答案页面「并行核算与子任务」的截图，按原像素的一半摆放。
"""

import base64
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15, edge_label_size=15)
output = Path(__file__).with_suffix("")
d = Diagram("并行的工具调用和子任务", "横条画出每一段从什么时候开始、到什么时候结束", scheme="macaron")

data = base64.b64encode((output.parent / "parallel-capture.jpg").read_bytes()).decode()
X, Y = 32, 116
d.vertex("", f"shape=image;imageAspect=0;image=data:image/jpeg,{data};", X, Y, 630, 512)

notes = [
    (58, 56, "横条按任务的起点对齐，\n重叠的部分就是并行"),
    (188, 56, "还没结束的一段\n跟着时钟变长"),
    (372, 78, "delegate 另起了一个任务：\n同一个组件再渲染一层，\n有自己的起点和总时长"),
]
for top, height, text in notes:
    note = d.box(712, Y + top, 236, height, text, role="note", size=16, bold=False)
    d.line(706, Y + top + height / 2, 668, Y + top + height / 2, arrow="block")

d.footer(32, Y + 530, "读图：calculator 从 200 ms 到 900 ms，slow_task 从 250 ms 开始，两次调用有 650 ms 同时在执行。")
source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
