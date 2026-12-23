"""会话列表的缓存归属。使用 diagram-kit 的 drawio_kit 导出源图与 PNG。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=15, edge_label_size=14)
path = Path(__file__).resolve().with_suffix("")
diagram = Diagram("会话列表有三份不同的数据", "以当前账号为边界，从确认结果推导页面", scheme="macaron")

server = diagram.box(40, 125, 270, 70, "教学数据源", "整个列表的单调版本", role="lav")
prefs = diagram.box(600, 125, 230, 70, "筛选", "地址栏优先，其次是本地偏好", role="ok")
confirmed = diagram.box(40, 265, 270, 70, "已确认快照", "只接收版本不更旧的快照", role="key")
pending = diagram.box(370, 265, 270, 70, "待确认写入", "每条会话最多一个目标状态", role="apricot")
visible = diagram.box(220, 425, 410, 70, "当前账号的可见列表", "先叠加待确认写入，再应用筛选", role="key")

diagram.edge(server, confirmed, "读取 / 写入响应", src="B", dst="T")
diagram.edge(confirmed, visible, src="B", dst="L", points=[(175, 460)])
diagram.edge(pending, visible, "叠加到对应行", src="B", dst="T")
diagram.edge(prefs, visible, "只影响显示", src="B", dst="R", points=[(715, 460)])
bottom = diagram.panel(
    40,
    545,
    790,
    "切换账号时更换整组输入",
    ["缓存按账号分开，旧回调只写回原账号。", "地址里的会话和筛选也一起清掉，本地偏好按账号分开存。"],
)
diagram.legend(40, bottom + 20, [("lav", "数据源"), ("key", "列表数据"), ("apricot", "待确认"), ("ok", "筛选")])
diagram.footer(40, bottom + 52, "读图：一行被拒绝时只移除这行的待确认操作。")
diagram.save(str(path.with_suffix(".drawio")))
diagram.export(str(path.with_suffix(".drawio")), str(path.with_suffix(".png")), scale=diagram.scale_for(4000))
