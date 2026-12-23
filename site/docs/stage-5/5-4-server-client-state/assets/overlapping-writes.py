"""两个写入加一次旧读取的先后。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=16, edge_label_size=17)
d = Diagram("两个写入和一次旧读取", "响应到达的先后，和数据源执行的先后不一样", scheme="macaron")
sq = d.seq(
    [
        ("page", "页面", "显示的状态", "key"),
        ("cache", "会话缓存", "快照 + 待确认", "lav"),
        ("server", "数据源", "每次写入版本加 1", "mint"),
    ],
    x0=40,
    y0=116,
    gap=250,
    head_w=190,
    head_h=62,
)
sq.msg("cache", "server", "读列表")
sq.self_msg("server", "取快照 #0，回得很慢", maxw=150)
sq.msg("page", "cache", "归档 01")
sq.msg("cache", "server", "写 01")
sq.msg("page", "cache", "归档 02")
sq.msg("cache", "server", "写 02")
sq.msg("cache", "page", "01、02 都显示已归档", kind="ret")
sq.msg("server", "cache", "02 成功，快照 #1", kind="ret")
sq.self_msg("cache", "接受 #1，去掉 02 的待确认", maxw=150)
sq.msg("server", "cache", "01 被拒绝", kind="ret")
sq.self_msg("cache", "只去掉 01 的待确认", maxw=150)
sq.msg("cache", "page", "01 进行中，02 已归档", kind="ret")
sq.msg("server", "cache", "最早的读取：快照 #0", kind="ret")
sq.self_msg("cache", "#0 比 #1 旧，不要", maxw=150)
bottom = sq.finish()
# 时序图组件的文字固定 12px，缩到正文宽度后太小，统一放大
for cell in d.cells:
    style = cell.get("style") or ""
    if "fontSize=12" in style:
        cell.set("style", style.replace("fontSize=12", "fontSize=15"))
d.legend(40, bottom + 26, [("edge", "请求、操作"), ("edge-dashed", "响应、通知")])
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
