"""配图：从检查更新到重启，每一步失败时停在哪里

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
NAME = os.path.join(HERE, "update-chain")

d = Diagram("一次更新的六步", "前五步失败，运行的都还是旧版", scheme="macaron")

X, W, H, GAP = 40, 300, 68, 98
steps = [
    ("检查", "latest.json 里的版本更高、是稳定版", "lav"),
    ("下载", "进度走 Channel", "lav"),
    ("核对签名", "内容、密钥、版本号都对得上", "lav"),
    ("留下旧版（macOS）", "复制 .app，记下要观察的版本", "lav"),
    ("替换程序", "解包后和旧版对调", "lav"),
    ("重启", "由用户决定时间", "mint"),
]
ids = [d.box(X, 100 + i * GAP, W, H, t, n, role=r) for i, (t, n, r) in enumerate(steps)]
for a, b in zip(ids, ids[1:]):
    d.edge(a, b, src="B", dst="T")

FX, FW = 460, 310
outs = [
    ("check_failed", "稍后再试"),
    ("download_failed", "断线、太慢，都可以重试"),
    ("untrusted", "签名不对或大得离谱，丢弃"),
    ("install_failed", "没有动过程序"),
    ("install_failed", "旧程序还在原处"),
]
for i, ((t, n), src) in enumerate(zip(outs, ids)):
    out = d.box(FX, 100 + i * GAP, FW, H, t, n, role="peach")
    d.edge(src, out, "失败", src="R", dst="L")
back = d.box(FX, 100 + 5 * GAP, FW, H, "新版打不开", "macOS 第三次启动换回旧版", role="note")
d.edge(ids[5], back, "两次没确认", src="R", dst="L")

d.text(40, 684, 730, 24, "读图：只有替换完成并重启，用户才会用到新版；重启之后的失败靠启动记录处理。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
