"""配图：一次 finish 调用里，代理、事务管理器和连接各做了什么。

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
NAME = os.path.join(HERE, "tx-proxy")

d = Diagram("一次 finish 调用，事务是谁开、谁关的", "RunRecorder.finish 上贴着 @Transactional", scheme="macaron")
s = d.seq(
    [
        ("c", "RunService", "调用方", "peach"),
        ("p", "代理", "代替 RunRecorder", "apricot"),
        ("m", "事务管理器", "管开始和结束", "lav"),
        ("t", "RunRecorder", "真正的对象", "mint"),
        ("db", "数据库连接", "从连接池借来", "ext"),
    ],
    x0=30, y0=112, gap=150, head_w=136, head_h=58,
)
s.msg("c", "p", "finish(runId, output)")
s.msg("p", "m", "getTransaction()")
s.msg("m", "db", "借一个连接，setAutoCommit(false)")
s.note("m", "m", "把连接放进当前线程的 ThreadLocal", kind="note", width=140)
s.msg("p", "t", "执行真正的方法")
s.msg("t", "db", "用这个连接执行 SQL")
s.frag("alt", "正常返回", "c", "db", pad=60)
s.msg("t", "p", "返回", kind="ret")
s.msg("p", "m", "commit()")
s.msg("m", "db", "commit，取下连接，还给连接池")
s.els("抛出 RuntimeException 或 Error")
s.msg("t", "p", "异常", kind="ret")
s.msg("p", "m", "rollback()")
s.msg("m", "db", "rollback，取下连接，还给连接池")
s.msg("p", "c", "抛出同一个异常", kind="ret")
s.end()
y = s.finish()
d.footer(40, y + 16, "读图：开始和结束都由代理触发，RunRecorder 里没有一行事务代码。没有经过代理，就没有第 2 步和后面的提交、回滚。", w=720)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
