"""视图、模型、worker 和 React 状态各活多久，什么时候交换数据。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import FONT, TOKENS, Diagram, Seq, text_width  # noqa: E402

TOKENS.update(node_size=18, sub_size=15, edge_label_size=16)
LABEL = 16


def label(self, center, _max_width, text, top):
    """箭头上的字放大，并垫上底色：跨过中间那一列时，生命线不从字里穿过。"""
    width = text_width(text, LABEL) + 10
    self.d.vertex(
        text,
        f"text;html=1;whiteSpace=nowrap;align=center;verticalAlign=middle;fontFamily={FONT};"
        f"fontSize={LABEL};fontColor={self.d.t.text};fillColor={self.d.t.bg};spacing=0;",
        center - width / 2,
        top,
        width,
        LABEL + 6,
    )
    return LABEL + 8


Seq._label = label


def note(text, width):
    seq.note("react", "worker", text, kind="soft", width=width)
    for cell in diagram.cells[-1].iter():
        if "style" in cell.attrib:
            cell.set("style", cell.get("style").replace("fontSize=12", f"fontSize={LABEL}"))


output = Path(__file__).with_suffix("")
diagram = Diagram("编辑区从打开到关闭", "草稿一直留在 React，视图和模型只活在编辑区里", scheme="macaron")
seq = diagram.seq(
    [
        ("react", "React 宿主", "草稿 · 会话", "key"),
        ("view", "视图", "光标 · 滚动", "lav"),
        ("model", "文本模型", "文本 · 撤销 · 标记", "peach"),
        ("worker", "JSON worker", "语法树", "apricot"),
    ],
    x0=20,
    y0=110,
    gap=185,
    head_w=165,
    head_h=62,
)
note("点「编辑」", 340)
seq.msg("react", "view", "下载完，创建视图")
seq.msg("react", "model", "用草稿创建模型")
note("打字", 340)
seq.msg("view", "model", "每次按键改文本")
seq.msg("model", "react", "停下 200 毫秒后交出全文", kind="ret")
seq.msg("model", "worker", "停下后要语法树")
seq.msg("worker", "model", "核对版本，写标记", kind="ret")
note("切换文件：视图不动，换一个模型", 400)
seq.msg("view", "react", "存下旧文件的光标", kind="ret")
seq.msg("react", "view", "换模型，恢复光标")
note("关闭编辑区", 340)
seq.msg("react", "view", "dispose")
seq.msg("model", "react", "最后交一次全文", kind="ret")
seq.msg("react", "model", "逐个 dispose")
seq.finish()
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
