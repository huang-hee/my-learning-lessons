"""刷新任务详情后怎样恢复。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=16, edge_label_size=17)
d = Diagram("刷新任务详情后怎样恢复", "地址栏给出看哪个任务，其余从服务端和本机存储取回", scheme="macaron")
sq = d.seq(
    [
        ("page", "功能模块", "run、approval", "key"),
        ("projection", "projection", "事件 → 状态", "lav"),
        ("gateway", "gateway", "请求、事件流", "lav"),
        ("bff", "BFF", "Agent 服务在它后面", "mint"),
    ],
    x0=40,
    y0=116,
    gap=176,
    head_w=164,
    head_h=62,
)
sq.self_msg("page", "读地址：run_a，访问编号加 1", maxw=120)
sq.self_msg("page", "从本机存储取回草稿和偏好", maxw=120)
sq.msg("page", "gateway", "订阅 run_a，after=0")
sq.msg("gateway", "bff", "带登录 Cookie")
sq.self_msg("bff", "查会话和归属", maxw=120)
sq.msg("bff", "gateway", "补发 1～8 号", kind="ret")
sq.msg("gateway", "projection", "逐个交出事件", kind="ret")
sq.msg("projection", "page", "等待确认，已到 8 号", kind="ret")
sq.frag("opt", "连接中途断开", "page", "bff")
sq.msg("gateway", "bff", "重连，从 8 号之后")
sq.msg("bff", "gateway", "9 号起接着推", kind="ret")
sq.msg("gateway", "projection", "9 号", kind="ret")
sq.self_msg("projection", "序号连续，接着算", maxw=130)
sq.end()
bottom = sq.finish()
# 时序图组件的文字固定 12px，缩到正文宽度后太小，统一放大
for cell in d.cells:
    style = cell.get("style") or ""
    if "fontSize=12" in style and "连接中途" not in (cell.get("value") or ""):
        cell.set("style", style.replace("fontSize=12", "fontSize=15"))
d.legend(40, bottom + 26, [("edge", "请求"), ("edge-dashed", "返回、推送")])
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
