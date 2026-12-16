"""配图：缓存击穿与合并回源。热点键过期的一瞬间来了 100 个请求，不合并时各自查数据库，合并后只查一次。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache-stampede")

d = LessonDiagram("缓存击穿与合并回源", "热点会话的缓存刚过期，同一个进程里同时来了 100 个请求", scheme="macaron")

W, H, TOP = 360, 64, 130
for col, (title, role) in enumerate([("不合并", "peach"), ("合并回源", "mint")]):
    left = 40 + col * (W + 120)
    d.group(left - 20, TOP, W + 40, 560, title, label_size=18)
    a = d.box(left, TOP + 50, W, H, "100 个请求同时到达", "getOrLoad('ses_1', load)", role="lav")
    b = d.box(left, TOP + 160, W, H, "GET cache:ses_1", "100 次都没命中", role="white")
    d.edge(a, b)
    if col == 0:
        c = d.box(left, TOP + 270, W, H, "100 次 load()", "每个请求各查一次数据库", role="bad")
        e = d.box(left, TOP + 380, W, H, "100 次 SET", "写回的都是同一个值", role="white")
        d.edge(b, c)
        d.edge(c, e)
        d.box(left, TOP + 470, W, 64, "数据库瞬间多出 100 倍的查询", role="soft", bold=False, size=15)
    else:
        c = d.box(left, TOP + 270, W, H, "第 1 个请求调用 load()", "Promise 放进 loading 表", role="key")
        e = d.box(left, TOP + 380, W, H, "其余 99 个请求", "从 loading 表拿到同一个 Promise，一起等", role="white")
        d.edge(b, c)
        d.edge(c, e)
        d.box(left, TOP + 470, W, 64, "查 1 次数据库，SET 1 次；\n结束后（成功或失败）从 loading 表删掉", role="soft", bold=False, size=15)
d.footer(40, TOP + 580, "读图：合并只在一个进程里生效；3 个实例最多各回源 1 次。要做到全局只回源 1 次，要用 Redis 抢一把「回源锁」。", w=900)
export(d, NAME)
