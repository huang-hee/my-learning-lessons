"""配图：一次 invoke 依次经过的检查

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
NAME = os.path.join(HERE, "call-path")

d = Diagram("一次 invoke 要过三关", "每一关失败，页面收到的东西不一样", scheme="macaron")

X, W, H = 40, 270, 74
page = d.box(X, 100, W, H, "页面", "invoke('read_policy', 参数)", role="white")
acl = d.box(X, 230, W, H, "权限", "这个窗口能不能调", role="lav")
args = d.box(X, 360, W, H, "参数", "JSON 能不能变成 Rust 类型", role="lav")
body = d.box(X, 490, W, H, "命令体", "库、文档、版本登记过没有", role="mint")
ok = d.box(X, 620, W, H, "Promise 成功", "PolicyDocument", role="mint")
for a, b in ((page, acl), (acl, args), (args, body), (body, ok)):
    d.edge(a, b, src="B", dst="T")

FX, FW = 420, 340
outs = [
    (230, "字符串", "read_policy not allowed on window …"),
    (360, "字符串", "invalid args `version` …"),
    (490, "对象", "{ code: 'denied', message: … }"),
]
for (y, title, text), src in zip(outs, (acl, args, body)):
    out = d.box(FX, y, FW, H, title, text, role="peach")
    d.edge(src, out, "拒绝", src="R", dst="L")

d.text(40, 718, 720, 24, "读图：前两关由 Tauri 检查，命令体还没有运行；只有第三关的错误由自己定义。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
