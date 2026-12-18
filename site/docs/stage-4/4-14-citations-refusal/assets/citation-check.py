"""按本次检索证据核对草稿，选择回答或拒答。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。
运行前将 DIAGRAM_KIT_SCRIPTS 设为 drawio_kit.py 所在目录。
"""

import os
import sys
from pathlib import Path

if "DIAGRAM_KIT_SCRIPTS" in os.environ:
    sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=15, node_size=17, sub_size=15, edge_label_size=14)
diagram = Diagram(
    "草稿通过哪些检查才能回答？",
    "按指定版本还原出处，逐条核对主张，再检查候选中的不同说法",
    scheme="macaron",
    x0=16,
    y0=24,
)

diagram.group(16, 93, 600, 113, "本次请求", fill=diagram.t.soft, label_size=16)
incoming = diagram.box(34, 131, 320, 59, "文档与检索段", "documents、hits", role="mint")
draft = diagram.box(386, 131, 211, 59, "主题与草稿", "keys、claims", role="peach")

restore = diagram.box(34, 237, 320, 64, "取回可定位的引用", "按版本加载原文，再按区间切片")
supported = diagram.box(34, 339, 320, 91, "每条草稿都有证据？", role="apricot", shape="diamond")
same = diagram.box(34, 464, 320, 91, "同主题原句一致？", role="apricot", shape="diamond")
returned = diagram.box(34, 589, 320, 62, "answered", "按问题顺序返回原句和引用", role="key")
no_evidence = diagram.box(410, 355, 187, 59, "no_evidence", "缺少证据或草稿不符", role="bad")
ambiguous = diagram.box(410, 480, 187, 59, "ambiguous", "适用条件待确认", role="bad")

diagram.edge(incoming, restore, src="B", dst="T")
diagram.edge(restore, supported, src="B", dst="T")
diagram.edge(draft, supported, src="B", dst=(0.78, 0.28), points=[(491, 319), (286, 319)])
diagram.edge(supported, no_evidence, "否", src="R", dst="L")
diagram.edge(supported, same, "是", src="B", dst="T")
diagram.edge(same, ambiguous, "否", src="R", dst="L")
diagram.edge(same, returned, "是", src="B", dst="T", key=True)
diagram.footer(16, 673, "读图　左列按顺序校验，右列说明为什么拒答。", w=600)

name = Path(__file__).resolve().with_suffix("")
path = diagram.save(str(name.with_suffix(".drawio")))
diagram.export(path, str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
