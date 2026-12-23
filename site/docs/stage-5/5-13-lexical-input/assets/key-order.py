"""一次按键依次问过谁：输入法、菜单、提交、编辑器。内容变了再决定菜单开不开。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)
output = Path(__file__).with_suffix("")
diagram = Diagram("一次按键归谁", "从上往下问，第一个说「是」的拿走这个键", scheme="macaron")
X, W, RX, RW = 40, 270, 400, 220
start = diagram.box(X + 45, 110, 180, 48, "按下一个键", role="peach", shape="pill")
ime = diagram.box(X, 196, W, 104, "输入法在用？", role="apricot", shape="diamond")
menu = diagram.box(X, 338, W, 104, "菜单开着？", role="apricot", shape="diamond")
enter = diagram.box(X, 480, W, 104, "回车，没按 Shift？", role="apricot", shape="diamond")
edit = diagram.box(X, 622, W, 70, "编辑器处理", "插入、删除、换行", role="lav")
follow = diagram.box(X, 740, W, 70, "更新监听", "读光标两边的文字", role="lav")
to_ime = diagram.box(RX, 213, RW, 70, "交给输入法", "选候选，上屏", role="mint")
to_menu = diagram.box(RX, 355, RW, 70, "菜单处理", "移动、选中、关闭", role="mint")
to_send = diagram.box(RX, 497, RW, 70, "提交", "先核对引用再发出", role="key")
result = diagram.box(RX, 740, RW, 70, "打开、更新或关菜单", role="mint")
diagram.edge(start, ime, src="B", dst="T")
diagram.edge(ime, menu, "否", src="B", dst="T")
diagram.edge(menu, enter, "否，或不归菜单的键", src="B", dst="T")
diagram.edge(enter, edit, "否", src="B", dst="T")
diagram.edge(edit, follow, "内容变了", src="B", dst="T")
diagram.edge(ime, to_ime, "是", src="R", dst="L")
diagram.edge(menu, to_menu, "是", src="R", dst="L")
diagram.edge(enter, to_send, "是", src="R", dst="L", key=True)
diagram.edge(follow, result, src="R", dst="L")
bus = RX + RW + 34
diagram.edge(to_menu, follow, src="R", dst="B", points=[(bus, 390), (bus, 846), (X + W / 2, 846)])
diagram.edge(to_ime, follow, src="R", dst="B", points=[(bus, 248), (bus, 846), (X + W / 2, 846)])
diagram.text(360, 822, 200, 22, "上屏、选中也会改内容", size=15, align="center")
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")), str(output.with_suffix(".png")), scale=diagram.scale_for(4000)
)
