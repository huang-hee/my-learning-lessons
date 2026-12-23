"""配图：保存草稿的两种岔子：版本冲突、没有收到响应。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import LessonDiagram, export  # noqa: E402

NAME = os.path.splitext(os.path.abspath(__file__))[0]

d = LessonDiagram("保存出岔子：先读服务端现在是哪一版", "被拒绝和没收到响应，走的是同一条恢复路", scheme="macaron")
sq = d.seq(
    [
        ("user", "审核员", "编辑从第 8 版开始", "peach"),
        ("page", "工作台", "留着本机草稿", "apricot"),
        ("server", "草稿服务", "只接受版本对得上的", "mint"),
    ],
    x0=40, y0=100, gap=370, head_w=230, head_h=64,
)
sq.frag("alt", "同事先存了第 9 版", "user", "server", pad=110)
sq.msg("page", "server", 'PUT，If-Match: "draft-8"')
sq.msg("server", "page", "412：版本对不上", kind="ret")
sq.els("保存成功了，响应丢在路上")
sq.msg("page", "server", 'PUT，If-Match: "draft-8"')
sq.msg("server", "page", "200，存成第 9 版", kind="fail")
sq.note("page", "page", "不知道成没成，先不重发", kind="note", width=260)
sq.end()
sq.msg("page", "server", "GET：现在是哪一版")
sq.msg("server", "page", "第 9 版和它的内容", kind="ret")
sq.self_msg("page", "比较三份：起点、本机、服务端", maxw=250)
sq.frag("opt", "同一处改得不一样，或结论依赖的引用换了", "user", "server", pad=110)
sq.msg("page", "user", "摆出两份，请他选", kind="ret")
sq.msg("user", "page", "选定")
sq.end()
sq.frag("alt", "服务端已经有我的改动", "user", "server", pad=110)
sq.msg("page", "user", "已保存", kind="ret")
sq.els("还没有")
sq.msg("page", "server", 'PUT，If-Match: "draft-9"')
sq.msg("server", "page", "200，存成第 10 版", kind="ret")
sq.end()
bottom = sq.finish()
d.legend(40, bottom + 24, [("edge", "请求"), ("edge-dashed", "响应、提示")])
export(d, NAME)
