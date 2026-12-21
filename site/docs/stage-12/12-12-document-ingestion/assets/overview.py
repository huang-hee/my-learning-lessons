"""文档摄取与版本发布。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=19, node_size=24, sub_size=20, edge_label_size=18)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "新文档何时可以被检索",
    "活动版本在新索引完整前保持不变。",
    scheme="macaron",
)

draft = diagram.box(85, 120, 410, 70, "解析上传并保存 v2 草稿", "当前活动版本为 v1 · 650 元", role="peach", shape="pill")
parse = diagram.box(85, 235, 410, 70, "切分 v2 正文", "保留 Python 字符范围 [start, end)")
index = diagram.box(85, 350, 410, 70, "为 v2 建立索引", "从切片构建索引")
check = diagram.box(165, 465, 250, 100, "索引构建成功？", role="apricot", shape="diamond")

publish = diagram.box(45, 645, 220, 85, "原子发布 v2", "v2 生效 · 700 元", role="key")
failed = diagram.box(315, 645, 220, 85, "保留 v2 草稿", "活动版本仍是 v1", role="bad")
rollback = diagram.box(45, 810, 220, 85, "回滚到 v1", "复用已发布的索引", role="mint", shape="pill")
retry = diagram.box(315, 810, 220, 85, "同版重试", "继续处理同一个 v2", role="lav")

diagram.edge(draft, parse, src="B", dst="T")
diagram.edge(parse, index, src="B", dst="T")
diagram.edge(index, check, src="B", dst="T")
diagram.edge(check, publish, "成功", src="L", dst="T", points=[(155, 515)], label_offset=0.31)
diagram.edge(check, failed, "失败", src="R", dst="T", points=[(425, 515)], label_offset=0.31)
diagram.edge(publish, rollback, "需要回退", src="B", dst="T")
diagram.edge(failed, retry, "再次摄取", src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
