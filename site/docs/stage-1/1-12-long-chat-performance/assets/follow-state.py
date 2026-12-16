"""配图：贴底和不贴底两个状态，以及新消息提示。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=13, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "follow-state")

d = Diagram("贴底还是不贴底", "生成新内容时滚不滚到底，只看用户有没有往上滚", scheme="macaron")

W, H = 270, 96
Y = 120
start = d.dot(44, Y + H / 2 - 11, "start")
follow = d.box(200, Y, W, H, "贴底（following）", "内容变高、来了新消息：\n滚到底", role="key")
free = d.box(740, Y, W, H, "不贴底", "内容变高、来了新消息：不动\n新消息计数加一", role="lav")

d.edge(start, follow, "打开会话", src="R", dst="L")
d.edge(follow, free, "用户往上滚\n记下当时的条数", src="RT", dst="LT")
d.edge(free, follow, "滚回底部，\n或点「N 条新消息」", src="LB", dst="RB")

d.sticky(740, Y + 126, W, 64, "上方的消息变高：补偿 scrollTop，\n画面不跳", role="note", size=13)
d.sticky(200, Y + 126, W, 64, "贴底时 scrollTop 由总高度推出来：\n总高度 − 视口高度", role="note", size=13)

bottom = d.panel(
    40,
    Y + 220,
    970,
    "为什么只看「往上滚」",
    [
        "内容变高时，离底部的距离也会变大，用户什么都没做。只按「离底部多远」判断，生成得快时会误以为用户离开了底部",
        "往下滚到离底部不到几个像素，就算回到了底部；不必滚得一像素不差",
    ],
)
d.legend(40, bottom + 24, [("key", "贴底"), ("lav", "不贴底"), ("edge", "触发切换的操作")])
d.footer(40, bottom + 56, "读图：实心圆是起点；线上文字是让状态切换的操作，便签写这个状态下还要做的事。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
