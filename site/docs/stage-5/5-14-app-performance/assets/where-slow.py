"""一次慢操作依次问四个问题，定位慢在哪一类。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)
output = Path(__file__).with_suffix("")
d = Diagram("这次操作慢在哪一类", "从上往下问，第一个答「是」的就是要先处理的", scheme="macaron")

rows = [
    ("在等接口返回？", "网络面板：请求的等待时间", "接口慢", "拿请求的追踪编号去查服务端", "apricot"),
    ("在等脚本下载？", "网络面板：脚本的大小和耗时", "下载慢", "查谁把大模块带进首屏，按需加载", "peach"),
    ("主线程在跑长函数？", "性能面板：红角的长任务", "执行慢", "找到函数，少算、合并、推后", "key"),
    ("函数很短，排版绘制很长？", "性能面板：紫色和绿色的块", "渲染慢", "减少节点数，换虚拟列表", "lav"),
]
previous = None
for index, (ask, where, name, action, role) in enumerate(rows):
    y = 118 + index * 112
    question = d.box(40, y, 300, 72, ask, where, role="white")
    answer = d.box(440, y, 340, 72, name, action, role=role)
    d.edge(question, answer, "是", src="R", dst="L")
    if previous:
        d.edge(previous, question, "否", src="B", dst="T")
    previous = question
last = d.box(40, 118 + 4 * 112, 300, 72, "都不是", "本机量不出来", role="soft")
real = d.box(440, 118 + 4 * 112, 340, 72, "看真实用户的数据", "设备、网络、数据量和本机不同", role="note")
d.edge(previous, last, "否", src="B", dst="T")
d.edge(last, real, src="R", dst="L")
d.footer(40, 118 + 4 * 112 + 90, "读图：接口和下载看网络面板，执行和渲染看性能面板。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
