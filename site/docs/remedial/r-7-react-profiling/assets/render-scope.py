"""配图：一次交互里哪些组件重新渲染了（起始代码打字、改完打字、改完选中会话 5）。

与示例页渲染面板的数字一致：起始代码每次按键 3000 行全部重新渲染；改完后打字不渲染任何行，选中只渲染两行。
依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=18, sub_size=14, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "render-scope")

d = Diagram("一次交互重新渲染了哪些组件", "同一个页面，改动前后各做一次操作", scheme="macaron")

BAND_X, LABEL_W = 40, 170
CHILD_X = [BAND_X + LABEL_W + 30 + i * 200 for i in range(4)]
CHILD_W, PAGE_W = 180, 220
BAND_W = CHILD_X[-1] + CHILD_W + 30 - BAND_X

# 每一带：标签、SessionPage 卡片、子组件卡片（标题、说明、角色）
BANDS = [
    (
        "起始代码\n打一个字",
        ("SessionPage", "title 在这里，渲染", "apricot"),
        [
            ("SessionRow × 3000", "全部重新渲染", "bad"),
            ("SessionDetail", "重新渲染", "bad"),
        ],
    ),
    (
        "改完\n打一个字",
        ("SessionPage", "没有渲染", "pending"),
        [
            ("NewSessionForm", "title 在这里，渲染", "apricot"),
            ("SessionRow × 3000", "没有渲染", "pending"),
            ("SessionDetail", "没有渲染", "pending"),
        ],
    ),
    (
        "改完\n选中会话 5",
        ("SessionPage", "selectedId 变了，渲染", "apricot"),
        [
            ("NewSessionForm", "父组件渲染，跟着渲染", "bad"),
            ("会话 1、会话 5", "selected 变了，渲染", "apricot"),
            ("其余 2998 行", "memo 比较相等，跳过", "pending"),
            ("SessionDetail", "session 变了，渲染", "apricot"),
        ],
    ),
]

y = 110
for label, (page_title, page_sub, page_role), children in BANDS:
    d.band(BAND_X, y, BAND_W, 230, label, label_w=LABEL_W)
    page = d.box(CHILD_X[0], y + 24, PAGE_W, 70, page_title, page_sub, role=page_role)
    # 起始代码没有 NewSessionForm，两个子组件放在后两列，与下面两带的同名组件对齐
    cols = CHILD_X[-len(children) :] if len(children) == 2 else CHILD_X[: len(children)]
    for x, (title, sub, role) in zip(cols, children, strict=True):
        child = d.box(x, y + 136, CHILD_W, 70, title, sub, role=role, size=16)
        d.edge(page, child, src="B", dst="T")
    y += 260

d.legend(
    BAND_X,
    y,
    [("apricot", "需要的渲染"), ("bad", "多余的渲染"), ("pending", "没有渲染"), ("edge", "父 → 子")],
)
d.footer(BAND_X, y + 34, "读图：箭头从父组件指向它渲染出的子组件；卡片的小字说明这一次为什么渲染或没有渲染。", w=BAND_W)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
