"""一次拖动从指针事件到变更集，再到新的节点列表。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=18, sub_size=14, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("拖动一个节点", "画布只报告变更，节点列表由应用更新", scheme="macaron")
seq = diagram.seq(
    [
        ("pointer", "指针", None, "peach"),
        ("canvas", "画布内部", "拖动、测量、连线", "lav"),
        ("store", "应用的 store", "nodes · edges", "key"),
        ("node", "节点组件", "每个节点一份", "mint"),
    ],
    x0=40,
    y0=110,
    gap=235,
    head_w=180,
    head_h=60,
)
seq.msg("pointer", "canvas", "按下，移动超过 1 像素")
seq.msg("canvas", "store", "select 变更")
seq.msg("pointer", "canvas", "继续移动")
seq.msg("canvas", "store", "position，dragging: true")
seq.self_msg("store", "applyTo：只换被拖的节点")
seq.msg("store", "canvas", "新的 nodes", kind="ret")
seq.msg("canvas", "node", "按 id 通知被拖的节点")
seq.note("pointer", "node", "每移动一次，从第 3 步到第 7 步走一遍", kind="soft", width=430)
seq.msg("pointer", "canvas", "松手")
seq.msg("canvas", "store", "position，dragging: false")
seq.finish()
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
