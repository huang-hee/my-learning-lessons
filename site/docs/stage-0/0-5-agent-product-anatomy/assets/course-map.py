"""配图：课程地图。全链路上的每一部分，由哪几个阶段来学。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, band_size=16)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "course-map")

d = Diagram("课程地图", "全链路上的每一部分，由哪几个阶段来学", scheme="macaron")

# 每条分层带：名称、说明、颜色角色、阶段卡片（标题、说明）
BANDS = [
    ("界面", "浏览器、桌面", "lav", [
        ("第 1 阶段", "流式 Agent 界面"),
        ("第 5 阶段", "Agent 工作台前端"),
        ("第 8 阶段", "Tauri 桌面版"),
    ]),
    ("Agent 服务", "连同数据库，四种语言", "key", [
        ("第 2 阶段", "Node.js"),
        ("第 3 阶段", "Python"),
        ("第 8 阶段", "Rust"),
        ("第 9 阶段", "Java"),
    ]),
    ("模型、工具与执行", "Agent 的大脑和手", "peach", [
        ("第 4 阶段", "Agent 与 RAG"),
        ("第 10 阶段", "Go 任务执行器"),
    ]),
    ("部署与交付", "让它真正被用起来", "mint", [
        ("第 6 阶段", "部署、集成与 FDE 交付"),
    ]),
    ("贯穿全程", "", "apricot", [
        ("第 0 阶段", "起步与自测"),
        ("R 组", "按需补课"),
        ("第 7 阶段", "作品集与面试"),
        ("第 11 阶段", "总装与收官"),
    ]),
    ("跨服务实战", "串起各端与服务", "sage", [
        ("第 12 阶段", "企业智能运营工作台"),
    ]),
]

X, Y, BAND_W, BAND_H, GAP = 40, 120, 1180, 100, 16
LABEL_W, CHIP_W, CHIP_H, CHIP_GAP = 200, 172, 64, 12
for i, (label, sub, role, chips) in enumerate(BANDS):
    y = Y + i * (BAND_H + GAP)
    d.band(X, y, BAND_W, BAND_H, label, sub or None, label_w=LABEL_W)
    for j, (title, chip_sub) in enumerate(chips):
        d.box(X + LABEL_W + 20 + j * (CHIP_W + CHIP_GAP), y + (BAND_H - CHIP_H) / 2, CHIP_W, CHIP_H, title, chip_sub, role=role)

bottom = Y + len(BANDS) * (BAND_H + GAP) + 10
d.sticky(
    X,
    bottom,
    BAND_W,
    70,
    "阶段成果：学完第 1 阶段，能做流式界面；第 4 阶段，能独立写 Agent 后端；第 7 阶段，具备独立交付能力；\n"
    "第 9 阶段，四门语言都通过同一套契约测试；第 11 阶段，完成工作台总装；第 12 阶段，完成跨服务验收与发布回滚演练。",
    role="note",
    size=15,
)
d.footer(X, bottom + 92, "读图：每一行是全链路上的一部分，卡片是学它的阶段；Agent 服务用四种语言各写一遍，都要通过同一套契约测试。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
