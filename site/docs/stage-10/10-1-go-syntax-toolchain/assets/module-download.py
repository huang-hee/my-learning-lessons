"""配图：用到一个外部包时，从哪里取内容、拿什么核对、存到哪里。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=15)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "module-download")

d = Diagram("go get 取一个外部包，经过哪几道", "从哪里取内容，拿什么核对", scheme="macaron")

LEFT, RIGHT, W, H = 40, 480, 300, 76
ROWS = [130, 236, 406, 566, 706]

start = d.box(LEFT, ROWS[0], W, 60, "需要某个包@版本", role="lav", shape="pill")
cached = d.box(LEFT, ROWS[1], W, 96, "模块缓存里有吗", "目录：GOMODCACHE", role="apricot", shape="diamond")
proxy = d.box(RIGHT, ROWS[1] + 10, W, H, "从 GOPROXY 下载", "默认 proxy.golang.org", role="peach")
listed = d.box(LEFT, ROWS[2], W, 96, "go.sum 里有吗", "这个版本的哈希", role="apricot", shape="diamond")
sumdb = d.box(RIGHT, ROWS[2] + 10, W, H, "向 GOSUMDB 查哈希", "默认 sum.golang.org", role="peach")
compare = d.box(LEFT, ROWS[3], W, H, "核对哈希", "不一致就报 SECURITY ERROR", role="lav")
done = d.box(LEFT, ROWS[4], W, H, "可以编译了", "以后断网也能用", role="key", sub_color=d.t.bg)
store = d.box(RIGHT, ROWS[4], W, H, "存到本地", "模块进缓存，哈希进 go.sum", role="mint")

MID = ROWS[2] - 36
d.edge(start, cached, src="B", dst="T")
d.edge(cached, listed, "有", src="B", dst="T", label_offset=-0.4)
d.edge(cached, proxy, "没有", src="R", dst="L")
d.edge(proxy, listed, src="B", dst="T", points=[(RIGHT + W / 2, MID), (LEFT + W / 2, MID)])
d.edge(listed, compare, "有", src="B", dst="T")
d.edge(listed, sumdb, "没有", src="R", dst="L")
d.edge(sumdb, compare, src="B", dst="R", points=[(RIGHT + W / 2, ROWS[3] + H / 2)])
d.edge(compare, done, "一致", src="B", dst="T")
d.edge(done, store, "有新内容时", src="R", dst="L")

d.legend(40, 816, [("peach", "要联网的两步"), ("mint", "写到本地磁盘"), ("apricot", "判断")])
d.footer(40, 848, "读图：不管从缓存取还是刚下载，都要先过「核对哈希」这一道。大写名字都是 go env 能查到的变量。", w=740)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
