"""一条候选连线依次经过哪些检查。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=18, sub_size=15, edge_label_size=16)
output = Path(__file__).with_suffix("")
diagram = Diagram("一条连线的检查顺序", "先查便宜的，最后才走整张图", scheme="macaron")

checks = [
    ("两个端口都存在吗", "输出找 outputs，输入找 inputs", "否", "端口不存在"),
    ("两端是同一个节点吗", None, "是", "连到自己"),
    ("数据类型能接吗", "相同，或登记过可以转换", "否", "类型不一致"),
    ("这对端口已经连着吗", "先去掉正在改接的那条线", "是", "重复"),
    ("输入端口还能再接吗", "many 不限，否则最多一条", "否", "接满了"),
    ("目标能走回源吗", "沿已有连线往下游走", "是", "成环"),
]
start = diagram.box(100, 110, 300, 50, "候选连线", role="peach", shape="pill")
previous, label = start, None
y = 190
for question, detail, bad, reason in checks:
    ask = diagram.box(60, y, 380, 66, question, detail, role="lav")
    diagram.edge(previous, ask, label, src="B", dst="T")
    refuse = diagram.box(560, y + 8, 170, 50, reason, role="bad")
    diagram.edge(ask, refuse, bad, src="R", dst="L")
    label = "否" if bad == "是" else "是"
    previous = ask
    y += 102
done = diagram.box(100, y, 300, 50, "可以连接", role="mint", shape="pill")
diagram.edge(previous, done, label, src="B", dst="T")

diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
