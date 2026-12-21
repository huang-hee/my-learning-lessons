#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("Go HTTP 请求生命周期", "请求经过中间件进入 Handler，普通响应结束，SSE 响应保持连接并逐帧 Flush")
client = d.box(70, 190, 200, 70, "客户端", "HTTP / curl", role="peach")
middleware = d.box(370, 190, 240, 70, "请求 ID 中间件", "读取或生成 X-Request-ID", role="key")
router = d.box(730, 190, 220, 70, "ServeMux", "按路径选择 Handler", role="mint")
json_handler = d.box(1080, 90, 220, 70, "JSON Handler", "校验请求并返回 400 / 200", role="mint")
sse_handler = d.box(1080, 290, 220, 70, "SSE Handler", "写事件并调用 Flush", role="ext")
d.edge(client, middleware, "请求", src="R", dst="L")
d.edge(middleware, router, "带 request ID", src="R", dst="L")
d.edge(router, json_handler, "/healthz /echo", src="R", dst="L")
d.edge(router, sse_handler, "/events", src="R", dst="L")
y = d.panel(70, 450, 610, "普通 JSON 响应", ["设置 application/json", "解析失败返回 400", "写完响应后请求结束"])
d.panel(730, 450, 570, "SSE 响应", ["设置 text/event-stream", "每帧以空行结束", "Flush 让客户端及时收到数据"], kind="soft", h=y - 450)
d.legend(70, y + 24, [("peach", "外部请求"), ("key", "统一中间件"), ("mint", "路由和 JSON"), ("ext", "长连接")])
d.footer(70, y + 56, "读图：中间件统一处理横切行为，Handler 只关心自己的响应语义。")
d.save(os.path.join(HERE, "http-server-lifecycle.drawio"))
d.export(os.path.join(HERE, "http-server-lifecycle.drawio"), os.path.join(HERE, "http-server-lifecycle.png"), scale=d.scale_for(MIN_SIDE))
