"""配图：网关的两个端口与 Python 容器的数据卷。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=16, edge_label_size=16)
name = Path(__file__).resolve().with_suffix("")
d = Diagram("差旅制度核对的容器部署", "宿主机看到网关端口，制度服务通过容器网络访问", scheme="macaron")

d.group(40, 224, 580, 267, "本次实验的 bridge 网络", dashed=True, label_size=17)
host = d.box(163, 124, 334, 64, "宿主机上的 curl", "请求 127.0.0.1:随机端口", role="ext")
gateway = d.box(163, 258, 334, 64, "Node 网关容器", "容器内监听 0.0.0.0:3000", role="peach")
policy = d.box(163, 402, 334, 64, "Python 制度容器", "容器内监听 0.0.0.0:8000", role="lav")
volume = d.box(163, 543, 334, 64, "本次实验的命名卷", "保留 reviews.sqlite3 文件", role="mint")

d.edge(host, gateway, "端口发布 → 3000", src="B", dst="T", label_offset=-0.58)
d.edge(gateway, policy, "http://policy:8000", src="B", dst="T")
d.edge(policy, volume, "挂载到 /data", src="B", dst="T", dashed=True)
d.legend(40, 634, [("edge", "HTTP 请求"), ("edge-dashed", "数据挂载")])
d.footer(40, 665, "重建 Python 容器后，只要挂回同一卷，就能回读核对记录。", w=575)
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
