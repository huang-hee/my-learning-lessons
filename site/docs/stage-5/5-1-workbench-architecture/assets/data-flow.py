"""工作台的数据流向和每层状态的位置。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=15, edge_label_size=15)
d = Diagram("数据怎样进来，操作怎样出去", "实线是读到的数据往上走，虚线是用户的操作往下走", scheme="macaron")

d.group(30, 110, 700, 400, "浏览器", label_size=16)
local = d.box(50, 146, 200, 76, "界面本地状态", "草稿、偏好、临时", role="peach")
page = d.box(290, 146, 180, 76, "功能模块", "算出要显示什么", role="key")
url = d.box(510, 146, 200, 76, "URL 状态", "选中什么、筛选条件", role="peach")
server = d.box(120, 288, 220, 76, "服务端状态", "请求缓存，整份替换", role="lav")
stream = d.box(420, 288, 220, 76, "事件流投影", "projection，逐个累积", role="lav")
gateway = d.box(120, 418, 520, 66, "gateway", "带上身份，校验格式，断线重连", role="lav")

d.group(30, 576, 700, 222, "服务端", label_size=16)
bff = d.box(120, 610, 520, 66, "BFF", "登录会话、归属检查、换上服务密钥、合并请求", role="mint")
agent = d.box(120, 716, 240, 62, "Agent 服务", "任务状态和事件", role="ext")
kb = d.box(400, 716, 240, 62, "知识库", "指定版本的原文", role="ext")

d.edge(local, page, src="R", dst="L", arrow="block", start_arrow="block")
d.edge(url, page, src="L", dst="R", arrow="block", start_arrow="block")
d.edge(server, page, "整份数据", src=(0.727, 0), dst=(0.05, 1), points=[(280, 255), (299, 255)])
d.edge(stream, page, "当前状态", src=(0.273, 0), dst=(0.95, 1), points=[(480, 255), (461, 255)])
d.edge(gateway, server, "响应", src=(0.212, 0), dst="B")
d.edge(gateway, stream, "事件", src=(0.788, 0), dst="B")
d.edge(page, gateway, "批准、取消", src="B", dst=(0.5, 0), dashed=True)
d.edge(bff, gateway, "JSON、SSE", src=(0.212, 0), dst=(0.212, 1))
d.edge(gateway, bff, "登录 Cookie", src=(0.788, 1), dst=(0.788, 0), dashed=True)
d.edge(bff, agent, src=(0.231, 1), dst="T", start_arrow="block")
d.edge(bff, kb, src=(0.769, 1), dst="T", start_arrow="block")
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
