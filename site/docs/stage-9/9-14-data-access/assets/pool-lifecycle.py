"""配图：连接池的借和还：正常归还、忘了归还、借不到。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "pool-lifecycle")

d = Diagram("连接池：借出去的要还", "以最多 1 个连接的池子为例", scheme="macaron")
s = d.seq(
    [
        ("a", "请求 A", "用完就关", "mint"),
        ("b", "请求 B", "忘了关", "peach"),
        ("c", "请求 C", "晚来一步", "apricot"),
        ("p", "连接池", "HikariCP", "lav"),
        ("d", "PostgreSQL", "数据库", "ext"),
    ],
    x0=40, y0=112, gap=162, head_w=124, head_h=58,
)
s.msg("p", "d", "建立连接（慢，只做一次）")
s.msg("a", "p", "getConnection()")
s.msg("p", "a", "借出", kind="ret")
s.msg("a", "d", "执行 SQL")
s.msg("a", "p", "close()：还回去，连接没有断开")
s.msg("b", "p", "getConnection()")
s.msg("p", "b", "借出同一个连接", kind="ret")
s.note("b", "b", "用完没有 close", kind="soft", width=140)
s.msg("c", "p", "getConnection()")
s.note("p", "p", "没有空闲的，只能等", kind="note", width=170)
s.msg("p", "c", "超时，抛出异常", kind="fail")
y = s.finish()
# 生命线从文字后面穿过，给消息文字垫一层底色
for cell in d.cells:
    if cell.get("style", "").startswith("text;"):
        cell.set("style", cell.get("style") + f"labelBackgroundColor={d.t.bg};")
d.footer(40, y + 16, "读图：出错的是 C，有问题的是 B。所以看到「借不到连接」，要去找谁没有还，而不是先调大池子。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
