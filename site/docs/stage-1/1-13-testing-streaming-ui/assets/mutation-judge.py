"""配图：判题怎么判学习者写的测试：同一份测试在正确实现和 6 个错误实现上各跑一遍。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "mutation-judge")

d = Diagram("判题怎么判你写的测试", "同一份测试换着实现跑 7 遍：对的要全过，错的要被抓住", scheme="macaron")

tests = d.box(40, 321, 190, 90, "你的测试", "chat.test.tsx", role="key")

GX, GW, TOP = 300, 400, 116
impl_group = d.group(GX, TOP, GW, 500, "换上的实现（每个跑一遍）")
RX, RW = 760, 220
d.group(RX, TOP, RW, 500, "期望")

impls = [
    ("正确的实现", "1.7 的参考答案", "ok"),
    ("一次性出现", "攒到 [DONE] 才显示", "bad"),
    ("后一片覆盖前一片", "过期闭包", "bad"),
    ("停止不中断请求", "没调用 abort()", "bad"),
    ("停止后显示出错", "没先查 signal.aborted", "bad"),
    ("断流当成完成", "没检查 [DONE]", "bad"),
    ("汉字被切成乱码", "decode 没加 stream", "bad"),
]
Y0, H, GAP = 158, 52, 13
for i, (title, sub, role) in enumerate(impls):
    y = Y0 + i * (H + GAP)
    box = d.box(GX + 20, y, GW - 40, H, title, sub, role="white" if role == "ok" else "peach")
    expect = (
        d.box(RX + 15, y, RW - 30, H, "全部通过", "否则测试本身有错", role="ok")
        if role == "ok"
        else d.box(RX + 15, y, RW - 30, H, "至少一个失败", "才算发现了", role="apricot")
    )
    d.edge(box, expect, src="R", dst="L")

d.edge(tests, impl_group, "同一份", src="R", dst="L")

d.legend(
    40,
    640,
    [("key", "要写的测试"), ("white", "正确实现"), ("peach", "各错一处的实现"), ("apricot", "要能抓住")],
)
d.footer(40, 672, "读图：一个错误实现只要有一个测试失败就算发现；在正确实现上就失败的测试不算数。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
