"""配图：启动身份和工具参数分别从哪里进入报销单查询。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=28, subtitle_size=18, node_size=24, sub_size=18, edge_label_size=16)
file = Path(__file__).resolve().with_suffix("")
d = Diagram(
    "谁决定这次查询能看哪张单？", "启动配置绑定归属，MCP 工具调用提供编号", scheme="macaron"
)

request = d.box(50, 120, 255, 90, "MCP 工具请求", "report_id：BX-07", role="peach")
launch = d.box(395, 120, 255, 90, "可信宿主启动配置", "--owner：xiaolin", role="lav")
handler = d.box(175, 285, 350, 90, "get_report", "组合已验证的编号和绑定的归属", role="lav")
storage = d.box(175, 450, 350, 90, "SQLite 只读连接", "限定 owner 与 report_id", role="mint")
d.edge(request, handler, "每次调用", src="B", dst=(0.25, 0), label_offset=-0.35)
d.edge(launch, handler, "启动时绑定", src="B", dst=(0.75, 0), label_offset=-0.35)
d.edge(handler, storage, "绑定两个值", src="B", dst="T")
d.text(50, 568, 600, 44, "同一个编号可以出现在不同归属下，查询只返回当前归属的记录。", size=18)

d.save(str(file.with_suffix(".drawio")))
d.export(str(file.with_suffix(".drawio")), str(file.with_suffix(".png")), scale=d.scale_for(4200))
