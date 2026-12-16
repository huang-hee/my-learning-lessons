"""配图：判题怎么判学习者写的测试：同一份测试跑 11 遍。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "mutation-judge")

d = Diagram("判题怎么判你写的测试", "同一份测试跑 11 遍：对的要全过，错的要被抓住，换了顺序也要全过", scheme="macaron")

tests = d.box(40, 400, 190, 90, "你的测试", "tests/*.test.ts", role="key")

GX, GW, TOP = 300, 400, 116
runs_group = d.group(GX, TOP, GW, 770, "每一遍换上的实现")
RX, RW = 760, 220
d.group(RX, TOP, RW, 770, "期望")

runs = [
    ("正确的实现", "参考答案", "ok"),
    ("翻页漏一个", "游标取错了一条", "bad"),
    ("读到别人的会话", "没比对 ownerId", "bad"),
    ("事务没回滚", "写入发给了连接池", "bad"),
    ("重复请求写两次", "请求头名用了大写", "bad"),
    ("时间没带时区", "切掉了结尾的 Z", "bad"),
    ("字段改名", "created_at → createdAt", "bad"),
    ("状态码改变", "201 → 200", "bad"),
    ("错误格式变了", "error 成了字符串", "bad"),
    ("正确的实现，倒序", "每层的测试倒过来跑", "order"),
    ("正确的实现，打乱", "按固定种子打乱", "order"),
]
Y0, H, GAP = 156, 52, 14
for i, (title, sub, kind) in enumerate(runs):
    y = Y0 + i * (H + GAP)
    role = {"ok": "white", "bad": "peach", "order": "lav"}[kind]
    box = d.box(GX + 20, y, GW - 40, H, title, sub, role=role)
    if kind == "bad":
        expect = d.box(RX + 15, y, RW - 30, H, "至少一个失败", "才算发现了", role="apricot")
    else:
        expect = d.box(RX + 15, y, RW - 30, H, "全部通过", "否则测试本身有错" if kind == "ok" else "否则测试互相影响", role="ok")
    d.edge(box, expect, src="R", dst="L")

d.edge(tests, runs_group, "同一份", src="R", dst="L")

d.legend(40, 910, [("key", "要写的测试"), ("white", "正确实现"), ("peach", "各错一处"), ("lav", "换顺序"), ("apricot", "要能抓住")])
d.footer(40, 942, "读图：错误的实现不写进文件，加载时才换上；只有在正确实现上通过、在错误实现上失败的测试才算数。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
