"""配图：丢失更新的四种解法各怎么做、冲突时发生什么、适合什么场景。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "four-fixes")

d = LessonDiagram("丢失更新的四种解法", "同一个问题：读到的值在写回之前被别人改了", scheme="macaron")

# 两行两列的卡片：正文栏只有 680px 宽，四列并排时每格太窄、字太小
CARD_W, GAP, LEFT, TOP = 410, 24, 20, 130
HEAD_H, LABEL_W, ROW_GAP = 50, 66, 10
SIZE = 18
ROWS = [("怎么做", 84), ("冲突时", 60), ("适合", 112)]
fixes = [
    ("① 原子更新", "key", [
        "UPDATE … SET n = n - 1\nWHERE … AND n > 0\n看改到了几行",
        "后来的等前一个提交，\n再按最新的值判断条件",
        "判断和修改能写进一条语句：\n计数、扣减、状态迁移",
    ]),
    ("② SELECT … FOR UPDATE", "mint", [
        "在事务里先锁住这一行再读，\n算好后写回",
        "后来的在读这一步排队，\n读到的就是最新的值",
        "要在代码里算一番\n才知道写什么；\n锁住期间别做慢事",
    ]),
    ("③ 乐观锁", "peach", [
        "写回时带上条件：\n值（或版本号）还是读到的那个",
        "改到 0 行，\n重新读，再试一次",
        "冲突少，读和写之间隔得久：\n用户编辑表单再保存",
    ]),
    ("④ 提高隔离级别 + 重试", "lav", [
        "BEGIN 时设隔离级别，\n外面包一层重试",
        "数据库报 40001，\n整个事务重来",
        "冲突少。同一行：可重复读即可；\n多行规则（每人最多 3 个会话）：\n只能可串行化",
    ]),
]
CARD_H = HEAD_H + sum(h + ROW_GAP for _, h in ROWS)
for i, (title, role, cells) in enumerate(fixes):
    x = LEFT + (i % 2) * (CARD_W + GAP)
    y = TOP + (i // 2) * (CARD_H + GAP)
    d.box(x, y, CARD_W, HEAD_H, title, role=role, size=SIZE + 1)
    y += HEAD_H + ROW_GAP
    for (label, h), text in zip(ROWS, cells):
        d.text(x, y, LABEL_W, h, label, size=SIZE - 1, bold=True, align="left")
        d.box(x + LABEL_W, y, CARD_W - LABEL_W, h, text, role="white", bold=False, size=SIZE)
        y += h + ROW_GAP
bottom = TOP + 2 * CARD_H + GAP
d.text(
    LEFT, bottom + 6, 2 * CARD_W + GAP, 56,
    "读图：①② 让冲突的一方等着；③④ 冲突时失败、由代码重来。\n同一行上并发越多，越该用 ①②。",
    size=SIZE - 1, color=d.t.muted,
)
export(d, NAME)
