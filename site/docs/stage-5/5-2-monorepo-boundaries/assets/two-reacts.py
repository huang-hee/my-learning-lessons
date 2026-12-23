"""两份 React 时 useState 为什么拿到 null。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=16, edge_label_size=16)
d = Diagram("两份 React，一份没人管", "渲染器只认识自己加载的那一份", scheme="macaron")

d.group(30, 110, 700, 330, None)
dom = d.box(60, 140, 270, 80, "react-dom", "工作台装的渲染器", role="key")
part = d.box(430, 140, 270, 80, "Disclosure 组件", "来自组件库 @desk/ui", role="lav")
one = d.box(60, 330, 270, 80, "工作台那份 react", "当前实现：react-dom 给的", role="mint")
two = d.box(430, 330, 270, 80, "组件库那份 react", "当前实现：null", role="peach")
d.edge(dom, one, "1 写入 Hook 的实现", src="B", dst="T")
d.edge(dom, part, "2 调用", src="R", dst="L")
d.edge(part, two, "3 调用 useState", src="B", dst="T")
d.text(30, 456, 700, 28, "两份 react 各有各的「当前实现」。只剩一份时，第 1 步和第 3 步碰到的是同一个变量。", size=16)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
