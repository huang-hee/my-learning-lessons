"""确认对话框从打开到关闭，焦点依次在哪里。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=18, sub_size=15, edge_label_size=16)
d = Diagram("确认对话框打开和关闭时，焦点在哪", "箭头是焦点移动的方向，标签是引起移动的操作", scheme="macaron")
opener = d.box(40, 148, 250, 86, "「确认草稿」按钮", "打开对话框的控件", role="key")
d.group(420, 112, 400, 276, "对话框（页面其余部分不能操作）")
look = d.box(500, 153, 250, 76, "「再看看」按钮", "第一个能聚焦的控件", role="lav")
send = d.box(500, 292, 250, 76, "「确认发送」按钮", None, role="lav")
browser = d.box(870, 226, 210, 70, "浏览器自己的界面", "地址栏、标签页、工具栏", role="soft")
back = d.box(40, 440, 250, 86, "回到「确认草稿」", "它还在，也能聚焦", role="mint")
fallback = d.box(500, 440, 250, 86, "落到「生成草稿」", "「确认草稿」已经禁用", role="peach")
d.edge(opener, look, "showModal()", src="R", dst="L", key=True, points=[(395, 191), (395, 191)])
d.edge(look, send, "Tab", src="B", dst="T")
d.edge(send, browser, "Tab", src="R", dst="B", points=[(975, 330)])
d.edge(browser, look, "Tab", src="T", dst="R", points=[(975, 191)])
d.edge(look, back, "Esc，或点「再看看」", src="BL", dst="T", points=[(563, 262), (455, 262), (455, 312), (165, 312)])
d.edge(send, fallback, "点「确认发送」", src="B", dst="T")
d.footer(40, 556, "原生 dialog 里 Tab 到头，焦点先离开页面，再回到「再看看」；不会落到后面的页面上。")
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4200))
