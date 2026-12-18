"""FastAPI 请求链路。将 drawio_kit.py 所在目录加入 PYTHONPATH 后运行。"""

from itertools import pairwise
from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15)
NAME = Path(__file__).with_suffix("")
diagram = Diagram(
    "一次会话请求经过哪些层", "以 POST /api/sessions 为例", scheme="macaron"
)

lanes = [
    (
        "网络服务",
        "Uvicorn",
        "HTTP → ASGI 事件",
        "Uvicorn 接收连接\n把请求交给应用",
        "ext",
    ),
    (
        "HTTP 边界",
        "Starlette",
        "请求编号与鉴权",
        "请求编号中间件包住鉴权\n认证失败时直接返回 401",
        "lav",
    ),
    (
        "接口声明",
        "FastAPI",
        "匹配路由、校验和注入",
        "Pydantic 校验数据\nDepends 提供用户与服务",
        "key",
    ),
    (
        "业务调用",
        "本节代码",
        "创建会话",
        "处理函数调用 SessionService\n通过仓储接口写入",
        "mint",
    ),
]

cards = []
for index, (layer, sub, title, detail, role) in enumerate(lanes):
    y = 110 + index * 116
    diagram.band(40, y, 550, 100, layer, sub, label_w=136)
    cards.append(diagram.box(215, y + 10, 335, 80, title, detail, role=role))
for current, following in pairwise(cards):
    diagram.edge(current, following, src="B", dst="T")

diagram.footer(40, 596, "读图：沿箭头看请求的进入顺序，认证失败时不会进入路由处理。")
diagram.save(str(NAME.with_suffix(".drawio")))
diagram.export(
    str(NAME.with_suffix(".drawio")),
    str(NAME.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
