"""缓存里一份数据的状态变化。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=18, sub_size=15, edge_label_size=16)
d = Diagram("缓存里的一份数据", "过期决定要不要重新读，没人使用决定什么时候删", scheme="macaron")
empty = d.box(40, 126, 210, 66, "没有数据", "显示加载状态", role="soft")
fresh = d.box(360, 126, 240, 66, "新鲜", "直接用，不发请求", role="ok")
stale = d.box(760, 126, 240, 66, "过期", "照样显示", role="apricot")
idle = d.box(360, 330, 640, 66, "没有组件使用", "数据还在缓存里，过期时间照样在走", role="lav")
gone = d.box(40, 330, 210, 66, "已删除", "再用到就从头读", role="soft")
d.edge(empty, fresh, "读到", src="R", dst="L")
d.edge(fresh, stale, "超过 staleTime", src="R", dst="L")
d.edge(stale, fresh, "再次用到或重新聚焦：后台读", src="T", dst="T", points=[(880, 100), (480, 100)])
d.edge(fresh, idle, "组件都卸载", src=(50 / 240, 1), dst=(50 / 640, 0))
d.edge(idle, fresh, "再用到，还新鲜", src=(190 / 640, 0), dst=(190 / 240, 1))
d.edge(idle, stale, "再用到，已过期", src=(450 / 640, 0), dst=(50 / 240, 1))
d.edge(stale, idle, "组件都卸载", src=(190 / 240, 1), dst=(590 / 640, 0))
d.edge(idle, gone, "超过 gcTime", src="L", dst="R")
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
