"""查询按空槽补位，结果按提交下标写回。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=23, sub_size=19, edge_label_size=18)
path = Path(__file__).with_suffix("")
diagram = Diagram(
    "按空槽启动查询",
    "并发上限为 2，第二项先完成后就可以启动第三项",
    scheme="macaron",
)

submitted = diagram.box(55, 138, 580, 90, "提交顺序　0 → 1 → 2", "等到有空槽才调用查询函数", role="lav")
first = diagram.box(55, 300, 265, 92, "槽位 A：查询 0", "先启动，仍在等待", role="peach")
second = diagram.box(370, 300, 265, 92, "槽位 B：查询 1", "先启动，很快完成", role="peach")
third = diagram.box(370, 462, 265, 92, "槽位 B：查询 2", "复用刚空出的槽", role="mint")
result = diagram.box(55, 630, 580, 92, "返回顺序　0 → 1 → 2", "全部结算，再按原下标读取", role="lav")

diagram.edge(submitted, first, src="BL", dst="T")
diagram.edge(submitted, second, src="BR", dst="T")
diagram.edge(second, third, "立即补位", src="B", dst="T")
diagram.edge(first, result, src="B", dst="TL")
diagram.edge(third, result, src="B", dst="TR")
diagram.save(f"{path}.drawio")
diagram.export(f"{path}.drawio", f"{path}.png", scale=diagram.scale_for(4000))
