"""对照同一组操作中两版工作台的资源和组件生命周期。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=20, sub_size=17, edge_label_size=16)
output = Path(__file__).with_suffix("")
diagram = Diagram("同一条操作路径，两种实现", "会话与核对数据保持一致，比较三个阶段的开销", scheme="macaron")
diagram.group(30, 125, 330, 405, "基线版")
diagram.group(400, 125, 330, 405, "优化版")

def path(x, cards):
    previous = None
    for index, (title, detail, role) in enumerate(cards):
        current = diagram.box(x, 175 + 118 * index, 290, 73, title, detail, role=role)
        if previous is not None:
            diagram.edge(previous, current, src="B", dst="T")
        previous = current

path(50, [
    ("启动 · 全量挂载", "首屏携带核对数据", "peach"),
    ("打开 · 订阅更新", "回调持有本次记录快照", "lav"),
    ("关闭 · 保留订阅", "快照仍可由订阅访问", "peach"),
])
path(420, [
    ("启动 · 只挂载窗口", "首屏只载入会话所需代码", "key"),
    ("打开 · 按需加载", "读取数据后订阅更新", "lav"),
    ("关闭 · 释放订阅", "切断订阅到快照的引用", "key"),
])
diagram.footer(30, 563, "从上往下读：分别量就绪时间、首屏资源体积和关闭后的更新分发。")
diagram.save(f"{output}.drawio")
diagram.export(f"{output}.drawio", f"{output}.png", scale=diagram.scale_for(4000))
