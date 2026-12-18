"""配图：从候选连线的目标沿已有连线寻找源节点。"""

import os
import sys
from pathlib import Path

if path := os.environ.get("DIAGRAM_KIT_SCRIPTS"):
    sys.path.insert(0, path)

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=28, node_size=22, sub_size=16, edge_label_size=17)

d = Diagram("一根反向连线会带来什么", "已有路径从核对地区经过核对金额到起草通知", scheme="macaron")
d.band(30, 120, 760, 310, "节点依赖", "端口类型相同也要检查图结构")

region = d.box(190, 170, 220, 56, "核对地区", "候选目标｜输入 上游结论", role="lav")
amount = d.box(190, 273, 220, 56, "核对金额", "沿已有连线访问的节点", role="lav")
notice = d.box(190, 375, 220, 56, "起草通知", "候选源｜输出 复核请求", role="lav")

d.edge(region, amount, src="B", dst="T")
d.edge(amount, notice, src="B", dst="T")
d.edge(notice, region, "候选连线", src="R", dst="R", points=[(574, 403), (574, 198)], dashed=True)
d.legend(36, 467, [("edge", "已有连线"), ("edge-dashed", "待校验")])
d.footer(36, 506, "读图：目标已经能到达源，接上虚线就会成环。")

base = Path(__file__).resolve().with_suffix("")
d.save(str(base.with_suffix(".drawio")))
d.export(str(base.with_suffix(".drawio")), str(base.with_suffix(".png")), scale=d.scale_for(4000))
