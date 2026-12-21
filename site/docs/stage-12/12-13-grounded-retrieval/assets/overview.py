"""混合检索、引用与拒答。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=19, node_size=24, sub_size=20, edge_label_size=18)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "从问题找到可引用的证据",
    "先筛选候选，再用证据门槛决定是否回答。",
    scheme="macaron",
)

question = diagram.box(75, 120, 430, 68, "接收问题", "上海住宿每晚上限是多少？", role="peach", shape="pill")
scope = diagram.box(75, 230, 430, 68, "筛选候选", "工作空间 / 知识库 / 活动版本")
lexical = diagram.box(45, 375, 220, 70, "词项排序", "按命中的词项排序")
semantic = diagram.box(315, 375, 220, 70, "语义特征排序", "按特征相似度排序")
fuse = diagram.box(75, 520, 430, 68, "融合排序", "合并两路候选顺序")
gate = diagram.box(180, 635, 220, 100, "证据足够？", role="apricot", shape="diamond")
answer = diagram.box(45, 810, 220, 85, "回答并返回引用", "上海每晚 650 元", role="key")
refuse = diagram.box(315, 810, 220, 85, "拒答", "说明缺少足够依据", role="peach", shape="pill")
readback = diagram.box(45, 965, 280, 85, "按引用回读原文", "核对 sourceId、版本、范围", role="mint")

diagram.edge(question, scope, src="B", dst="T")
diagram.edge(scope, lexical, src="BL", dst="T", points=[(182.5, 337), (155, 337)])
diagram.edge(scope, semantic, src="BR", dst="T", points=[(397.5, 337), (425, 337)])
diagram.edge(lexical, fuse, src="B", dst="TL", points=[(155, 482), (182.5, 482)])
diagram.edge(semantic, fuse, src="B", dst="TR", points=[(425, 482), (397.5, 482)])
diagram.edge(fuse, gate, src="B", dst="T")
diagram.edge(gate, answer, "足够", src="L", dst="T", points=[(155, 685)], label_offset=0.32)
diagram.edge(gate, refuse, "不足", src="R", dst="T", points=[(425, 685)], label_offset=0.32)
diagram.edge(answer, readback, src="B", dst=(110 / 280, 0))

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
