"""一个错误从抛出到看板的路径，每一步去掉了什么、加上了什么。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=14, band_size=15, edge_label_size=14)
output = Path(__file__).with_suffix("")
d = Diagram("一个错误从抛出到看板", "左边是经过的地方，右边是这一步去掉的和加上的", scheme="macaron")

steps = [
    ("抛出", "脚本、Promise、渲染、资源", "四个入口汇到一个函数", "加上：来源", "apricot"),
    ("描述", "describeError", "去掉：消息原文、页面地址、查询参数", "加上：句式、位置、组件、指纹", "lav"),
    ("合并", "同一指纹十秒一条", "去掉：重复的几十条", "加上：次数", "lav"),
    ("装信封", "createMonitor", "去掉：没登记的字段", "加上：版本、各种编号、最近操作", "lav"),
    ("排队发送", "最多 40 条，每批 8 条", "去掉：Cookie、来源页", "加上：丢了几条没能报上来", "lav"),
    ("接收端校验", "不相信客户端", "拒收：没登记的内容，只丢那一条", "加上：按编号去重", "peach"),
    ("还原位置", "用这个版本的源码映射", "去掉：压缩后的行列、第三方的几层", "加上：源码位置和新指纹", "peach"),
    ("看板", "按新指纹合并", "看得到：哪一行、几个人、哪个版本开始", "", "key"),
]
d.band(32, 108, 740, 5 * 84 + 8, "浏览器", label_w=60)
d.band(32, 108 + 5 * 84 + 20, 740, 3 * 84 + 8, "服务端", label_w=60)
previous = None
for index, (name, where, minus, plus, role) in enumerate(steps):
    y = 120 + index * 84 + (20 if index > 4 else 0)
    node = d.box(108, y, 250, 60, name, where, role=role)
    d.box(410, y, 346, 60, minus, plus or None, role="note" if index < 7 else "white", bold=False, size=16)
    if previous:
        d.edge(previous, node, src="B", dst="T")
    previous = node
d.footer(32, 120 + 8 * 84 + 32, "读图：离开浏览器之前，用户写的内容已经不在里面了。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
