"""差旅制度服务的证据检查顺序。依赖 diagram-kit 的 drawio_kit。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17, edge_label_size=16)
name = Path(__file__).with_name("diagnostic-path")

diagram = Diagram("差旅制度服务的排查顺序", "从服务端状态查到客户端结果", scheme="macaron")
stages = [
    ("进程", "ps：本次服务的 PID 还在吗", "peach"),
    ("监听", "ss / lsof：PID、地址和端口一致吗", "lav"),
    ("域名解析", "dig：查询的名字能返回目标地址吗", "mint"),
    ("TCP", "curl -v：有没有出现 Connected", "lav"),
    ("HTTP 与业务", "状态、库、文档、版本和限额", "key"),
]
previous = None
for index, (title, sub, role) in enumerate(stages):
    current = diagram.box(40, 118 + 106 * index, 500, 72, title, sub, role=role)
    if previous is not None:
        diagram.edge(previous, current, src="B", dst="T")
    previous = current
diagram.footer(40, 645, "前一项有证据再向下。修复后从同一目标重新取证。")
diagram.save(str(name) + ".drawio")
diagram.export(str(name) + ".drawio", str(name) + ".png", scale=diagram.scale_for(4200))
