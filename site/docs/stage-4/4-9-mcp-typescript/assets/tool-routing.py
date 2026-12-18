"""绘制一个 Host 如何通过两条独立的 stdio 连接调用同名工具。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=15)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "同名工具怎样找到各自的服务",
    "Host 为每条连接留一个路由，服务端仍收到 lookup",
    scheme="macaron",
)

diagram.band(38, 110, 580, 198, "Host", label_w=92)
diagram.band(38, 385, 580, 106, "服务进程", label_w=92)
registry = diagram.box(202, 129, 344, 58, "ToolRegistry", "按别名选择连接", role="lav")
travel = diagram.box(146, 231, 212, 62, "travel__lookup", "差旅客户端", role="lav")
benefits = diagram.box(389, 231, 212, 62, "benefits__lookup", "福利客户端", role="lav")
travel_service = diagram.box(146, 405, 212, 65, "差旅服务", "lookup(A17)", role="peach")
benefits_service = diagram.box(389, 405, 212, 65, "福利服务", "lookup(A17)", role="peach")

diagram.edge(registry, travel, src=(0.15, 1), dst=(0.5, 0))
diagram.edge(registry, benefits, src=(0.85, 1), dst=(0.5, 0))
diagram.edge(travel, travel_service, "stdio · tools/call", src=(0.5, 1), dst=(0.5, 0))
diagram.edge(benefits, benefits_service, "stdio · tools/call", src=(0.5, 1), dst=(0.5, 0))

diagram.footer(38, 511, "读图：别名留在 Host。沿箭头下发时，两边都使用原始工具名 lookup。")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
