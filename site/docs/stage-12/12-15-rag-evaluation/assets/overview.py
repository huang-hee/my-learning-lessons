"""RAG 评测与回归门禁。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=19, node_size=24, sub_size=20, edge_label_size=18)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "同一套评测题如何拦住回归",
    "固定输入，比较基线与候选的质量和成本。",
    scheme="macaron",
)

dataset = diagram.box(45, 120, 490, 82, "固定评测集", "上海住宿上限 · 深圳租车限额", role="mint")
baseline = diagram.box(45, 275, 220, 70, "基线", "保存的基线运行结果")
candidate = diagram.box(315, 275, 220, 70, "候选", "本次候选运行结果")
match = diagram.box(100, 430, 300, 120, "按样本 ID 配对\n覆盖完整？", role="apricot", shape="diamond")
invalid = diagram.box(405, 610, 130, 104, "输入错误", "退出码 2", role="bad", shape="pill", size=22)
scores = diagram.box(55, 610, 310, 104, "汇总指标", "检索命中率 / 正确拒答率\n误拒答率 / 总成本与均值")
gate = diagram.box(55, 765, 310, 72, "应用回归门禁", "逐项比较候选与基线", role="key")
result = diagram.box(55, 890, 310, 82, "输出报告与退出码", "0 通过 · 1 回归", role="mint", shape="pill")

diagram.edge(dataset, baseline, src="BL", dst="T", points=[(167.5, 237), (155, 237)])
diagram.edge(dataset, candidate, src="BR", dst="T", points=[(412.5, 237), (425, 237)])
diagram.edge(baseline, match, src="B", dst="TL", points=[(155, 385), (175, 385)])
diagram.edge(candidate, match, src="B", dst="TR", points=[(425, 385), (325, 385)])
diagram.edge(match, scores, "是", src="B", dst="T", points=[(250, 578), (210, 578)], label_offset=0.22)
diagram.edge(match, invalid, "否", src="R", dst="T", points=[(470, 490)], label_offset=0.46)
diagram.edge(scores, gate, src="B", dst="T")
diagram.edge(gate, result, src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
