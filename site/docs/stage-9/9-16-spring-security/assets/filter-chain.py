"""配图：请求依次经过的过滤器，以及 401、403 分别从哪里发出。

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
NAME = os.path.join(HERE, "filter-chain")

d = Diagram("一个请求经过的过滤器，401 和 403 从哪里出来", "省略了和认证、授权无关的过滤器", scheme="macaron")
X, W, H, G = 60, 330, 62, 26
rows = [
    ("SecurityContextHolderFilter", "有会话就取出身份，没有就是空的", "lav"),
    ("CsrfFilter", "写操作查令牌，关掉时没有这一个", "apricot"),
    ("认证过滤器", "Bearer 令牌、登录回调、Basic……", "apricot"),
    ("AnonymousAuthenticationFilter", "还没有身份，就放一个匿名的", "lav"),
    ("ExceptionTranslationFilter", "等着接住后面抛出的异常", "peach"),
    ("AuthorizationFilter", "按地址的规则判断", "apricot"),
    ("控制器和服务", "@PreAuthorize 也在这里判断", "mint"),
]
y0 = 104
box = []
for i, (name, sub, role) in enumerate(rows):
    box.append(d.box(X, y0 + i * (H + G), W, H, name, sub, role=role))
    if i:
        d.edge(box[i - 1], box[i], src="B", dst="T")
RX, RW = 560, 240
at = lambda i: y0 + i * (H + G)
c = d.box(RX, at(1), RW, H, "403", "AccessDeniedHandler", role="ext")
a = d.box(RX, at(2), RW, H, "401，或跳去登录页", "AuthenticationEntryPoint", role="ext")
b1 = d.box(RX, at(3) + 44, RW, H, "401，或跳去登录页", "AuthenticationEntryPoint", role="ext")
b2 = d.box(RX, at(4) + 44, RW, H, "403", "AccessDeniedHandler", role="ext")
d.edge(box[1], c, "没带或不对", src="R", dst="L")
d.edge(box[2], a, "带了，但不对", src="R", dst="L")
d.edge(box[4], b1, "匿名", src="R", dst="L")
d.edge(box[4], b2, "有身份", src="R", dst="L")
d.edge(box[5], box[4], src="L", dst="L", dashed=True, points=[(30, at(5) + H / 2), (30, at(4) + H / 2)])
d.edge(box[6], box[4], src="L", dst="L", dashed=True, points=[(30, at(6) + H / 2), (30, at(4) + H / 2)])
d.footer(60, at(7) + 4, "读图：虚线是抛出的 AccessDeniedException。后两步都只管抛，由 ExceptionTranslationFilter 看当前是谁，再决定 401 还是 403。", w=760)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
