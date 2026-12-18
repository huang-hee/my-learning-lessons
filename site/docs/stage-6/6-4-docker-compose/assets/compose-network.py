"""绘制 Compose 的宿主机入口和依赖关系。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=23, sub_size=19, edge_label_size=18)

output = Path(__file__).resolve().with_suffix("")
diagram = Diagram(
    "请求方向与启动顺序",
    "宿主机只访问网关，Compose 从目录服务开始启动",
    scheme="macaron",
)

client = diagram.box(44, 140, 326, 68, "宿主机终端", "curl 访问本机回环端口", role="ext")
diagram.group(24, 264, 712, 465, "Compose 项目的默认网络")
gateway = diagram.box(44, 310, 326, 76, "gateway", "宿主机端口映射到 :8080", role="key")
backend = diagram.box(44, 450, 326, 76, "backend", "用 catalog:8080 读制度", role="peach")
catalog = diagram.box(44, 590, 326, 76, "catalog", "初始化完成后提供制度", role="lav")
diagram.edge(client, gateway, "宿主机入口", src="B", dst="T")
diagram.edge(gateway, backend, "backend:8080", src="B", dst="T")
diagram.edge(backend, catalog, "catalog:8080", src="B", dst="T")

diagram.sticky(
    404,
    347,
    306,
    223,
    "catalog 健康后启动 backend。后端健康后启动 gateway。",
    role="note",
    size=21,
)

diagram.legend(40, 773, [("edge", "HTTP 请求"), ("note", "启动时的健康门槛")])
diagram.footer(40, 814, "运行中每次查询重新连接上游，目录恢复后网关可以继续处理请求。")
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000))
