"""配图：控制器、服务、仓储三层各管什么，调用方向向下、依赖方向朝内。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "layers")

d = Diagram("三层各管什么，谁依赖谁", "调用从上往下；仓储接口由服务层定义，存储实现反过来依赖它", scheme="macaron")

W = 1120
d.band(40, 130, W, 130, "控制器", "http/")
d.band(40, 290, W, 150, "服务层", "不碰 HTTP 和存储")
d.band(40, 470, W, 130, "仓储实现", "repositories/")

routes = d.box(190, 155, 280, 80, "routes.ts", "读请求、检查格式、转成 JSON", role="peach")
app = d.box(580, 155, 560, 80, "app.ts · buildApp", "接上鉴权、请求编号，注册路由", role="peach")
service = d.box(190, 320, 280, 90, "session-service.ts", "标题规则、归属、翻页游标", role="lav")
repo = d.box(580, 320, 560, 90, "SessionRepository", "session-repository.ts：服务层要的六个方法", role="key")
memory = d.box(580, 500, 170, 76, "memory.ts", "内存", role="mint")
sqlite = d.box(775, 500, 170, 76, "sqlite.ts", "SQLite", role="mint")
pg = d.box(970, 500, 170, 76, "PostgreSQL", "2.9 写", role="mint")

d.edge(app, routes, "注册", src="L", dst="R")
d.edge(routes, service, "调用", src="B", dst="T")
d.edge(service, repo, "只认接口", src="R", dst="L")
for box, x in ((memory, 665), (sqlite, 860), (pg, 1055)):
    d.edge(box, repo, "实现" if box == sqlite else None, src="T", dst=((x - 580) / 560, 1), dashed=True)

d.text(40, 620, W, 60,
       "读图：实线是调用，虚线是「实现了这个接口」。存储实现依赖服务层定义的接口，而不是服务层依赖存储：换存储只动最下面一层。",
       size=15, color=d.t.muted, valign="top")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
