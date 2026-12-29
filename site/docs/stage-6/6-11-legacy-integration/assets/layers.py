"""配图：老系统的数据经过四层才到 agent，每一层处理一类麻烦。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "layers")

d = LessonDiagram("老系统到 MCP 工具之间的几层", "左边是经过的文件，右边是这一层挡住的麻烦", scheme="macaron")
X, W, H, STEP = 60, 300, 72, 122
rows = [
    ("老系统", "GB18030、状态码总是 200、脏数据", "ext", "", ""),
    ("client.ts", "登录、限速、时限、重试、解码", "peach", "网络和协议的麻烦到这里为止", "挂住、会话失效、被限流、乱码\n每秒最多 2 次，出错的响应不当成数据"),
    ("rows.ts", "归一、隔离", "apricot", "写法的麻烦到这里为止", "三种日期、带「元」的金额、多出来的列\n认不出的行带着原因进隔离区"),
    ("sync.ts", "断点、事务、对账、发布", "lav", "时间上的麻烦到这里为止", "中途断开、翻页时数据在变\n整批核对完才换上，之前仍用旧的一批"),
    ("standards.sqlite", "住宿标准快照", "mint", "", ""),
    ("index.ts", "只读连接，MCP 工具", "key", "说清楚查到了什么", "找到、没有、有坏行待确认、快照读不了\n四种结果分开"),
]
labels = ["一行行 GB18030 字节", "解码后的文本行", "干净的行和隔离的行", "一个事务存一页", "只读查询"]
boxes = []
for i, (name, sub, role, title, body) in enumerate(rows):
    y = 120 + i * STEP
    boxes.append(d.box(X, y, W, H, name, sub=sub, role=role))
    if title:
        d.text(X + W + 40, y - 2, 420, 26, title, size=17, bold=True)
        d.text(X + W + 40, y + 26, 420, 46, body, size=SMALL, valign="top")
for i, label in enumerate(labels):
    d.edge(boxes[i], boxes[i + 1], src=(0.5, 1), dst=(0.5, 0))
    y = 120 + i * STEP + H
    d.text(X + W / 2 + 12, y + 12, 200, 26, label, size=SMALL)
d.footer(X, 120 + 6 * STEP - 18, "读图：同步任务定时跑上面四层；agent 查询时只碰最下面两层，老系统停了也能查。", w=760)
export(d, NAME)
