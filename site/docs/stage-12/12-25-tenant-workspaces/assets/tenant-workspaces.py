"""租户授权与工作区归属。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=34, subtitle_size=23, node_size=27, sub_size=23, edge_width=2)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "一次请求怎样通过工作区检查？",
    "从可信身份一路核对到运行记录",
    scheme="macaron",
)

diagram.group(40, 120, 520, 524, "逐层确认访问范围", label_size=25)
stages = [
    ("已验证主体", "从认证结果拿到账号 ID", "lav"),
    ("目标租户授权", "确认该账号已获准进入所选租户", "apricot"),
    ("工作区归属", "核对工作区的租户和所有者", "apricot"),
    ("运行记录归属", "只读写该工作区下的记录", "mint"),
]
nodes = [
    diagram.box(60, 170 + index * 118, 480, 88, title, detail, role=role)
    for index, (title, detail, role) in enumerate(stages)
]
for source, target in zip(nodes, nodes[1:]):
    diagram.edge(source, target, src="B", dst="T")

diagram.group(40, 668, 520, 363, "访问示例", label_size=25)
examples = [
    ("当前账号 · 通过", "晴川商旅 / 差旅复核", "ok"),
    ("同一账号 · 通过", "海岬商贸 / 运营中心", "ok"),
    ("晴川商旅的另一位同事 · 拒绝", "租户已授权，差旅复核并非其个人区", "bad"),
]
for index, (title, detail, role) in enumerate(examples):
    diagram.box(60, 718 + index * 101, 480, 86, title, detail, role=role)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
