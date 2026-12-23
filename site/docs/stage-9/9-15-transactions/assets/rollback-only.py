"""配图：内层加入外层的事务并失败，外层捕获异常后仍然提交不了。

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
NAME = os.path.join(HERE, "rollback-only")

d = Diagram("捕获了异常，为什么还是全部回滚", "importAll 和 save 都贴着 @Transactional，save 加入外层的事务", scheme="macaron")
s = d.seq(
    [
        ("o", "importAll 的代理", "事务由它开始", "apricot"),
        ("a", "importAll", "try / catch", "mint"),
        ("i", "save 的代理", "加入已有的事务", "apricot"),
        ("b", "save", "存一条笔记", "mint"),
        ("t", "这个事务", "只有一个", "lav"),
    ],
    x0=30, y0=112, gap=150, head_w=136, head_h=58,
)
s.msg("o", "t", "开始")
s.msg("o", "a", "执行 importAll")
s.msg("a", "i", "save(第 1 条)")
s.msg("i", "b", "执行")
s.msg("b", "i", "抛出异常", kind="ret")
s.msg("i", "t", "标记成「只能回滚」")
s.msg("i", "a", "继续抛出", kind="ret")
s.note("a", "a", "catch 住异常，接着存第 2 条", kind="soft", width=140)
s.msg("a", "o", "正常返回 ImportResult", kind="ret")
s.msg("o", "t", "commit()：发现已经被标记，改成回滚")
s.note("o", "o", "抛出 Unexpected-RollbackException", kind="note", width=136)
y = s.finish()
d.footer(40, y + 16, "读图：异常在到达 importAll 之前，已经先经过了 save 的代理。标记是在那时打上的，后面怎么捕获都撤不掉。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
