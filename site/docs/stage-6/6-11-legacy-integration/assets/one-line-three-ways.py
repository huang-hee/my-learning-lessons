"""配图：同一串字节按三种编码去读，以及「東」的第二个字节为什么会多切出一列。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "one-line-three-ways")

d = LessonDiagram("同一串字节，三种读法", "上半：「广州」的 4 个字节；下半：备注里的「東|」", scheme="macaron")
L, C = 200, 110


def cells(y, label, items, h=48):
    d.text(30, y, 160, h, label, size=16, bold=True)
    for start, span, text, role in items:
        d.box(L + start * C, y, span * C - 6, h, text, role=role, size=18)


cells(120, "线上传来的字节", [(0, 1, "B9", "soft"), (1, 1, "E3", "soft"), (2, 1, "D6", "soft"), (3, 1, "DD", "soft")])
cells(184, "按 GB18030", [(0, 2, "广", "mint"), (2, 2, "州", "mint")])
cells(248, "按 ISO-8859-1", [(0, 1, "¹", "peach"), (1, 1, "ã", "peach"), (2, 1, "Ö", "peach"), (3, 1, "Ý", "peach")])
cells(312, "按 UTF-8", [(0, 1, "\ufffd", "bad"), (1, 1, "\ufffd", "bad"), (2, 1, "\ufffd", "bad"), (3, 1, "\ufffd", "bad")])
R = L + 4 * C + 14
for y, text in ((184, "两个字节一个字"), (248, "一个字节一个字符，\n没有报错，还能编回去"), (312, "4 个字节都不合法，\n原来是什么已经丢了")):
    d.text(R, y, 230, 48, text, size=SMALL)

d.line(30, 388, 870, 388, dashed=True)
cells(412, "线上传来的字节", [(0, 1, "96", "soft"), (1, 1, "7C", "note"), (2, 1, "7C", "note")])
cells(476, "先解码再切列", [(0, 2, "東", "mint"), (2, 1, "|", "key")])
cells(540, "先切列再解码", [(0, 1, "半个字", "bad"), (1, 1, "|", "bad"), (2, 1, "|", "key")])
R2 = L + 3 * C + 14
d.text(R2, 476, 340, 48, "1 个分隔符，列数正确", size=SMALL)
d.text(R2, 540, 340, 48, "字的后一半被当成分隔符，多切出一列", size=SMALL)
d.footer(30, 612, "读图：7C 单独出现时是「|」，跟在 81～FE 后面时是一个汉字的后一半，只有解码器分得清。", w=840)
export(d, NAME)
