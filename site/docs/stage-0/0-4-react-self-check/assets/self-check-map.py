"""配图：0.4 的自测题和练习分别对应哪节补课，以及做完之后怎么走。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=13, edge_label_size=13)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "self-check-map")

d = Diagram("错在哪类题，就补哪节课", "15 道自测题和 4 个练习各对应一节 R 组的课", scheme="macaron")

STEPS = ["做 15 道自测题", "看补课清单", "做 4 个练习、判题", "补完回到主线"]
for i, step in enumerate(STEPS):
    d.chevron(40 + i * 240, 112, 230, 50, step, role="lav", size=15)

LEFT_X, MID_X, RIGHT_X = 40, 380, 700
W, H, GAP = 270, 62, 14
TOP = 210
d.text(LEFT_X, TOP - 30, W, 22, "自测题", size=16, bold=True, align="center")
d.text(MID_X, TOP - 30, 240, 22, "补课", size=16, bold=True, align="center")
d.text(RIGHT_X, TOP - 30, W, 22, "练习（判题会写明对应哪节）", size=16, bold=True, align="center")

LESSONS = [
    ("R.3", "React 渲染与调和"),
    ("R.4", "Hooks 的闭包与依赖"),
    ("R.5", "状态放在哪里"),
    ("R.6", "Suspense 与并发特性"),
    ("R.7", "React 性能定位"),
]
QUESTIONS = [
    ("渲染与批处理", "第 1～4 题"),
    ("闭包与 effect", "第 5～8 题"),
    ("状态放在哪里", "第 9～11 题"),
    ("Suspense 与并发", "第 12～13 题"),
    ("性能", "第 14～15 题"),
]
EXERCISES = {0: ("练习 1", "会话草稿串到别的会话"), 1: ("练习 2", "等待计时停在 1、卸载后还在跑"), 2: ("练习 3", "未读数不跟着变"), 4: ("练习 4", "打字时会话列表跟着渲染")}

for i, ((lid, title), (q, qsub)) in enumerate(zip(LESSONS, QUESTIONS, strict=True)):
    y = TOP + i * (H + GAP)
    lesson = d.box(MID_X, y, 240, H, lid, title, role="peach")
    question = d.box(LEFT_X, y, W, H, q, qsub, role="lav")
    d.edge(question, lesson, src="R", dst="L")
    if i in EXERCISES:
        name, sub = EXERCISES[i]
        exercise = d.box(RIGHT_X, y, W, H, name, sub, role="mint")
        d.edge(exercise, lesson, src="L", dst="R")

bottom = d.panel(
    40,
    TOP + 5 * (H + GAP) + 10,
    930,
    "怎么用",
    [
        "每道题以第一次作答为准；全部答对、练习也全部通过，就可以跳过 R.3～R.7，直接去 1.1",
        "R.8 前端工程化不在自测范围内，要自己发布组件包时再学",
        "补课清单只列答错的那几类；补完一节，回来把对应的练习改到通过",
    ],
)
d.legend(40, bottom + 24, [("lav", "自测题分类"), ("peach", "补课"), ("mint", "练习"), ("edge", "答错或判题不通过时去补的课")])
d.footer(40, bottom + 56, "读图：左边是题目分类，右边是练习，中间是它们对应的补课；R.6 只有题目，没有对应的练习。")

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
