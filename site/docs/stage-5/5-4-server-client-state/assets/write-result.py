"""一次写入的三种结果各怎么处理。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=18, sub_size=15, edge_label_size=16)
d = Diagram("写入有三种结果", "不知道结果，和被拒绝不是一回事", scheme="macaron")
send = d.box(300, 116, 260, 66, "发出写入", "先显示目标状态", role="key")
ok = d.box(40, 266, 230, 66, "确认成功", "去掉待确认，采用新快照", role="ok")
unknown = d.box(315, 266, 230, 66, "不知道结果", "超时、断线、502、504", role="apricot")
bad = d.box(590, 266, 230, 66, "明确被拒绝", "去掉待确认，提示失败", role="bad")
read = d.box(315, 416, 230, 66, "重新读取列表", "也没读到：等下次读取", role="lav")
d.edge(send, ok, "返回成功", src="B", dst="T")
d.edge(send, unknown, src="B", dst="T")
d.edge(send, bad, "400、403、409", src="B", dst="T")
d.edge(unknown, read, "继续待确认", src="B", dst="T")
d.edge(read, ok, "列表里已生效", src="L", dst="B")
d.edge(read, bad, "列表里没生效", src="R", dst="B")
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
