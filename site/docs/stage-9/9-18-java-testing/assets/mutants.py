"""配图：判题怎样检验测试：正确的实现要全过，每份改错的实现都要有测试失败。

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
NAME = os.path.join(HERE, "mutants")

d = Diagram("拿改错的实现来检验测试", "被检查的是测试，不是实现", scheme="macaron")
d.group(40, 112, 330, 330, "ApprovalService 的几份实现", label_size=15)
ok = d.box(60, 152, 290, 52, "正确的实现", "另有一份规则相同、写法不同的", role="mint")
bugs = [
    ("期限到了还能批准", "isBefore 换成 isAfter"),
    ("拒绝被当成批准", "resume 的参数写死 true"),
    ("被抢先了还恢复运行", "不看 decide 的返回值"),
]
ms = [d.box(60, 224 + i * 72, 290, 56, a, b, role="bad") for i, (a, b) in enumerate(bugs)]
t = d.box(440, 238, 160, 84, "你写的测试", "一份一份地跑", role="lav")
for n in [ok, *ms]:
    d.edge(n, t, src="R", dst="L")
good = d.box(670, 142, 190, 56, "正确的：全部通过", "没有冤枉它", role="mint", shape="rect")
caught = d.box(670, 252, 190, 56, "改错的：有测试失败", "发现了这个错误", role="mint", shape="rect")
missed = d.box(670, 362, 190, 56, "改错的：全部通过", "漏掉了，指出是哪一种", role="bad", shape="rect")
d.edge(t, good, src="R", dst="L")
d.edge(t, caught, src="R", dst="L")
d.edge(t, missed, src="R", dst="L")
d.text(40, 462, 820, 26, "读图：什么也不断言的测试在哪一份上都通过，所以光看「测试通过」说明不了什么。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
