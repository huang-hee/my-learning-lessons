"""展示集群内客户端经 Service 找到就绪副本的请求路径。"""

import os
import sys
from pathlib import Path

if "DIAGRAM_KIT_SCRIPTS" in os.environ:
    sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import Diagram, TOKENS  # noqa: E402

TOKENS.update(node_size=20, sub_size=16, edge_label_size=16)
d = Diagram("同一个 Service，新旧 Pod 交接", "坏版已运行，就绪失败期间由旧版接请求", scheme="macaron")

d.group(30, 116, 620, 418, "临时 kind 集群", label_size=17)
client = d.box(206, 156, 268, 62, "集群内客户端", "GET /policy", role="ext")
service = d.box(206, 261, 268, 68, "Service · travel-policy:80", "选择 app=travel-policy", role="peach")
old = d.box(64, 407, 242, 76, "v2 Pod × 2 · 就绪", "8080 可接单", role="lav")
bad = d.box(374, 407, 242, 76, "bad Pod · 未就绪", "/readyz 返回 503", role="lav")

d.edge(client, service, "稳定入口", src="B", dst="T")
d.edge(service, old, "转发请求到 8080", src="BL", dst="T", points=[(272, 361), (185, 361)])
d.edge(service, bad, "匹配标签，等待就绪", src="BR", dst="T", points=[(410, 361), (495, 361)], dashed=True)
d.legend(30, 552, [("edge", "请求路径"), ("edge-dashed", "尚未接流量")])
d.footer(30, 580, "读图：两个 v2 Pod 继续接单。坏版 Pod 仍在等待就绪。")

stem = Path(__file__).resolve().with_suffix("")
drawio = str(stem.with_suffix(".drawio"))
d.save(drawio)
d.export(drawio, str(stem.with_suffix(".png")), scale=d.scale_for(4000))
