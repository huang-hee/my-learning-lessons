"""配图：用票据建立 WebSocket 连接。密钥只出现在换票据的请求头里；握手先查来源，再原子地取出并删除票据。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "ticket-handshake")

d = LessonDiagram("用票据建立连接", "浏览器的 WebSocket 带不了请求头，换一张一次性、短期有效的票据放进地址", scheme="macaron")
sq = d.seq(
    [
        ("page", "页面", "浏览器", "peach"),
        ("gw", "网关", "http.ts · handshake.ts", "key"),
        ("store", "票据存储", "Map 或 Redis", "mint"),
    ],
    x0=40,
    y0=130,
    gap=320,
    head_w=200,
    head_h=64,
)
sq.msg("page", "gw", "POST /v1/tickets，Authorization: Bearer 密钥")
sq.msg("gw", "store", "只存票据和密钥的 SHA-256，30 秒过期")
sq.msg("gw", "page", "201 { ticket, expires_at }", kind="ret")
sq.msg("page", "gw", "new WebSocket('…/v1/ws?ticket=tkt_…')")
sq.frag("alt", "Origin 不在白名单", "page", "store", pad=30)
sq.msg("gw", "page", "403 forbidden_origin，不碰票据", kind="ret")
sq.els("来源允许，或者没带 Origin")
sq.msg("gw", "store", "取出并删除（GETDEL）")
sq.msg("store", "gw", "密钥的哈希，或者没有", kind="ret")
sq.msg("gw", "page", "没有：401 invalid_ticket；有：101 升级", kind="ret")
sq.end()
sq.note("page", "store", "票据被写进访问日志时，它多半已经用过或过期：日志里的票据换不来连接", kind="soft", pad=30)
bottom = sq.finish()

d.legend(40, bottom + 30, [("edge", "请求、写入"), ("edge-dashed", "响应"), ("soft", "说明")])
d.footer(40, bottom + 66, "读图：自上而下是时间顺序；alt 框里两种情况只发生一种。")

export(d, NAME)
