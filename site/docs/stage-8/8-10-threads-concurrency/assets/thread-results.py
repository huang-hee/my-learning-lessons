"""绘制并行核对与结果回收，依赖 diagram-kit 的 drawio_kit。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=31, subtitle_size=19, node_size=21, sub_size=17, edge_label_size=18)
output = Path(__file__).resolve().with_suffix("")
diagram = Diagram("并行核对如何收尾", "两条工作线程共享只读输入，各自发送结果", scheme="macaron")

input_batch = diagram.box(167, 120, 320, 72, "输入申请与核对函数", "共享借用", role="apricot")
first = diagram.box(46, 255, 247, 78, "工作线程 A", "核对位置 0、2、4 …", role="mint")
second = diagram.box(361, 255, 247, 78, "工作线程 B", "核对位置 1、3、5 …", role="mint")
channel = diagram.box(167, 404, 320, 76, "结果通道", "位置与单条结果", role="lav")
collect = diagram.box(167, 555, 320, 118, "协调线程", "收完消息 → join 两条线程\n按位置归位，或返回批次错误", role="peach")

diagram.edge(input_batch, first, src=(0.2, 1), dst=(0.5, 0))
diagram.edge(input_batch, second, src=(0.8, 1), dst=(0.5, 0))
diagram.edge(first, channel, "发送", src=(0.5, 1), dst=(0.2, 0))
diagram.edge(second, channel, "发送", src=(0.5, 1), dst=(0.8, 0))
diagram.edge(channel, collect, "发送端全释放后收尾", src=(0.5, 1), dst=(0.5, 0))

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
